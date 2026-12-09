// lib/voice-emotion-storage.ts — 角色声音情绪状态存储（kv，按角色隔离）。
// Storage key：ai_phone_voice_emotion_v1_{characterId}
// 无 characterId（用户模式）：不读写角色情绪，继续用户默认模式（旧逻辑）。

import { kvGet, kvSet, kvRemove, registerDynamicPrefix } from "./kv-db";
import { clampNumber } from "./voice-profile-types";
import { VOICE_EMOTIONS, type VoiceEmotion, type VoiceEmotionState } from "./voice-emotion-types";

const EMOTION_PREFIX = "ai_phone_voice_emotion_v1_";

registerDynamicPrefix(EMOTION_PREFIX);

function cleanText(value: unknown, maxLength: number): string {
    return String(value ?? "").replace(/\u0000/g, "").trim().slice(0, maxLength);
}

function resolveOwnerId(characterId?: string): string {
    return cleanText(characterId, 160);
}

function emotionKey(characterId: string): string {
    return `${EMOTION_PREFIX}${resolveOwnerId(characterId)}`;
}

function normalizeEmotionState(value: unknown, characterId: string): VoiceEmotionState | null {
    if (!value || typeof value !== "object") return null;
    const record = value as Record<string, unknown>;
    if (typeof record.emotion !== "string" || !(VOICE_EMOTIONS as readonly string[]).includes(record.emotion)) {
        return null;
    }
    return {
        characterId,
        emotion: record.emotion as VoiceEmotion,
        intensity: typeof record.intensity === "number" && Number.isFinite(record.intensity)
            ? clampNumber(record.intensity, 0, 1)
            : undefined,
        enabled: record.enabled === undefined ? undefined : record.enabled === true,
        updatedAt: cleanText(record.updatedAt, 80) || undefined,
    };
}

/**
 * 读取角色声音情绪状态。
 * - 有 characterId：读取 ai_phone_voice_emotion_v1_{characterId}
 * - 无 characterId / 无记录：返回 null（用户模式 / 无情绪，保持原声音）
 */
export function getVoiceEmotion(characterId?: string): VoiceEmotionState | null {
    if (!characterId) return null;
    const ownerId = resolveOwnerId(characterId);
    if (!ownerId || typeof window === "undefined") return null;
    try {
        const raw = kvGet(emotionKey(ownerId));
        if (!raw) return null;
        return normalizeEmotionState(JSON.parse(raw), ownerId);
    } catch {
        return null;
    }
}

/**
 * 设置角色声音情绪。
 * @param characterId 角色 ID（必填）
 * @param emotion 情绪名（如 "happy"）或部分状态（{ emotion, intensity?, enabled? }）
 */
export function setVoiceEmotion(characterId: string, emotion: VoiceEmotion | Partial<VoiceEmotionState>): VoiceEmotionState {
    const ownerId = resolveOwnerId(characterId);
    if (!ownerId) return { characterId: ownerId, emotion: "neutral" };
    const current = getVoiceEmotion(ownerId);
    const patch = typeof emotion === "string" ? { emotion } : emotion;
    const next: VoiceEmotionState = {
        characterId: ownerId,
        emotion: patch.emotion ?? current?.emotion ?? "neutral",
        intensity: patch.intensity !== undefined ? clampNumber(patch.intensity, 0, 1) : current?.intensity,
        enabled: patch.enabled !== undefined ? patch.enabled === true : current?.enabled,
        updatedAt: new Date().toISOString(),
    };
    if (typeof window !== "undefined") {
        try {
            kvSet(emotionKey(ownerId), JSON.stringify(next));
        } catch {
            // ignore
        }
    }
    return next;
}

/** 清除角色声音情绪（回退 Voice Profile / 默认声音） */
export function clearVoiceEmotion(characterId: string): void {
    const ownerId = resolveOwnerId(characterId);
    if (!ownerId || typeof window === "undefined") return;
    try {
        kvRemove(emotionKey(ownerId));
    } catch {
        // ignore
    }
}
