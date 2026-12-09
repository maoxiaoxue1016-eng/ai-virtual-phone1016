// lib/op-bridge-chat.ts
// OP 后端聊天生成：小手机把用户消息转发给 OP（星潮），由 OP 的角色卡/记忆/工具生成回复。

import { loadCharacters } from "./character-storage";
import type { ChatSession, ChatMessage } from "./chat-storage";
import { loadOpBridgeSettings, saveOpBridgeSettings } from "./op-bridge-storage";
import { opCreateChat, opStreamMessage, OpBridgeError } from "./op-bridge-client";
import { buildOpBridgeBackground, wrapOpBackground } from "./op-bridge-context";
import type { ChatCompletionCallbacks, ChatCompletionResult } from "./chat-engine";

export type OpChatOptions = {
    appId?: string;
    signal?: AbortSignal;
};

/**
 * 尝试走 OP 后端生成回复。
 * 未开启 OP 模式/无配置 → 返回 null（调用方走原有链路）。
 * 已开启但缺少角色卡映射 → 抛错提示，避免静默回落到本地模型。
 */
export async function tryGenerateOpChatCompletion(
    session: ChatSession,
    history: ChatMessage[],
    options?: OpChatOptions,
    callbacks?: ChatCompletionCallbacks,
): Promise<ChatCompletionResult | null> {
    const settings = loadOpBridgeSettings();
    if (!settings.enabled) return null;
    const baseUrl = settings.baseUrl.trim();
    const token = settings.token.trim();
    if (!baseUrl || !token) {
        throw new Error("OP 后端模式已开启，但还没有填写服务地址或 Token。请到 设置 → API 设置 → 接入 OP 后端 里填写。");
    }

    // 角色：小手机联系人 → 角色名
    const characters = loadCharacters();
    const character = characters.find((c) => c.id === session.contactId) ?? null;
    const characterName = character?.name ?? session.alias ?? "";

    // 确定 OP 角色卡名：手动映射 > 自动按名字匹配
    let opCardName = settings.roleMap[session.contactId]?.trim();
    if (!opCardName && settings.autoMatch && characterName) {
        opCardName = characterName;
    }
    if (!opCardName) {
        throw new Error(
            "OP 后端模式已开启，但角色「" + (characterName || session.contactId) + "」没有对应 OP 角色卡。" +
            "请到 设置 → API 设置 → 接入 OP 后端 里选择角色卡（或保持自动匹配开，且 OP 角色卡名与小手机角色名一致）。",
        );
    }

    // 取用户最后一条消息
    let lastUserText = "";
    for (let i = history.length - 1; i >= 0; i -= 1) {
        if (history[i].role === "user") {
            lastUserText = history[i].content ?? "";
            break;
        }
    }
    if (!lastUserText.trim()) return null; // 没有用户消息（如开场白）→ 走原逻辑

    // 复用 OP 会话：同一个角色用同一个 chat_id，避免历史分裂
    let binding = settings.opChatByCharacter[session.contactId];
    let chatId = binding?.chatId ?? "";
    const isNewSession = !chatId || binding?.opCardName !== opCardName;
    if (isNewSession) {
        chatId = await opCreateChat(baseUrl, token, opCardName);
        const next = loadOpBridgeSettings();
        next.opChatByCharacter = {
            ...next.opChatByCharacter,
            [session.contactId]: { chatId, opCardName },
        };
        saveOpBridgeSettings(next);
    }

    // 首条消息附上世界背景，让星潮角色知道当前处境，避免“失忆客服腔”
    let messageToSend = lastUserText;
    if (isNewSession && character) {
        try {
            const bg = await buildOpBridgeBackground(character.id);
            if (bg.trim()) {
                messageToSend = wrapOpBackground(bg) + "\n\n" + lastUserText;
            }
        } catch {
            /* 背景注入失败不阻塞聊天 */
        }
    }

    // 发给 OP 生成（SSE 流式；v1 在完整生成后一次性输出）
    const full = await opStreamMessage(
        baseUrl,
        token,
        chatId,
        messageToSend,
        undefined,
        options?.signal,
    ).catch((err) => {
        if (err instanceof OpBridgeError) throw err;
        throw new Error("OP 后端回复失败：" + (err instanceof Error ? err.message : String(err)));
    });

    await callbacks?.onTextPart?.(full, {
        characterId: session.contactId,
        characterName: characterName || "角色",
    });
    return { parts: [{ text: full }] };
}