// lib/voice-profile-storage.ts — 角色声音配置存储（kv，按角色隔离）。
// Storage key：ai_phone_voice_profile_v1_{characterId}
// 无 characterId（用户模式）：不读写角色配置，继续用户默认声音（旧逻辑）。

import { kvGet, kvSet, kvRemove, kvKeysWithPrefix, registerDynamicPrefix } from "./kv-db";
import { clampNumber, createDefaultVoiceProfile, type VoiceProfile } from "./voice-profile-types";

const PROFILE_PREFIX = "ai_phone_voice_profile_v1_";

registerDynamicPrefix(PROFILE_PREFIX);

function cleanText(value: unknown, maxLength: number): string {
    return String(value ?? "").replace(/\u0000/g, "").trim().slice(0, maxLength);
}

function resolveOwnerId(characterId?: string): string {
    return cleanText(characterId, 160);
}

function profileKey(characterId: string): string {
    return `${PROFILE_PREFIX}${resolveOwnerId(characterId)}`;
}

function normalizeProfile(value: unknown, characterId: string): VoiceProfile | null {
    if (!value || typeof value !== "object") return null;
    const record = value as Record<string, unknown>;
    const fallback = createDefaultVoiceProfile(characterId);
    return {
        characterId,
        provider: typeof record.provider === "string" && record.provider.trim()
            ? record.provider.trim().slice(0, 40)
            : undefined,
        voiceId: typeof record.voiceId === "string" && record.voiceId.trim()
            ? record.voiceId.trim().slice(0, 160)
            : undefined,
        speed: typeof record.speed === "number" && Number.isFinite(record.speed)
            ? clampNumber(record.speed, 0.5, 2.0)
            : fallback.speed,
        pitch: typeof record.pitch === "number" && Number.isFinite(record.pitch)
            ? clampNumber(record.pitch, -12, 12)
            : fallback.pitch,
        emotion: typeof record.emotion === "string" && record.emotion.trim()
            ? record.emotion.trim().slice(0, 30)
            : undefined,
        style: typeof record.style === "string" && record.style.trim()
            ? record.style.trim().slice(0, 60)
            : undefined,
        enabled: record.enabled === true,
        updatedAt: cleanText(record.updatedAt, 80) || fallback.updatedAt,
    };
}

/**
 * 读取角色声音配置。
 * - 有 characterId：读取 ai_phone_voice_profile_v1_{characterId}
 * - 无 characterId / 无记录：返回 null（继续用户默认声音，旧逻辑）
 */
export function getVoiceProfile(characterId?: string): VoiceProfile | null {
    if (!characterId) return null;
    const ownerId = resolveOwnerId(characterId);
    if (!ownerId) return null;
    if (typeof window === "undefined") return null;
    try {
        const raw = kvGet(profileKey(ownerId));
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        return normalizeProfile(parsed, ownerId);
    } catch {
        return null;
    }
}

/** 保存角色声音配置（characterId 必填） */
export function setVoiceProfile(characterId: string, profile: VoiceProfile): void {
    const ownerId = resolveOwnerId(characterId);
    if (!ownerId || typeof window === "undefined") return;
    const normalized: VoiceProfile = {
        characterId: ownerId,
        provider: typeof profile.provider === "string" && profile.provider.trim()
            ? profile.provider.trim().slice(0, 40)
            : undefined,
        voiceId: typeof profile.voiceId === "string" && profile.voiceId.trim()
            ? profile.voiceId.trim().slice(0, 160)
            : undefined,
        speed: typeof profile.speed === "number" && Number.isFinite(profile.speed)
            ? clampNumber(profile.speed, 0.5, 2.0)
            : 1.0,
        pitch: typeof profile.pitch === "number" && Number.isFinite(profile.pitch)
            ? clampNumber(profile.pitch, -12, 12)
            : 0,
        emotion: typeof profile.emotion === "string" && profile.emotion.trim()
            ? profile.emotion.trim().slice(0, 30)
            : undefined,
        style: typeof profile.style === "string" && profile.style.trim()
            ? profile.style.trim().slice(0, 60)
            : undefined,
        enabled: profile.enabled === true,
        updatedAt: new Date().toISOString(),
    };
    try {
        kvSet(profileKey(ownerId), JSON.stringify(normalized));
    } catch {
        // ignore
    }
}

/** 删除角色声音配置（恢复为全局默认声音） */
export function deleteVoiceProfile(characterId: string): void {
    const ownerId = resolveOwnerId(characterId);
    if (!ownerId || typeof window === "undefined") return;
    try {
        kvRemove(profileKey(ownerId));
    } catch {
        // ignore
    }
}

/** 列出全部角色声音配置（不含用户模式） */
export function loadVoiceProfiles(): VoiceProfile[] {
    if (typeof window === "undefined") return [];
    const result: VoiceProfile[] = [];
    try {
        for (const key of kvKeysWithPrefix(PROFILE_PREFIX)) {
            const characterId = key.slice(PROFILE_PREFIX.length);
            if (!characterId) continue;
            const raw = kvGet(key);
            if (!raw) continue;
            const parsed = JSON.parse(raw);
            const profile = normalizeProfile(parsed, characterId);
            if (profile) result.push(profile);
        }
    } catch {
        // ignore
    }
    return result;
}
