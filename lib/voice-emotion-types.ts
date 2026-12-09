// lib/voice-emotion-types.ts — 角色声音情绪层（TTS Emotion Layer）类型与映射。
// 基于 Voice Profile 扩展：角色当前情绪自动调整语速/音调/风格/情绪参数。
// 无情绪 / neutral / 关闭时保持原声音（回退 Voice Profile）。

import { clampNumber, type VoiceProfile } from "./voice-profile-types";

/** 角色情绪（7 态） */
export type VoiceEmotion =
    | "neutral"
    | "happy"
    | "sad"
    | "angry"
    | "shy"
    | "tired"
    | "excited";

/** 角色声音情绪状态 */
export type VoiceEmotionState = {
    characterId?: string;
    emotion: VoiceEmotion;
    /** 情绪强度 0~1，默认 1；0 = 不调整（等价关闭） */
    intensity?: number;
    /** false = 关闭该角色情绪功能（回退 Voice Profile） */
    enabled?: boolean;
    updatedAt?: string;
};

/** 情绪对声音参数的调整量 */
export type VoiceEmotionParams = {
    /** 语速调整（乘性，+0.10 = +10%） */
    speedDelta?: number;
    /** 音调调整（百分比 × 全音调范围 24；+0.05 = +1.2） */
    pitchDelta?: number;
    /** 风格覆盖（Minimax style，可选） */
    style?: string;
    /** 情绪映射（Minimax emotion，可选） */
    emotion?: string;
};

export const VOICE_EMOTIONS: VoiceEmotion[] = [
    "neutral", "happy", "sad", "angry", "shy", "tired", "excited",
];

/** 情绪 → 声音参数映射 */
export const VOICE_EMOTION_PARAMS: Record<VoiceEmotion, VoiceEmotionParams> = {
    neutral: { speedDelta: 0, pitchDelta: 0, emotion: "neutral" },
    happy: { speedDelta: 0.10, pitchDelta: 0.05, emotion: "happy" },
    sad: { speedDelta: -0.10, pitchDelta: -0.05, emotion: "sad" },
    angry: { speedDelta: 0.05, pitchDelta: 0.05, emotion: "angry" },
    shy: { speedDelta: -0.05, pitchDelta: 0.08, emotion: "calm" },
    tired: { speedDelta: -0.15, pitchDelta: -0.03, emotion: "calm" },
    excited: { speedDelta: 0.15, pitchDelta: 0.10, emotion: "happy" },
};

/** 情绪状态 → 声音参数（应用 intensity 缩放；无状态 / neutral / 关闭 → null） */
export function resolveEmotionVoiceParams(state: VoiceEmotionState | null | undefined): VoiceEmotionParams | null {
    if (!state || state.enabled === false) return null;
    const emotion = state.emotion;
    if (emotion === "neutral") return null;
    const base = VOICE_EMOTION_PARAMS[emotion];
    if (!base) return null;
    const intensity = clampNumber(state.intensity ?? 1, 0, 1);
    if (intensity <= 0) return null;
    return {
        speedDelta: (base.speedDelta ?? 0) * intensity,
        pitchDelta: (base.pitchDelta ?? 0) * intensity,
        style: base.style,
        emotion: base.emotion,
    };
}

/**
 * 把情绪参数合并进 VoiceProfile（返回新对象）。
 * - 有 profile：在角色配置基础上叠加 speed/pitch，并覆盖 style/emotion（有映射时）
 * - 无 profile：生成临时 profile（仅情绪参数，其余跟随默认声音）
 */
export function applyEmotionParamsToProfile(
    characterId: string,
    profile: VoiceProfile | null | undefined,
    params: VoiceEmotionParams,
    updatedAt?: string,
): VoiceProfile {
    const baseSpeed = profile?.speed ?? 1.0;
    const basePitch = profile?.pitch ?? 0;
    return {
        ...(profile ?? {
            characterId,
            enabled: true,
            voiceId: undefined,
            updatedAt: updatedAt ?? new Date().toISOString(),
        }),
        speed: clampNumber(baseSpeed * (1 + (params.speedDelta ?? 0)), 0.5, 2.0),
        pitch: clampNumber(basePitch + (params.pitchDelta ?? 0) * 24, -12, 12),
        ...(params.style ? { style: params.style } : {}),
        ...(params.emotion ? { emotion: params.emotion } : {}),
    };
}
