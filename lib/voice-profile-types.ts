// lib/voice-profile-types.ts — 角色声音配置（TTS Voice Profile）类型定义。
// 每个角色独立的声音输出配置：provider / voiceId / 语速 / 音调 / 情绪 / 风格。
// 无角色配置时继续使用全局默认声音（旧逻辑完全不变）。

/** 语速范围（Minimax/OpenAI 均支持） */
export const VOICE_PROFILE_SPEED_MIN = 0.5;
export const VOICE_PROFILE_SPEED_MAX = 2.0;

/** 音调范围（Minimax 支持 -12 ~ 12，默认 0） */
export const VOICE_PROFILE_PITCH_MIN = -12;
export const VOICE_PROFILE_PITCH_MAX = 12;

/** Minimax 支持的情绪列表（与 tts-service 保持一致） */
export const VOICE_PROFILE_EMOTIONS = [
    "happy", "sad", "angry", "fearful", "disgusted", "surprised", "calm", "neutral", "fluent",
] as const;

export type VoiceProfileEmotion = (typeof VOICE_PROFILE_EMOTIONS)[number];

/**
 * 角色声音配置。
 * - characterId：归属角色（必填）
 * - provider：期望语音提供方（如 "Minimax" / "OpenAI"；可选，不匹配时跟随绑定配置）
 * - voiceId：声音 ID（可选，覆盖 API 配置的 defaultVoice）
 * - speed：语速（0.5 ~ 2.0，默认 1.0）
 * - pitch：音调（-12 ~ 12，默认 0，Minimax 生效）
 * - emotion：情绪（Minimax 生效；可选）
 * - style：语音风格（Minimax 生效；可选）
 * - enabled：是否启用角色声音（false = 跟随全局默认）
 * - updatedAt：最后更新时间
 */
export type VoiceProfile = {
    characterId: string;
    provider?: string;
    voiceId?: string;
    speed?: number;
    pitch?: number;
    emotion?: string;
    style?: string;
    enabled: boolean;
    updatedAt: string;
};

/** 生成默认角色声音配置（默认关闭：不启用，跟随全局默认声音） */
export function createDefaultVoiceProfile(characterId: string): VoiceProfile {
    return {
        characterId,
        provider: undefined,
        voiceId: "",
        speed: 1.0,
        pitch: 0,
        emotion: "",
        style: "",
        enabled: false,
        updatedAt: new Date().toISOString(),
    };
}

/** 数值钳制工具 */
export function clampNumber(value: number, min: number, max: number): number {
    if (!Number.isFinite(value)) return min;
    return Math.min(max, Math.max(min, value));
}
