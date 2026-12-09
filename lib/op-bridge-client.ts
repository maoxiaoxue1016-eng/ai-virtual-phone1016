// lib/op-bridge-client.ts
// OP（Operit/星潮）外部调用服务的 HTTP 客户端。
// 参考 OP 源码：ExternalChatHttpServer.kt / WebChatHttpBridge.kt

import type { OpCharacterCard } from "./op-bridge-types";

export class OpBridgeError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "OpBridgeError";
    }
}

function withAuth(token: string, init: RequestInit = {}): RequestInit {
    return {
        ...init,
        headers: {
            ...(init.headers as Record<string, string> | undefined),
            Authorization: `Bearer ${token}`,
        },
    };
}

function normalizeBase(baseUrl: string): string {
    return baseUrl.trim().replace(/\/+$/, "");
}

/** 健康检查：OP 的外部调用服务是否可用 */
export async function opHealth(baseUrl: string, token: string): Promise<boolean> {
    try {
        const res = await fetch(normalizeBase(baseUrl) + "/api/health", withAuth(token, { method: "GET" }));
        if (!res.ok) return false;
        const data = (await res.json()) as { enabled?: boolean; serviceRunning?: boolean };
        return data.serviceRunning !== false;
    } catch {
        return false;
    }
}

/** 拉取 OP 的角色卡列表 */
export async function opFetchCharacterCards(baseUrl: string, token: string): Promise<OpCharacterCard[]> {
    const res = await fetch(
        normalizeBase(baseUrl) + "/api/web/character-selector",
        withAuth(token, { method: "GET" }),
    );
    if (!res.ok) {
        throw new OpBridgeError(`拉取角色卡失败：HTTP ${res.status}，请检查 OP 服务地址和 Token`);
    }
    const data = (await res.json()) as {
        cards?: { id: string; name: string; description?: string; avatar_url?: string | null }[];
    };
    return (data.cards ?? []).map((c) => ({
        id: c.id,
        name: c.name,
        description: c.description ?? "",
        avatarUrl: c.avatar_url ?? null,
    }));
}

/** 在 OP 里创建一个绑定指定角色卡的会话，返回 chatId */
export async function opCreateChat(
    baseUrl: string,
    token: string,
    characterCardName: string,
): Promise<string> {
    const res = await fetch(normalizeBase(baseUrl) + "/api/web/chats", withAuth(token, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            character_card_name: characterCardName,
            set_current: false,
        }),
    }));
    if (!res.ok) {
        const text = await res.text();
        throw new OpBridgeError(`在 OP 创建会话失败：HTTP ${res.status} ${text.slice(0, 200)}`);
    }
    const data = (await res.json()) as { id?: string };
    if (!data.id) {
        throw new OpBridgeError("在 OP 创建会话失败：返回没有 chat_id");
    }
    return data.id;
}

type SseEvent = {
    event: string;
    data: Record<string, unknown>;
};

function parseSseEvent(raw: string): SseEvent | null {
    let event = "";
    const dataLines: string[] = [];
    for (const line of raw.split("\n")) {
        if (line.startsWith("event:")) {
            event = line.slice(6).trim();
        } else if (line.startsWith("data:")) {
            dataLines.push(line.slice(5).trim());
        }
    }
    if (dataLines.length === 0) return null;
    try {
        return { event: event || "message", data: JSON.parse(dataLines.join("\n")) as Record<string, unknown> };
    } catch {
        return { event: event || "message", data: { raw: dataLines.join("\n") } };
    }
}

/** 往 OP 会话发消息，流式累积回复；返回完整回复文本 */
export async function opStreamMessage(
    baseUrl: string,
    token: string,
    chatId: string,
    message: string,
    onDelta?: (delta: string) => void,
    signal?: AbortSignal,
): Promise<string> {
    const res = await fetch(
        normalizeBase(baseUrl) + `/api/web/chats/${encodeURIComponent(chatId)}/messages/stream`,
        withAuth(token, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ message, return_tool_status: false }),
            signal,
        }),
    );
    if (!res.ok) {
        const text = await res.text();
        throw new OpBridgeError(`发送消息失败：HTTP ${res.status} ${text.slice(0, 200)}`);
    }
    if (!res.body) {
        throw new OpBridgeError("OP 流式响应没有 body");
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let full = "";

    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            let sep: number;
            while ((sep = buffer.indexOf("\n\n")) >= 0) {
                const rawEvent = buffer.slice(0, sep);
                buffer = buffer.slice(sep + 2);
                const evt = parseSseEvent(rawEvent);
                if (!evt) continue;
                if (evt.event === "assistant_delta" && typeof evt.data.delta === "string") {
                    full += evt.data.delta;
                    onDelta?.(evt.data.delta);
                } else if (evt.event === "error") {
                    const err = typeof evt.data.error === "string" ? evt.data.error : "OP 回复出错";
                    throw new OpBridgeError(err);
                }
            }
        }
    } finally {
        try { reader.releaseLock(); } catch { /* 忽略 */ }
    }

    if (!full.trim()) {
        throw new OpBridgeError("OP 没有返回任何内容（可能角色被风控拦截或生成失败）");
    }
    return full;
}
