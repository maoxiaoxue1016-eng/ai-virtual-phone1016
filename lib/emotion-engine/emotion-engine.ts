// lib/emotion-engine/emotion-engine.ts 角色情绪自动化引擎
// 根据聊天、行为、时间事件计算角色情绪，并写入 voice-emotion-storage（TTS 情绪层自动生效）。
// 角色之间完全隔离：无 characterId 时保持用户模式，不做任何写入。
import { kvGet, kvRemove, kvSet, registerDynamicPrefix } from "../kv-db";
import { getVoiceEmotion, setVoiceEmotion } from "../voice-emotion-storage";
import { getEmotionRule } from "./emotion-rules";
import type { EmotionEvent, EmotionEventType, EmotionName, EmotionState } from "./types";

const LAST_INTERACTION_PREFIX = "ai_phone_emotion_last_interaction_v1_";
const EMOTION_PROJECTION_PREFIX = "ai_phone_emotion_projection_events_";
const MAX_EMOTION_PROJECTION_EVENTS = 120;

registerDynamicPrefix(LAST_INTERACTION_PREFIX);
registerDynamicPrefix(EMOTION_PROJECTION_PREFIX);

/** 超过多少小时未互动视为“长时间未互动” */
export const LONG_IDLE_HOURS = 48;
/** 超过多少小时未互动视为“冷落”（更重的 sad） */
export const NEGLECT_HOURS = 120;

const EMOTION_LABELS: Record<EmotionName, string> = {
    neutral: "平静",
    happy: "开心",
    sad: "难过",
    angry: "生气",
    shy: "害羞",
    tired: "疲惫",
    excited: "兴奋",
};

function cleanText(value: unknown, maxLength: number): string {
    return String(value ?? "").replace(/\u0000/g, "").trim().slice(0, maxLength);
}

function clampNumber(value: number, min: number, max: number): number {
    if (!Number.isFinite(value)) return min;
    return Math.min(max, Math.max(min, value));
}

function ownerKey(prefix: string, characterId: string): string {
    return `${prefix}${cleanText(characterId, 160)}`;
}

// ── 情绪计算 ──

export function computeEmotionState(current: EmotionState | null, event: EmotionEvent): EmotionState {
    const rule = getEmotionRule(event.type);
    const factor = clampNumber(event.intensity ?? 1, 0, 2);
    const baseIntensity = current && current.emotion === rule.target ? current.intensity : rule.fromBase;
    const intensity = clampNumber(baseIntensity + rule.delta * factor, 0, 1);
    return {
        emotion: rule.target,
        intensity,
        enabled: true,
        updatedAt: event.timestamp ?? new Date().toISOString(),
        reason: rule.note,
    };
}

/** 统一输出：写入角色声音情绪（TTS 情绪层自动生效）+ 记录投影事件 */
export function applyEmotionEvent(
    characterId: string | undefined,
    input: Omit<EmotionEvent, "characterId">,
): EmotionState | null {
    if (!characterId) return null; // 用户模式：不写角色情绪
    const current = getVoiceEmotion(characterId);
    const currentState: EmotionState | null = current
        ? {
              emotion: current.emotion,
              intensity: current.intensity ?? 0.5,
              enabled: current.enabled,
              updatedAt: current.updatedAt,
          }
        : null;
    const event: EmotionEvent = { ...input, characterId };
    const next = computeEmotionState(currentState, event);
    setVoiceEmotion(characterId, { emotion: next.emotion, intensity: next.intensity, enabled: true });
    recordEmotionProjectionEvent({
        characterId,
        characterName: input.characterName,
        eventType: event.type,
        emotion: next.emotion,
        intensity: next.intensity,
        reason: next.reason ?? event.type,
        detail: input.detail,
        source: input.source,
        timestamp: event.timestamp,
    });
    return next;
}

// ── 聊天情绪识别 ──

const PRAISE_KEYWORDS = ["夸", "棒", "厉害", "喜欢", "爱你", "真好", "优秀", "聪明", "可爱", "太好了", "崇拜"];
const NEGLECT_KEYWORDS = ["不理", "别烦", "走开", "没空", "不想理", "冷落", "忽略", "晾着"];
const APOLOGY_KEYWORDS = ["对不起", "抱歉", "不好意思", "我错了", "原谅", "道歉", "sorry", "sry"];
const ARGUMENT_KEYWORDS = ["烦死", "滚", "讨厌", "闭嘴", "过分", "生气", "吵架", "烦人", "气死"];

function matchAny(text: string, keywords: string[]): boolean {
    return keywords.some((kw) => text.includes(kw));
}

export function classifyChatText(text: string): EmotionEventType | null {
    const t = String(text ?? "").toLowerCase();
    if (!t.trim()) return null;
    if (matchAny(t, PRAISE_KEYWORDS)) return "chat_praise";
    if (matchAny(t, APOLOGY_KEYWORDS)) return "chat_apology";
    if (matchAny(t, ARGUMENT_KEYWORDS)) return "chat_argument";
    if (matchAny(t, NEGLECT_KEYWORDS)) return "chat_neglect";
    return null;
}

// ── 互动时间追踪 ──

export function touchLastInteraction(characterId: string): void {
    if (!characterId || typeof window === "undefined") return;
    try {
        kvSet(ownerKey(LAST_INTERACTION_PREFIX, characterId), new Date().toISOString());
    } catch {
        /* ignore */
    }
}

export function loadLastInteraction(characterId: string): string | null {
    if (!characterId || typeof window === "undefined") return null;
    try {
        const raw = kvGet(ownerKey(LAST_INTERACTION_PREFIX, characterId));
        if (!raw) return null;
        const time = Date.parse(cleanText(raw, 80));
        return Number.isFinite(time) ? new Date(time).toISOString() : null;
    } catch {
        return null;
    }
}

export function hoursSinceLastInteraction(characterId: string, fallback?: string): number | null {
    const last = fallback || loadLastInteraction(characterId);
    if (!last) return null;
    const time = Date.parse(last);
    if (!Number.isFinite(time)) return null;
    return Math.max(0, (Date.now() - time) / 3_600_000);
}

/** 长时间未互动 → sad（超长视为冷落更重）；无记录/未超阈值 → null */
export function evaluateTimeEmotion(characterId: string | undefined, lastInteractionAt?: string): EmotionState | null {
    if (!characterId) return null;
    const hours = hoursSinceLastInteraction(characterId, lastInteractionAt);
    if (hours == null || hours < LONG_IDLE_HOURS) return null;
    const intensity = clampNumber(hours / 240, 0, 1);
    return applyEmotionEvent(characterId, {
        type: hours >= NEGLECT_HOURS ? "chat_neglect" : "time_long_idle",
        intensity,
    });
}

// ── 聊天钩子（供 chat-room 调用） ──

/** 用户发送文本后调用：先检查长时间未互动，再按文本情绪覆盖，最后记录互动时间 */
export function applyChatTextEmotion(opts: {
    characterId?: string;
    characterName?: string;
    text: string;
    source?: string;
}): EmotionState | null {
    if (!opts.characterId) return null;
    let result = evaluateTimeEmotion(opts.characterId);
    const classified = classifyChatText(opts.text);
    if (classified) {
        result = applyEmotionEvent(opts.characterId, {
            type: classified,
            characterName: opts.characterName,
            detail: cleanText(opts.text, 200),
            source: opts.source,
        });
    }
    touchLastInteraction(opts.characterId);
    return result;
}

/** 用户送礼后调用 */
export function applyGiftEmotion(opts: {
    characterId?: string;
    characterName?: string;
    giftName?: string;
    source?: string;
}): EmotionState | null {
    if (!opts.characterId) return null;
    const result = applyEmotionEvent(opts.characterId, {
        type: "chat_gift",
        characterName: opts.characterName,
        detail: opts.giftName ? `收到礼物：${cleanText(opts.giftName, 120)}` : undefined,
        source: opts.source,
    });
    touchLastInteraction(opts.characterId);
    return result;
}

// ── 情绪投影事件（角色记忆接口，不强制接入长期总结） ──

export type EmotionProjectionEntry = {
    id: string;
    characterId: string;
    characterName: string;
    eventType: string;
    emotion: EmotionName;
    intensity: number;
    title: string;
    content: string;
    timestamp: string;
};

function normalizeProjectionEntry(value: unknown): EmotionProjectionEntry | null {
    if (!value || typeof value !== "object") return null;
    const record = value as Record<string, unknown>;
    const id = cleanText(record.id, 160);
    const characterId = cleanText(record.characterId, 160);
    const title = cleanText(record.title, 160);
    const content = cleanText(record.content, 2000);
    const timestamp = cleanText(record.timestamp, 80);
    const emotion = cleanText(record.emotion, 30);
    if (!id || !characterId || !title || !content || !timestamp) return null;
    return {
        id,
        characterId,
        characterName: cleanText(record.characterName, 80) || characterId,
        eventType: cleanText(record.eventType, 40) || "emotion",
        emotion: (EMOTION_LABELS as Record<string, string>)[emotion] ? (emotion as EmotionName) : "neutral",
        intensity: Number.isFinite(Number(record.intensity)) ? clampNumber(Number(record.intensity), 0, 1) : 0,
        title,
        content,
        timestamp,
    };
}

function loadProjectionByKey(key: string): EmotionProjectionEntry[] {
    if (typeof window === "undefined") return [];
    try {
        const raw = kvGet(key);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed
            .map(normalizeProjectionEntry)
            .filter((entry): entry is EmotionProjectionEntry => Boolean(entry))
            .sort((a, b) => b.timestamp.localeCompare(a.timestamp));
    } catch {
        return [];
    }
}

function saveProjectionByKey(key: string, entries: EmotionProjectionEntry[]): void {
    if (typeof window === "undefined") return;
    kvSet(key, JSON.stringify(entries.slice(0, MAX_EMOTION_PROJECTION_EVENTS)));
}

/** 记录角色情绪变化原因，例如“角色A因为收到礼物变得开心。” */
export function recordEmotionProjectionEvent(input: {
    characterId: string;
    characterName?: string;
    eventType: string;
    emotion: EmotionName;
    intensity: number;
    reason: string;
    detail?: string;
    source?: string;
    timestamp?: string;
}): EmotionProjectionEntry | null {
    const characterId = cleanText(input.characterId, 160);
    if (!characterId) return null;
    const characterName = cleanText(input.characterName, 80) || characterId;
    const reason = cleanText(input.reason, 120) || input.eventType;
    const label = EMOTION_LABELS[input.emotion] ?? input.emotion;
    const percent = Math.round(clampNumber(input.intensity, 0, 1) * 100);
    const title = `情绪变化：${label}`;
    const detailText = cleanText(input.detail, 200);
    const content = detailText
        ? `${characterName}因为${reason}变得${label}（强度 ${percent}%）。${detailText}`
        : `${characterName}因为${reason}变得${label}（强度 ${percent}%）。`;
    const timestamp = input.timestamp || new Date().toISOString();
    const entry: EmotionProjectionEntry = {
        id: `emotion_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        characterId,
        characterName,
        eventType: cleanText(input.eventType, 40) || "emotion",
        emotion: input.emotion,
        intensity: clampNumber(input.intensity, 0, 1),
        title,
        content,
        timestamp,
    };
    const key = ownerKey(EMOTION_PROJECTION_PREFIX, characterId);
    saveProjectionByKey(key, [entry, ...loadProjectionByKey(key)]);
    return entry;
}

export function loadEmotionProjectionEntries(characterId: string, limit = 30): EmotionProjectionEntry[] {
    const id = cleanText(characterId, 160);
    if (!id) return [];
    return loadProjectionByKey(ownerKey(EMOTION_PROJECTION_PREFIX, id)).slice(0, Math.max(1, Math.min(limit, MAX_EMOTION_PROJECTION_EVENTS)));
}

export function clearEmotionProjectionEntries(characterId: string): void {
    const id = cleanText(characterId, 160);
    if (!id) return;
    kvRemove(ownerKey(EMOTION_PROJECTION_PREFIX, id));
}