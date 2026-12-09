// lib/character-state/state-storage.ts — 角色生活状态存储
// Key：ai_phone_life_state_v1_{characterId}（角色独立，用户模式无状态）
import { kvGet, kvKeysWithPrefix, kvSet, registerDynamicPrefix } from "../kv-db";
import { LIFE_STATE_MAX_ACTIVITY, type CharacterLifeActivity, type CharacterLifeState } from "./types";

const STATE_PREFIX = "ai_phone_life_state_v1_";

registerDynamicPrefix(STATE_PREFIX);

function cleanText(value: unknown, maxLength: number): string {
    return String(value ?? "").replace(/\u0000/g, "").trim().slice(0, maxLength);
}

function clampNumber(value: number, min = 0, max = 1): number {
    if (!Number.isFinite(value)) return min;
    return Math.min(max, Math.max(min, value));
}

function normalizeActivity(value: unknown): CharacterLifeActivity | null {
    if (!value || typeof value !== "object") return null;
    const record = value as Record<string, unknown>;
    const id = cleanText(record.id, 160);
    const characterId = cleanText(record.characterId, 160);
    const createdAt = cleanText(record.createdAt, 80);
    if (!id || !characterId || !createdAt) return null;
    return {
        id,
        characterId,
        type: isLifeEventType(record.type) ? record.type as CharacterLifeActivity["type"] : "system",
        title: cleanText(record.title, 160) || "生活活动",
        detail: cleanText(record.detail, 600) || undefined,
        createdAt,
    };
}

function isLifeEventType(value: unknown): boolean {
    return typeof value === "string" && (
        value === "chat" || value === "argument" || value === "idle" || value === "reading"
        || value === "shopping" || value === "music" || value === "diary" || value === "rest" || value === "system"
    );
}

export function normalizeLifeState(value: unknown, fallback: CharacterLifeState): CharacterLifeState {
    if (!value || typeof value !== "object") return fallback;
    const record = value as Record<string, unknown>;
    if (cleanText(record.characterId, 160) !== fallback.characterId) return fallback;
    return {
        characterId: fallback.characterId,
        mood: clampNumber(Number(record.mood ?? fallback.mood)),
        energy: clampNumber(Number(record.energy ?? fallback.energy)),
        loneliness: clampNumber(Number(record.loneliness ?? fallback.loneliness)),
        stress: clampNumber(Number(record.stress ?? fallback.stress)),
        interest: Array.isArray(record.interest)
            ? record.interest.map(item => cleanText(item, 40)).filter(Boolean).slice(0, 20)
            : fallback.interest,
        activity: Array.isArray(record.activity)
            ? record.activity.map(normalizeActivity).filter((item): item is CharacterLifeActivity => Boolean(item)).slice(0, LIFE_STATE_MAX_ACTIVITY)
            : [],
        updatedAt: typeof record.updatedAt === "string" ? record.updatedAt : fallback.updatedAt,
    };
}

function stateKey(characterId: string): string {
    return `${STATE_PREFIX}${cleanText(characterId, 160)}`;
}

export function loadLifeStateRaw(characterId: string): CharacterLifeState | null {
    const id = cleanText(characterId, 160);
    if (!id || typeof window === "undefined") return null;
    try {
        const raw = kvGet(stateKey(id));
        if (!raw) return null;
        return JSON.parse(raw) as CharacterLifeState;
    } catch {
        return null;
    }
}

export function saveLifeState(state: CharacterLifeState): void {
    const id = cleanText(state.characterId, 160);
    if (!id || typeof window === "undefined") return;
    const next: CharacterLifeState = { ...state, characterId: id, updatedAt: new Date().toISOString() };
    kvSet(stateKey(id), JSON.stringify(next));
    if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("character-life-state-updated", { detail: { characterId: id } }));
    }
}

export function resetLifeState(characterId: string): void {
    const id = cleanText(characterId, 160);
    if (!id) return;
    kvSet(stateKey(id), JSON.stringify({ characterId: id, mood: 0.5, energy: 0.8, loneliness: 0.3, stress: 0.2, interest: [], activity: [], updatedAt: new Date().toISOString() }));
}

export function loadAllLifeStates(): CharacterLifeState[] {
    if (typeof window === "undefined") return [];
    try {
        return kvKeysWithPrefix(STATE_PREFIX)
            .map(key => key.slice(STATE_PREFIX.length))
            .map(id => loadLifeStateRaw(id))
            .filter((state): state is CharacterLifeState => Boolean(state));
    } catch {
        return [];
    }
}