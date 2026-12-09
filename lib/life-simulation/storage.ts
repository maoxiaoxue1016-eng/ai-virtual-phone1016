// lib/life-simulation/storage.ts — 角色生活模拟存储
// Key：
//   ai_phone_life_events_v1_{characterId}           每日活动记录（事件）
//   ai_phone_life_schedules_v1_{characterId}        每日日程
//   ai_phone_life_summaries_v1_{characterId}        每日生活总结
//   ai_phone_life_projection_events_{characterId}   投影事件（记忆接口预留）
// 角色之间完全隔离；无 characterId 时保持用户模式（不读写）。
import { kvGet, kvRemove, kvSet, registerDynamicPrefix } from "../kv-db";
import { incrementEventCounter } from "../memory-storage";
import {
    LIFE_ACTION_TYPES,
    type DailyLifeStats,
    type DailyLifeSummary,
    type DailySchedule,
    type LifeSimulationAction,
    type LifeSimulationActionType,
    type LifeSimulationEvent,
} from "./types";

const EVENTS_PREFIX = "ai_phone_life_events_v1_";
const SCHEDULES_PREFIX = "ai_phone_life_schedules_v1_";
const SUMMARIES_PREFIX = "ai_phone_life_summaries_v1_";
const PROJECTION_PREFIX = "ai_phone_life_projection_events_";

const MAX_EVENTS = 500;
const MAX_SUMMARIES = 120;
const MAX_SCHEDULES = 90;
const MAX_PROJECTION_EVENTS = 120;

registerDynamicPrefix(EVENTS_PREFIX);
registerDynamicPrefix(SCHEDULES_PREFIX);
registerDynamicPrefix(SUMMARIES_PREFIX);
registerDynamicPrefix(PROJECTION_PREFIX);

function cleanText(value: unknown, maxLength: number): string {
    return String(value ?? "").replace(/\u0000/g, "").trim().slice(0, maxLength);
}

function isActionType(value: unknown): value is LifeSimulationActionType {
    return typeof value === "string" && (LIFE_ACTION_TYPES as string[]).includes(value);
}

function ownerKey(prefix: string, characterId: string): string {
    return `${prefix}${cleanText(characterId, 160)}`;
}

function parseList<T>(raw: string | null, normalize: (value: unknown) => T | null): T[] {
    if (!raw) return [];
    try {
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed.map(normalize).filter((item): item is T => Boolean(item));
    } catch {
        return [];
    }
}

function readListByKey<T>(key: string, normalize: (value: unknown) => T | null): T[] {
    if (typeof window === "undefined") return [];
    try {
        return parseList(kvGet(key), normalize);
    } catch {
        return [];
    }
}

function writeListByKey(key: string, items: unknown[], max: number): void {
    if (typeof window === "undefined") return;
    kvSet(key, JSON.stringify(items.slice(0, max)));
}

// ── 活动记录（事件） ─────────────────────────────

function normalizeEvent(value: unknown): LifeSimulationEvent | null {
    if (!value || typeof value !== "object") return null;
    const record = value as Record<string, unknown>;
    const id = cleanText(record.id, 160);
    const characterId = cleanText(record.characterId, 160);
    const timestamp = cleanText(record.timestamp, 80);
    if (!id || !characterId || !timestamp) return null;
    return {
        id,
        characterId,
        type: isActionType(record.type) ? record.type : "rest",
        title: cleanText(record.title, 160) || "生活活动",
        detail: cleanText(record.detail, 600) || undefined,
        timestamp,
        source: record.source === "manual" || record.source === "system" || record.source === "engine" ? record.source : "engine",
    };
}

export function loadLifeEvents(characterId?: string): LifeSimulationEvent[] {
    const id = cleanText(characterId, 160);
    if (!id) return [];
    return readListByKey(ownerKey(EVENTS_PREFIX, id), normalizeEvent);
}

export function saveLifeEvents(characterId: string, events: LifeSimulationEvent[]): void {
    const id = cleanText(characterId, 160);
    if (!id) return;
    const cleaned = events
        .map(normalizeEvent)
        .filter((event): event is LifeSimulationEvent => Boolean(event))
        .sort((a, b) => a.timestamp.localeCompare(b.timestamp))
        .slice(-MAX_EVENTS);
    writeListByKey(ownerKey(EVENTS_PREFIX, id), cleaned, MAX_EVENTS);
}

export function addLifeEvent(
    characterId: string,
    input: Omit<LifeSimulationEvent, "id" | "characterId">,
): LifeSimulationEvent | null {
    const id = cleanText(characterId, 160);
    const title = cleanText(input.title, 160);
    const timestamp = cleanText(input.timestamp, 80);
    if (!id || !title || !timestamp) return null;
    const event: LifeSimulationEvent = {
        id: `life_evt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        characterId: id,
        type: isActionType(input.type) ? input.type : "rest",
        title,
        detail: cleanText(input.detail, 600) || undefined,
        timestamp,
        source: input.source || "engine",
    };
    const events = loadLifeEvents(id);
    saveLifeEvents(id, [...events, event]);
    return event;
}

// ── 每日日程 ─────────────────────────────────────

function normalizeAction(value: unknown): LifeSimulationAction | null {
    if (!value || typeof value !== "object") return null;
    const record = value as Record<string, unknown>;
    const id = cleanText(record.id, 160);
    const startTime = cleanText(record.startTime, 8);
    if (!id || !/^\d{2}:\d{2}$/.test(startTime)) return null;
    return {
        id,
        type: isActionType(record.type) ? record.type : "rest",
        title: cleanText(record.title, 160) || "生活活动",
        startTime,
        durationMin: Number.isFinite(Number(record.durationMin)) ? Math.max(0, Math.min(24 * 60, Number(record.durationMin))) : 30,
        detail: cleanText(record.detail, 600) || undefined,
        completed: record.completed === true,
        completedAt: typeof record.completedAt === "string" ? record.completedAt : undefined,
    };
}

function normalizeSchedule(value: unknown): DailySchedule | null {
    if (!value || typeof value !== "object") return null;
    const record = value as Record<string, unknown>;
    const id = cleanText(record.id, 160);
    const characterId = cleanText(record.characterId, 160);
    const date = cleanText(record.date, 20);
    if (!id || !characterId || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
    return {
        id,
        characterId,
        date,
        actions: Array.isArray(record.actions)
            ? record.actions.map(normalizeAction).filter((action): action is LifeSimulationAction => Boolean(action))
            : [],
        generatedAt: typeof record.generatedAt === "string" ? record.generatedAt : new Date().toISOString(),
        updatedAt: typeof record.updatedAt === "string" ? record.updatedAt : new Date().toISOString(),
    };
}

export function loadDailySchedules(characterId?: string): DailySchedule[] {
    const id = cleanText(characterId, 160);
    if (!id) return [];
    return readListByKey(ownerKey(SCHEDULES_PREFIX, id), normalizeSchedule)
        .sort((a, b) => a.date.localeCompare(b.date));
}

export function saveDailySchedule(schedule: DailySchedule): void {
    const id = cleanText(schedule.characterId, 160);
    if (!id) return;
    const normalized = normalizeSchedule(schedule);
    if (!normalized) return;
    const schedules = loadDailySchedules(id);
    const next = [...schedules.filter(item => item.date !== normalized.date), normalized]
        .sort((a, b) => a.date.localeCompare(b.date))
        .slice(-MAX_SCHEDULES);
    writeListByKey(ownerKey(SCHEDULES_PREFIX, id), next, MAX_SCHEDULES);
}

// ── 每日生活总结 ─────────────────────────────────

function normalizeStats(value: unknown): DailyLifeStats {
    const record = (value && typeof value === "object") ? value as Record<string, unknown> : {};
    const num = (key: string): number => Number.isFinite(Number(record[key])) ? Math.max(0, Number(record[key])) : 0;
    return {
        readingMinutes: num("readingMinutes"),
        musicCount: num("musicCount"),
        shoppingCount: num("shoppingCount"),
        socialCount: num("socialCount"),
        workCount: num("workCount"),
        studyCount: num("studyCount"),
        restCount: num("restCount"),
        diaryCount: num("diaryCount"),
        autonomousCount: num("autonomousCount"),
    };
}

function normalizeSummary(value: unknown): DailyLifeSummary | null {
    if (!value || typeof value !== "object") return null;
    const record = value as Record<string, unknown>;
    const id = cleanText(record.id, 160);
    const characterId = cleanText(record.characterId, 160);
    const date = cleanText(record.date, 20);
    const summary = cleanText(record.summary, 2000);
    if (!id || !characterId || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !summary) return null;
    return {
        id,
        characterId,
        date,
        summary,
        stats: normalizeStats(record.stats),
        moodLabel: cleanText(record.moodLabel, 40) || "平静",
        emotionLabel: cleanText(record.emotionLabel, 40) || undefined,
        createdAt: typeof record.createdAt === "string" ? record.createdAt : new Date().toISOString(),
    };
}

export function loadDailyLifeSummaries(characterId?: string): DailyLifeSummary[] {
    const id = cleanText(characterId, 160);
    if (!id) return [];
    return readListByKey(ownerKey(SUMMARIES_PREFIX, id), normalizeSummary)
        .sort((a, b) => a.date.localeCompare(b.date));
}

export function saveDailyLifeSummary(summary: DailyLifeSummary): void {
    const id = cleanText(summary.characterId, 160);
    if (!id) return;
    const normalized = normalizeSummary(summary);
    if (!normalized) return;
    const summaries = loadDailyLifeSummaries(id);
    const next = [...summaries.filter(item => item.date !== normalized.date), normalized]
        .sort((a, b) => a.date.localeCompare(b.date))
        .slice(-MAX_SUMMARIES);
    writeListByKey(ownerKey(SUMMARIES_PREFIX, id), next, MAX_SUMMARIES);
}

// ── 清空 ─────────────────────────────────────────

export function clearLifeRecords(characterId: string): void {
    const id = cleanText(characterId, 160);
    if (!id || typeof window === "undefined") return;
    kvRemove(ownerKey(EVENTS_PREFIX, id));
    kvRemove(ownerKey(SCHEDULES_PREFIX, id));
    kvRemove(ownerKey(SUMMARIES_PREFIX, id));
    kvRemove(ownerKey(PROJECTION_PREFIX, id));
}

// ── 投影事件（记忆接口预留） ─────────────────────

export type LifeProjectionEntry = {
    id: string;
    characterId: string;
    characterName: string;
    /** YYYY-MM-DD */
    date: string;
    summary: string;
    timestamp: string;
};

function normalizeProjection(value: unknown): LifeProjectionEntry | null {
    if (!value || typeof value !== "object") return null;
    const record = value as Record<string, unknown>;
    const id = cleanText(record.id, 160);
    const characterId = cleanText(record.characterId, 160);
    const date = cleanText(record.date, 20);
    const summary = cleanText(record.summary, 2000);
    const timestamp = cleanText(record.timestamp, 80);
    if (!id || !characterId || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !summary || !timestamp) return null;
    return {
        id,
        characterId,
        characterName: cleanText(record.characterName, 80) || "角色",
        date,
        summary,
        timestamp,
    };
}

function loadProjectionByKey(key: string): LifeProjectionEntry[] {
    if (typeof window === "undefined") return [];
    try {
        return parseList(kvGet(key), normalizeProjection);
    } catch {
        return [];
    }
}

export function recordLifeProjectionEvent(input: {
    characterId: string;
    characterName?: string;
    date: string;
    summary: string;
    timestamp?: string;
}): LifeProjectionEntry | null {
    const characterId = cleanText(input.characterId, 160);
    const date = cleanText(input.date, 20);
    const summary = cleanText(input.summary, 2000);
    if (!characterId || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !summary) return null;
    const characterName = cleanText(input.characterName, 80) || characterId;
    const entry: LifeProjectionEntry = {
        id: `life_proj_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        characterId,
        characterName,
        date,
        summary,
        timestamp: input.timestamp || new Date().toISOString(),
    };
    if (typeof window === "undefined") return entry;
    try {
        const key = ownerKey(PROJECTION_PREFIX, characterId);
        const current = loadProjectionByKey(key);
        kvSet(key, JSON.stringify([entry, ...current].slice(0, MAX_PROJECTION_EVENTS)));
        // 生活总结计入记忆总结事件数（复用现有汇总链路）
        incrementEventCounter(characterId);
    } catch {
        /* ignore */
    }
    return entry;
}

export function loadLifeProjectionEntries(characterId: string, limit = 30): LifeProjectionEntry[] {
    const id = cleanText(characterId, 160);
    if (!id) return [];
    return loadProjectionByKey(ownerKey(PROJECTION_PREFIX, id))
        .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
        .slice(0, Math.max(1, limit));
}