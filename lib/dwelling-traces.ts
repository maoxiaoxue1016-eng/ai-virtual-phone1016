// lib/dwelling-traces.ts — 栖所里留下的痕迹
// 拖鞋、半杯水、便签、落下的东西、礼物。不同的痕迹有不同的寿命：
// 有的第二天就淡了，有的一直留着，直到被收起来。

import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import type { DwellingLayout } from "./dwelling-storage";

export type DwellingTraceKind = "passing" | "note" | "leftBehind" | "gift" | "light" | "custom";
export type DwellingTraceFrom = "user" | "character" | "gift";

export type DwellingTrace = {
    id: string;
    characterId: string;
    roomId: string;
    kind: DwellingTraceKind;
    label: string;
    from: DwellingTraceFrom;
    note?: string;
    createdAt: string;
    /** 不填 = 一直留着，直到被收走 */
    expiresAt?: string;
};

const TRACE_KEY = "ai_phone_dwelling_traces_v1";
registerKvMigration(TRACE_KEY);

export const DWELLING_TRACE_UPDATED_EVENT = "ai-phone:dwelling-traces-updated";

/** 各类痕迹的默认寿命（天）；null = 不收就走 */
export const DWELLING_TRACE_TTL: Record<DwellingTraceKind, number | null> = {
    passing: 1,
    note: 7,
    leftBehind: null,
    gift: null,
    light: 0,
    custom: null,
};

export const DWELLING_TRACE_KIND_LABEL: Record<DwellingTraceKind, string> = {
    passing: "来过的痕迹",
    note: "留下的字",
    leftBehind: "落下的东西",
    gift: "收到的礼物",
    light: "光",
    custom: "自己留的",
};

const PASSING_LABELS = [
    "拖鞋歪在门口",
    "半杯凉了的茶",
    "椅子还留着温度",
    "被子被掀开一角",
    "台灯忘了关",
    "窗开着一条缝",
    "桌面上有一道水痕",
    "靠垫陷下去一块",
];

function hashString(value: string): number {
    let hash = 0;
    for (let i = 0; i < value.length; i += 1) {
        hash = (hash * 31 + value.charCodeAt(i)) >>> 0;
    }
    return hash;
}

function dayStamp(date = new Date()): string {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function nowIso(): string {
    return new Date().toISOString();
}

function readAll(): DwellingTrace[] {
    if (typeof window === "undefined") return [];
    try {
        const raw = kvGet(TRACE_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed.filter((item): item is DwellingTrace =>
            Boolean(item) && typeof item.id === "string" && typeof item.characterId === "string"
            && typeof item.roomId === "string" && typeof item.label === "string");
    } catch {
        return [];
    }
}

function writeAll(traces: DwellingTrace[]): void {
    if (typeof window === "undefined") return;
    const now = Date.now();
    const alive = traces.filter(trace => {
        if (!trace.expiresAt) return true;
        const at = Date.parse(trace.expiresAt);
        return Number.isFinite(at) ? at > now : true;
    }).slice(-400);
    try {
        kvSet(TRACE_KEY, JSON.stringify(alive));
        window.dispatchEvent(new Event(DWELLING_TRACE_UPDATED_EVENT));
    } catch { /* ignore quota */ }
}

function newId(): string {
    return `trace_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function listTraces(characterId: string, roomId?: string): DwellingTrace[] {
    if (!characterId) return [];
    const now = Date.now();
    return readAll()
        .filter(trace => trace.characterId === characterId)
        .filter(trace => (roomId ? trace.roomId === roomId : true))
        .filter(trace => {
            if (!trace.expiresAt) return true;
            const at = Date.parse(trace.expiresAt);
            return Number.isFinite(at) ? at > now : true;
        })
        .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
}

export function addTrace(
    characterId: string,
    roomId: string,
    input: {
        kind: DwellingTraceKind;
        label: string;
        from: DwellingTraceFrom;
        note?: string;
        /** 覆盖默认寿命（天）；传 null 表示一直留着 */
        ttlDays?: number | null;
    },
): DwellingTrace | null {
    const label = String(input.label || "").trim();
    if (!characterId || !roomId || !label) return null;
    const ttl = input.ttlDays === undefined ? DWELLING_TRACE_TTL[input.kind] : input.ttlDays;
    const createdAt = nowIso();
    const trace: DwellingTrace = {
        id: newId(),
        characterId,
        roomId,
        kind: input.kind,
        label: label.slice(0, 40),
        from: input.from,
        note: input.note ? String(input.note).slice(0, 80) : undefined,
        createdAt,
        expiresAt: ttl === null || ttl === undefined
            ? undefined
            : new Date(Date.now() + ttl * 24 * 60 * 60 * 1000).toISOString(),
    };
    writeAll([...readAll(), trace]);
    return trace;
}

export function removeTrace(characterId: string, traceId: string): void {
    writeAll(readAll().filter(trace => !(trace.characterId === characterId && trace.id === traceId)));
}

export function clearCharacterTraces(characterId: string): void {
    writeAll(readAll().filter(trace => trace.characterId !== characterId));
}

/**
 * 用户进房间时留一条淡淡的痕迹（同房间 12 小时内只留一条）。
 * 不是每次点开都写，免得满屏都是“来过的痕迹”。
 */
export function touchRoomVisit(characterId: string, roomId: string): void {
    if (!characterId || !roomId) return;
    const twelveHoursAgo = Date.now() - 12 * 60 * 60 * 1000;
    const recent = listTraces(characterId, roomId).some(trace =>
        trace.kind === "passing" && Date.parse(trace.createdAt) > twelveHoursAgo);
    if (recent) return;
    const pick = PASSING_LABELS[hashString(`${characterId}:${roomId}:${dayStamp()}`) % PASSING_LABELS.length];
    addTrace(characterId, roomId, { kind: "passing", label: pick, from: "user" });
}

/** 当前时段：给房间的光用 */
export type DwellingPeriod = "dawn" | "day" | "dusk" | "night";

export const DWELLING_PERIOD_LABELS: Record<DwellingPeriod, string> = {
    dawn: "清晨",
    day: "白天",
    dusk: "黄昏",
    night: "夜晚",
};

/** 取指定时区的小时；时区无效时退回本机时间 */
function hourInTimeZone(date: Date, timeZone?: string | null): number {
    const zone = String(timeZone || "").trim();
    if (!zone) return date.getHours();
    try {
        const parts = new Intl.DateTimeFormat("en-US", {
            timeZone: zone,
            hour: "2-digit",
            hourCycle: "h23",
        }).formatToParts(date);
        const hour = Number(parts.find(part => part.type === "hour")?.value);
        return Number.isFinite(hour) ? hour : date.getHours();
    } catch {
        return date.getHours();
    }
}

export function getDwellingPeriod(date = new Date(), timeZone?: string | null): DwellingPeriod {
    const hour = hourInTimeZone(date, timeZone);
    if (hour >= 5 && hour < 8) return "dawn";
    if (hour >= 8 && hour < 17) return "day";
    if (hour >= 17 && hour < 20) return "dusk";
    return "night";
}

/** 把痕迹压成给模型看的一小段 */
export function formatTracesForPrompt(characterId: string, layout?: DwellingLayout | null): string {
    if (!characterId) return "";
    const traces = listTraces(characterId);
    if (traces.length === 0) return "";
    const roomNameMap = new Map<string, string>();
    for (const room of layout?.rooms ?? []) roomNameMap.set(room.id, room.name);
    const byRoom = new Map<string, DwellingTrace[]>();
    for (const trace of traces) {
        const list = byRoom.get(trace.roomId) ?? [];
        list.push(trace);
        byRoom.set(trace.roomId, list);
    }
    const lines: string[] = ["[房间里留下的痕迹]"];
    for (const [roomId, list] of byRoom) {
        const roomName = roomNameMap.get(roomId) || "房间";
        const items = list.slice(-6).map(trace => {
            const who = trace.from === "user" ? "你留下的" : trace.from === "character" ? "ta 自己的" : "别人送的";
            return trace.note ? `${trace.label}（${who}，${trace.note}）` : `${trace.label}（${who}）`;
        });
        lines.push(`◆ ${roomName}：${items.join("、")}`);
    }
    return lines.join("\n");
}
