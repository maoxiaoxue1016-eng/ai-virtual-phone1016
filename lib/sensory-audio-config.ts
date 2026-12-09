// lib/sensory-audio-config.ts
// 独立「听声模型」：像看图模型一样，单独配一个支持音频输入的模型（官方 Gemini 或 OpenAI 兼容音频模型）。
// 配好后，任何角色——包括用 Claude / deepseek 的角色——都能真正听懂语音条和音乐，与聊天主模型解耦。

import { kvGet, kvSet, registerKvMigration } from "./kv-db";

export type SensoryAudioConfig = {
    enabled: boolean;
    /** 接口地址；留空默认用官方 Gemini。填 OpenAI 兼容地址（含 gpt-4o-audio 等）则走兼容协议。 */
    baseUrl: string;
    apiKey: string;
    /** 音频模型名，默认 gemini-2.5-flash */
    model: string;
    timeoutMs: number;
};

export const DEFAULT_SENSORY_AUDIO_CONFIG: SensoryAudioConfig = {
    enabled: false,
    baseUrl: "",
    apiKey: "",
    model: "gemini-2.5-flash",
    timeoutMs: 90000,
};

const SENSORY_AUDIO_CONFIG_KEY = "ai_phone_sensory_audio_config_v1";
registerKvMigration(SENSORY_AUDIO_CONFIG_KEY);

function cleanText(value: unknown, maxLength: number): string {
    return String(value ?? "").trim().slice(0, maxLength);
}

export function loadSensoryAudioConfig(): SensoryAudioConfig {
    if (typeof window === "undefined") return { ...DEFAULT_SENSORY_AUDIO_CONFIG };
    try {
        const raw = kvGet(SENSORY_AUDIO_CONFIG_KEY);
        if (!raw) return { ...DEFAULT_SENSORY_AUDIO_CONFIG };
        const parsed = JSON.parse(raw) as Partial<SensoryAudioConfig>;
        return {
            enabled: parsed.enabled === true,
            baseUrl: cleanText(parsed.baseUrl, 500),
            apiKey: cleanText(parsed.apiKey, 500),
            model: cleanText(parsed.model, 200) || DEFAULT_SENSORY_AUDIO_CONFIG.model,
            timeoutMs: Number.isFinite(Number(parsed.timeoutMs)) && Number(parsed.timeoutMs) > 0
                ? Math.min(Math.max(Number(parsed.timeoutMs), 5000), 180000)
                : DEFAULT_SENSORY_AUDIO_CONFIG.timeoutMs,
        };
    } catch {
        return { ...DEFAULT_SENSORY_AUDIO_CONFIG };
    }
}

export function saveSensoryAudioConfig(config: SensoryAudioConfig): void {
    if (typeof window === "undefined") return;
    const next: SensoryAudioConfig = {
        enabled: Boolean(config.enabled),
        baseUrl: cleanText(config.baseUrl, 500),
        apiKey: cleanText(config.apiKey, 500),
        model: cleanText(config.model, 200) || DEFAULT_SENSORY_AUDIO_CONFIG.model,
        timeoutMs: Number.isFinite(Number(config.timeoutMs)) && Number(config.timeoutMs) > 0
            ? Math.min(Math.max(Number(config.timeoutMs), 5000), 180000)
            : DEFAULT_SENSORY_AUDIO_CONFIG.timeoutMs,
    };
    kvSet(SENSORY_AUDIO_CONFIG_KEY, JSON.stringify(next));
}

export function isSensoryAudioConfigured(config: SensoryAudioConfig): boolean {
    return Boolean(config.enabled && config.apiKey.trim() && config.model.trim());
}
