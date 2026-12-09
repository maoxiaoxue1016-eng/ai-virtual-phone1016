// lib/autonomous-engine/autonomous-storage.ts — 自主行为配置/事件/投影事件存储
// Key：
//   ai_phone_autonomous_config_v1_{characterId}        角色自主行为配置
//   ai_phone_autonomous_state_v1_{characterId}         调度状态（行为冷却/每日/每小时时间戳）
//   ai_phone_autonomous_events_{characterId}           自主行为事件日志
//   ai_phone_autonomous_projection_events_{characterId}投影事件（供未来接入角色记忆）
import { kvGet, kvKeysWithPrefix, kvRemove, kvSet, registerDynamicPrefix } from "../kv-db";
import {
    createDefaultAutonomousConfig,
    type AutonomousBehaviorType,
    type AutonomousCharacterConfig,
    type AutonomousEvent,
    type AutonomousEventResult,
    type AutonomousProjectionEntry,
} from "./types";

const CONFIG_PREFIX = "ai_phone_autonomous_config_v1_";
const STATE_PREFIX = "ai_phone_autonomous_state_v1_";
const EVENTS_PREFIX = "ai_phone_autonomous_events_";
const PROJECTION_PREFIX = "ai_phone_autonomous_projection_events_";

const MAX_EVENTS = 200;
const MAX_PROJECTION_EVENTS = 120;

registerDynamicPrefix(CONFIG_PREFIX);
registerDynamicPrefix(STATE_PREFIX);
registerDynamicPrefix(EVENTS_PREFIX);
registerDynamicPrefix(PROJECTION_PREFIX);

function cleanText(value: unknown, maxLength: number): string {
    return String(value ?? "").replace(/\u0000/g, "").trim().slice(0, maxLength);
}

function ownerKey(prefix: string, characterId: string): string {
    return `${prefix}${cleanText(characterId, 160)}`;
}

// ── 配置 ──────────────────────────────────────────

export function loadAutonomousConfig(characterId?: string): AutonomousCharacterConfig | null {
    const id = cleanText(characterId, 160);
    if (!id || typeof window === "undefined") return null;
    try {
                const raw = kvGet(ownerKey(CONFIG_PREFIX, id));
        if (!raw) return createDefaultAutonomousConfig(id);
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        if (parsed.characterId !== id) return null;
        const behaviorsRaw = parsed.behaviors && typeof parsed.behaviors === "object"
            ? (parsed.behaviors as Record<string, unknown>)
            : {};
        return {
            characterId: id,
            enabled: parsed.enabled === true,
            behaviors: {
                message: behaviorsRaw.message !== false,
                diary: behaviorsRaw.diary !== false,
                music: behaviorsRaw.music !== false,
                shopping: behaviorsRaw.shopping === true,
                food_delivery: behaviorsRaw.food_delivery === true,
                black_market: behaviorsRaw.black_market === true,
                memory: behaviorsRaw.memory !== false,
                tool: behaviorsRaw.tool === true,
                mcp: behaviorsRaw.mcp === true,
                social: behaviorsRaw.social === true,
                rest: behaviorsRaw.rest !== false,
            },
            level: parsed.level === "low" || parsed.level === "medium" || parsed.level === "high" ? parsed.level : "medium",
            highRiskAuthorized: parsed.highRiskAuthorized === true,
            updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : new Date().toISOString(),
        };
    } catch {
        return null;
    }
}

export function saveAutonomousConfig(config: AutonomousCharacterConfig): void {
    const id = cleanText(config.characterId, 160);
    if (!id || typeof window === "undefined") return;
    const next: AutonomousCharacterConfig = { ...config, characterId: id, updatedAt: new Date().toISOString() };
    kvSet(ownerKey(CONFIG_PREFIX, id), JSON.stringify(next));
    if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("autonomous-config-updated", { detail: { characterId: id } }));
    }
}

export function resetAutonomousConfig(characterId: string): void {
    const id = cleanText(characterId, 160);
    if (!id) return;
    saveAutonomousConfig(createDefaultAutonomousConfig(id));
}

export function loadAutonomousConfigs(): AutonomousCharacterConfig[] {
    if (typeof window === "undefined") return [];
    try {
        return kvKeysWithPrefix(CONFIG_PREFIX)
            .map(key => key.slice(CONFIG_PREFIX.length))
            .map(loadAutonomousConfig)
            .filter((config): config is AutonomousCharacterConfig => Boolean(config));
    } catch {
        return [];
    }
}

// ── 调度状态（冷却/周期） ─────────────────────────

export type AutonomousRunState = {
    lastRunAtByBehavior: Partial<Record<AutonomousBehaviorType, string>>;
    lastDailyAt?: string;
    lastHourlyAt?: string;
};

export function loadAutonomousRunState(characterId: string): AutonomousRunState {
    const id = cleanText(characterId, 160);
    if (!id || typeof window === "undefined") return { lastRunAtByBehavior: {} };
    try {
        const raw = kvGet(ownerKey(STATE_PREFIX, id));
        if (!raw) return { lastRunAtByBehavior: {} };
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        const lastRunRaw = parsed.lastRunAtByBehavior && typeof parsed.lastRunAtByBehavior === "object"
            ? (parsed.lastRunAtByBehavior as Record<string, unknown>)
            : {};
        const lastRunAtByBehavior: Partial<Record<AutonomousBehaviorType, string>> = {};
        for (const key of Object.keys(lastRunRaw)) {
            const value = lastRunRaw[key];
            if (typeof value === "string") lastRunAtByBehavior[key as AutonomousBehaviorType] = value;
        }
        return {
            lastRunAtByBehavior,
            lastDailyAt: typeof parsed.lastDailyAt === "string" ? parsed.lastDailyAt : undefined,
            lastHourlyAt: typeof parsed.lastHourlyAt === "string" ? parsed.lastHourlyAt : undefined,
        };
    } catch {
        return { lastRunAtByBehavior: {} };
    }
}

export function saveAutonomousRunState(characterId: string, state: AutonomousRunState): void {
    const id = cleanText(characterId, 160);
    if (!id || typeof window === "undefined") return;
    kvSet(ownerKey(STATE_PREFIX, id), JSON.stringify(state));
}

// ── 事件日志 ─────────────────────────────────────

function normalizeEvent(value: unknown): AutonomousEvent | null {
    if (!value || typeof value !== "object") return null;
    const record = value as Record<string, unknown>;
    const id = cleanText(record.id, 160);
    const characterId = cleanText(record.characterId, 160);
    const type = cleanText(record.type, 40) as AutonomousEvent["type"];
    const createdAt = cleanText(record.createdAt, 80);
    if (!id || !characterId || !createdAt) return null;
    return {
        id,
        characterId,
        characterName: cleanText(record.characterName, 80) || characterId,
        type: AUTONOMOUS_TYPE_SET.has(type) ? type : "memory",
        trigger: cleanText(record.trigger, 80) || "unknown",
        reason: cleanText(record.reason, 300) || "自主行为",
        createdAt,
        result: (record.result === "success" || record.result === "blocked" || record.result === "skipped" || record.result === "failed") ? record.result : "skipped",
        detail: cleanText(record.detail, 600) || undefined,
    };
}

const AUTONOMOUS_TYPE_SET = new Set<string>(["message", "diary", "music", "shopping", "food_delivery", "black_market", "memory", "tool", "mcp", "social", "rest"]);

export function recordAutonomousEvent(input: {
    characterId: string;
    characterName?: string;
    type: AutonomousBehaviorType;
    trigger: string;
    reason: string;
    result: AutonomousEventResult;
    detail?: string;
    createdAt?: string;
}): AutonomousEvent {
    const characterId = cleanText(input.characterId, 160);
    const event: AutonomousEvent = {
        id: `auto_event_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        characterId,
        characterName: cleanText(input.characterName, 80) || characterId,
        type: input.type,
        trigger: cleanText(input.trigger, 80) || "unknown",
        reason: cleanText(input.reason, 300) || "自主行为",
        createdAt: input.createdAt || new Date().toISOString(),
        result: input.result,
        detail: cleanText(input.detail, 600) || undefined,
    };
    if (!characterId || typeof window === "undefined") return event;
    try {
        const key = ownerKey(EVENTS_PREFIX, characterId);
        const current = loadEventsByKey(key);
        kvSet(key, JSON.stringify([event, ...current].slice(0, MAX_EVENTS)));
    } catch {
        /* ignore */
    }
    return event;
}

function loadEventsByKey(key: string): AutonomousEvent[] {
    try {
        const raw = kvGet(key);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed
            .map(normalizeEvent)
            .filter((event): event is AutonomousEvent => Boolean(event))
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    } catch {
        return [];
    }
}

export function loadAutonomousEvents(characterId: string, limit = 50): AutonomousEvent[] {
    const id = cleanText(characterId, 160);
    if (!id || typeof window === "undefined") return [];
    return loadEventsByKey(ownerKey(EVENTS_PREFIX, id)).slice(0, Math.max(1, Math.min(limit, MAX_EVENTS)));
}

export function clearAutonomousEvents(characterId: string): void {
    const id = cleanText(characterId, 160);
    if (!id) return;
    kvRemove(ownerKey(EVENTS_PREFIX, id));
}

// ── 投影事件（记忆接口预留） ─────────────────────

export function recordAutonomousProjectionEvent(input: {
    characterId: string;
    characterName?: string;
    eventType?: string;
    title: string;
    content?: string;
    behaviorType?: AutonomousBehaviorType;
    timestamp?: string;
}): AutonomousProjectionEntry | null {
    const characterId = cleanText(input.characterId, 160);
    const title = cleanText(input.title, 160);
    if (!characterId || !title) return null;
    const characterName = cleanText(input.characterName, 80) || characterId;
    const entry: AutonomousProjectionEntry = {
        id: `auto_proj_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        characterId,
        characterName,
        eventType: cleanText(input.eventType, 40) || "autonomous",
        title,
        content: cleanText(input.content, 2000) || `${characterName}执行了一次自主行为。`,
        behaviorType: input.behaviorType,
        timestamp: input.timestamp || new Date().toISOString(),
    };
    if (typeof window === "undefined") return entry;
    try {
        const key = ownerKey(PROJECTION_PREFIX, characterId);
        const current = loadProjectionByKey(key);
        kvSet(key, JSON.stringify([entry, ...current].slice(0, MAX_PROJECTION_EVENTS)));
    } catch {
        /* ignore */
    }
    return entry;
}

function normalizeProjection(value: unknown): AutonomousProjectionEntry | null {
    if (!value || typeof value !== "object") return null;
    const record = value as Record<string, unknown>;
    const id = cleanText(record.id, 160);
    const characterId = cleanText(record.characterId, 160);
    const title = cleanText(record.title, 160);
    const timestamp = cleanText(record.timestamp, 80);
    if (!id || !characterId || !title || !timestamp) return null;
    return {
        id,
        characterId,
        characterName: cleanText(record.characterName, 80) || characterId,
        eventType: cleanText(record.eventType, 40) || "autonomous",
        title,
        content: cleanText(record.content, 2000) || "",
        behaviorType: (record.behaviorType && AUTONOMOUS_TYPE_SET.has(String(record.behaviorType))) ? String(record.behaviorType) as AutonomousBehaviorType : undefined,
        timestamp,
    };
}

function loadProjectionByKey(key: string): AutonomousProjectionEntry[] {
    try {
        const raw = kvGet(key);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed
            .map(normalizeProjection)
            .filter((entry): entry is AutonomousProjectionEntry => Boolean(entry))
            .sort((a, b) => b.timestamp.localeCompare(a.timestamp));
    } catch {
        return [];
    }
}

export function loadAutonomousProjectionEntries(characterId: string, limit = 30): AutonomousProjectionEntry[] {
    const id = cleanText(characterId, 160);
    if (!id || typeof window === "undefined") return [];
    return loadProjectionByKey(ownerKey(PROJECTION_PREFIX, id)).slice(0, Math.max(1, Math.min(limit, MAX_PROJECTION_EVENTS)));
}

export function clearAutonomousProjectionEntries(characterId: string): void {
    const id = cleanText(characterId, 160);
    if (!id) return;
    kvRemove(ownerKey(PROJECTION_PREFIX, id));
}
