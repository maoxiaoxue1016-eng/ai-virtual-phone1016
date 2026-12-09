import { setVisionDescription } from "@/lib/ext/vision-annotation";
// lib/vision-bridge.ts — 独立看图模型桥接层
// 目标：聊天主模型（如 Claude）继续负责文字对话；
// 当用户发送图片时，先由「看图模型」（Grok / Ollama / 任意 OpenAI 兼容视觉接口）把图片
// 翻译成文字描述，再交给主模型——主模型全程不接触原图，看图能力与聊天能力完全解耦。
// 未启用时保持原行为（图片原样走主模型视觉链路）。

import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import type { ChatMessage } from "./chat-storage";

export type VisionBridgeConfig = {
    enabled: boolean;
    /** 接口地址，如 https://api.x.ai/v1（Grok）或 http://127.0.0.1:11434/v1（Ollama） */
    baseUrl: string;
    apiKey: string;
    /** 视觉模型名，如 grok-4-vision / qwen2.5-vl / llava 等 */
    model: string;
    /** 单次看图超时（毫秒），默认 30s */
    timeoutMs: number;
};

export const DEFAULT_VISION_BRIDGE_CONFIG: VisionBridgeConfig = {
    enabled: false,
    baseUrl: "",
    apiKey: "",
    model: "",
    timeoutMs: 30000,
};

const VISION_BRIDGE_CONFIG_KEY = "ai_phone_vision_bridge_config_v1";
registerKvMigration(VISION_BRIDGE_CONFIG_KEY);

function cleanText(value: unknown, maxLength: number): string {
    return String(value ?? "").trim().slice(0, maxLength);
}

export function loadVisionBridgeConfig(): VisionBridgeConfig {
    if (typeof window === "undefined") return { ...DEFAULT_VISION_BRIDGE_CONFIG };
    try {
        const raw = kvGet(VISION_BRIDGE_CONFIG_KEY);
        if (!raw) return { ...DEFAULT_VISION_BRIDGE_CONFIG };
        const parsed = JSON.parse(raw) as Partial<VisionBridgeConfig>;
        return {
            enabled: parsed.enabled === true,
            baseUrl: cleanText(parsed.baseUrl, 500),
            apiKey: cleanText(parsed.apiKey, 500),
            model: cleanText(parsed.model, 200),
            timeoutMs: Number.isFinite(Number(parsed.timeoutMs)) && Number(parsed.timeoutMs) > 0
                ? Math.min(Math.max(Number(parsed.timeoutMs), 5000), 120000)
                : DEFAULT_VISION_BRIDGE_CONFIG.timeoutMs,
        };
    } catch {
        return { ...DEFAULT_VISION_BRIDGE_CONFIG };
    }
}

export function saveVisionBridgeConfig(config: VisionBridgeConfig): void {
    if (typeof window === "undefined") return;
    const next: VisionBridgeConfig = {
        enabled: Boolean(config.enabled),
        baseUrl: cleanText(config.baseUrl, 500),
        apiKey: cleanText(config.apiKey, 500),
        model: cleanText(config.model, 200),
        timeoutMs: Number.isFinite(Number(config.timeoutMs)) && Number(config.timeoutMs) > 0
            ? Math.min(Math.max(Number(config.timeoutMs), 5000), 120000)
            : DEFAULT_VISION_BRIDGE_CONFIG.timeoutMs,
    };
    kvSet(VISION_BRIDGE_CONFIG_KEY, JSON.stringify(next));
}

export function isVisionBridgeConfigured(config: VisionBridgeConfig): boolean {
    return Boolean(config.enabled && config.baseUrl.trim() && config.apiKey.trim() && config.model.trim());
}

/** 调用看图模型，把图片翻译成文字描述。失败时抛错，由调用方决定是否回退。 */
export async function describeImageWithVisionProvider(
    imageDataUrl: string,
    config: VisionBridgeConfig,
    signal?: AbortSignal,
    prompt?: string,
): Promise<string> {
    const baseUrl = config.baseUrl.trim().replace(/\/+$/, "");
    const apiKey = config.apiKey.trim();
    const model = config.model.trim();
    if (!baseUrl || !apiKey || !model) {
        throw new Error("看图模型配置不完整（接口地址 / API Key / 模型名）");
    }
    const controller = new AbortController();
    const onOuterAbort = () => controller.abort();
    if (signal) {
        if (signal.aborted) controller.abort();
        else signal.addEventListener("abort", onOuterAbort, { once: true });
    }
    const timer = setTimeout(() => controller.abort(), config.timeoutMs);
    try {
        const res = await fetch(`${baseUrl}/chat/completions`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${apiKey}`,
            },
            signal: controller.signal,
            body: JSON.stringify({
                model,
                max_tokens: 512,
                messages: [
                    {
                        role: "user",
                        content: [
                            {
                                type: "text",
                                text: (prompt && prompt.trim()) || "请用中文详细、客观地描述这张图片的内容，包括画面主体、人物动作与姿态、穿着、表情、场景、氛围和细节。只做描述，不要评价。",
                            },
                            { type: "image_url", image_url: { url: imageDataUrl } },
                        ],
                    },
                ],
            }),
        });
        if (!res.ok) {
            throw new Error(`看图接口返回错误：HTTP ${res.status}`);
        }
        const data = await res.json();
        const text = data?.choices?.[0]?.message?.content;
        if (typeof text !== "string" || !text.trim()) {
            throw new Error("看图接口没有返回描述");
        }
        return text.trim();
    } finally {
        clearTimeout(timer);
        if (signal) signal.removeEventListener("abort", onOuterAbort);
    }
}

/** 是否需要对这条消息走看图模型（仅用户发送的图片/表情贴图/图片文件） */
export function isVisionBridgeCandidate(msg: ChatMessage): boolean {
    if (msg.role !== "user") return false;
    if (msg.mediaType === "image") return Boolean(msg.mediaUrl);
    if (msg.mediaType === "sticker") return Boolean(msg.mediaData?.stickerUrl);
    if (msg.mediaType === "media_file" && msg.mediaData?.fileType === "image") return Boolean(msg.mediaUrl);
    return false;
}

/**
 * 对单条用户图片消息执行「看图 → 文字描述」：
 * 成功后把描述写入 msg.visionDescription，并清掉原始图片（主模型不再接收原图）；
 * 失败时保持原样（回退到原来的图片链路），不阻断聊天。
 */
export async function applyVisionBridgeDescription(msg: ChatMessage, config: VisionBridgeConfig): Promise<void> {
    const imageDataUrl = msg.mediaType === "sticker" ? msg.mediaData?.stickerUrl : msg.mediaUrl;
    if (!imageDataUrl) return;
    try {
        const description = await describeImageWithVisionProvider(imageDataUrl, config);
        if (description) {
            setVisionDescription(msg, description);
            msg.mediaUrl = undefined;
            if (msg.mediaData) msg.mediaData.stickerUrl = undefined;
        }
    } catch {
        // 看图失败不阻断聊天，保留原图链路
    }
}