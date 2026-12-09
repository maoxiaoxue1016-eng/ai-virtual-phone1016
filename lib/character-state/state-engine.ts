// lib/character-state/state-engine.ts — 角色生活状态引擎
// 职责：状态衰减（精力消耗/压力回落/孤独增长）、事件影响（聊天/争吵/阅读/购物/听歌/日记/休息）、
//       长时间未互动孤独抬升、聊天事件节流接入。
// 角色之间完全隔离；无 characterId 时保持用户模式（不做任何写入）。
import { loadCharacters } from "../character-storage";
import { classifyChatText, hoursSinceLastInteraction } from "../emotion-engine/emotion-engine";
import { loadLifeStateRaw, saveLifeState } from "./state-storage";
import {
    LIFE_STATE_DEFAULT,
    LIFE_STATE_MAX_ACTIVITY,
    type CharacterLifeEventInput,
    type CharacterLifeEventType,
    type CharacterLifeState,
} from "./types";

function cleanText(value: unknown, maxLength: number): string {
    return String(value ?? "").replace(/\u0000/g, "").trim().slice(0, maxLength);
}

function clampNumber(value: number, min = 0, max = 1): number {
    if (!Number.isFinite(value)) return min;
    return Math.min(max, Math.max(min, value));
}

function generateId(prefix: string): string {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

/** 事件 → 状态变化 */
const EVENT_EFFECTS: Record<CharacterLifeEventType, { mood?: number; energy?: number; loneliness?: number; stress?: number; title: string }> = {
    chat: { mood: 0.06, energy: -0.02, loneliness: -0.12, stress: -0.03, title: "与用户聊天" },
    argument: { mood: -0.12, stress: 0.2, loneliness: -0.04, title: "与用户发生争执" },
    idle: { loneliness: 0.15, title: "长时间没有互动" },
    reading: { mood: 0.02, energy: 0.03, stress: -0.08, title: "阅读书籍" },
    shopping: { mood: 0.08, energy: -0.03, stress: -0.02, title: "购物" },
    music: { mood: 0.05, energy: -0.01, stress: -0.03, title: "听音乐" },
    diary: { mood: 0.02, stress: -0.08, title: "写日记" },
    work: { mood: 0.02, energy: -0.08, stress: 0.06, title: "上班工作" },
    eat: { mood: 0.04, energy: 0.08, stress: -0.05, title: "吃饭" },
    rest: { energy: 0.3, stress: -0.05, title: "休息" },
    system: { title: "生活事件" },
};

/** 从人设/标签识别兴趣 */
function resolveInterest(characterId: string): string[] {
    const character = loadCharacters().find(item => item.id === characterId);
    if (!character) return [];
    const tags = Array.isArray(character.tags) ? character.tags : [];
    const persona = character.persona || "";
    const hints: string[] = [];
    if (/音乐|唱歌|听歌|歌|乐队/i.test(persona) || tags.some(tag => /音乐|唱歌|听歌|歌/i.test(tag))) hints.push("音乐");
    if (/购物|逛街|买买买|消费|种草/i.test(persona) || tags.some(tag => /购物|逛街|买/i.test(tag))) hints.push("购物");
    if (/阅读|看书|读书|小说|文学/i.test(persona) || tags.some(tag => /阅读|看书|读书/i.test(tag))) hints.push("阅读");
    return hints.slice(0, 8);
}

/** 状态衰减：精力随流逝时间消耗，压力回落，情绪向平静漂移（孤独由互动时长单独抬升） */
function decayState(state: CharacterLifeState, now: Date): CharacterLifeState {
    const updated = new Date(state.updatedAt);
    const hours = Number.isFinite(updated.getTime()) ? Math.max(0, (now.getTime() - updated.getTime()) / 3_600_000) : 0;
    if (hours <= 0) return state;
    return {
        ...state,
        mood: clampNumber(state.mood + (0.5 - state.mood) * Math.min(0.12, hours * 0.02)),
        energy: clampNumber(state.energy - hours * 0.02),
        stress: clampNumber(state.stress - hours * 0.01),
    };
}

/** 长时间未互动 → 孤独抬升 */
function applyIdleLoneliness(state: CharacterLifeState, characterId: string): CharacterLifeState {
    const idleHours = hoursSinceLastInteraction(characterId);
    if (idleHours === null) return state;
    const floor = idleHours >= 48 ? 0.8 : idleHours >= 24 ? 0.6 : idleHours >= 8 ? 0.45 : 0.3;
    if (state.loneliness < floor) {
        return { ...state, loneliness: floor };
    }
    return state;
}

/** 读取角色生活状态（无记录时按默认创建并持久化；每次读取先衰减+孤独抬升） */
export function getCharacterLifeState(characterId?: string): CharacterLifeState | null {
    const id = cleanText(characterId, 160);
    if (!id) return null; // 用户模式：无状态
    const now = new Date();
    const raw = loadLifeStateRaw(id);
    const fallback: CharacterLifeState = {
        characterId: id,
        mood: LIFE_STATE_DEFAULT.mood,
        energy: LIFE_STATE_DEFAULT.energy,
        loneliness: LIFE_STATE_DEFAULT.loneliness,
        stress: LIFE_STATE_DEFAULT.stress,
        interest: resolveInterest(id),
        activity: [],
        updatedAt: now.toISOString(),
    };
    const state = raw ? { ...fallback, ...raw, interest: raw.interest?.length ? raw.interest : fallback.interest } : fallback;
    const decayed = decayState(applyIdleLoneliness(state, id), now);
    saveLifeState(decayed);
    return decayed;
}

/** 记录一条活动日志（内部） */
function pushActivity(state: CharacterLifeState, type: CharacterLifeEventType, title: string, detail?: string, timestamp?: string): CharacterLifeState {
    const activityEntry = {
        id: generateId("life"),
        characterId: state.characterId,
        type,
        title: cleanText(title, 160) || "生活活动",
        detail: cleanText(detail, 600) || undefined,
        createdAt: timestamp || new Date().toISOString(),
    };
    return {
        ...state,
        activity: [activityEntry, ...(state.activity || [])].slice(0, LIFE_STATE_MAX_ACTIVITY),
    };
}

/** 应用生活事件（先衰减 → 叠加变化 → 记录活动 → 保存） */
export function applyLifeEvent(characterId: string | undefined, input: CharacterLifeEventInput): CharacterLifeState | null {
    const id = cleanText(characterId, 160);
    if (!id) return null; // 用户模式：不写角色状态
    const state = getCharacterLifeState(id);
    if (!state) return null;
    const effect = EVENT_EFFECTS[input.type] || EVENT_EFFECTS.system;
    const next: CharacterLifeState = {
        ...state,
        mood: clampNumber(state.mood + (effect.mood ?? 0)),
        energy: clampNumber(state.energy + (effect.energy ?? 0)),
        loneliness: clampNumber(state.loneliness + (effect.loneliness ?? 0)),
        stress: clampNumber(state.stress + (effect.stress ?? 0)),
    };
    const withActivity = pushActivity(next, input.type, input.title || effect.title, input.detail, input.timestamp);
    saveLifeState(withActivity);
    return withActivity;
}

/** 聊天事件节流（每个角色最短间隔 60s，防止高频写入） */
const lastChatEventAt = new Map<string, number>();
const CHAT_DEBOUNCE_MS = 60_000;

/** 聊天事件接入：按文本分类（争吵/夸奖→普通聊天），仅用户消息触发 */
export function applyChatLifeEvent(characterId: string | undefined, text: string): CharacterLifeState | null {
    const id = cleanText(characterId, 160);
    if (!id) return null;
    const now = Date.now();
    const last = lastChatEventAt.get(id) || 0;
    if (now - last < CHAT_DEBOUNCE_MS) return null;
    lastChatEventAt.set(id, now);
    const classified = classifyChatText(text);
    if (classified === "chat_argument") {
        return applyLifeEvent(id, { type: "argument", title: "与用户发生争执", detail: cleanText(text, 200) });
    }
    return applyLifeEvent(id, { type: "chat", title: "与用户聊天", detail: cleanText(text, 200) });
}

/** 手动休息（UI/自主行为使用） */
export function applyRestEvent(characterId: string | undefined, detail?: string): CharacterLifeState | null {
    return applyLifeEvent(characterId, { type: "rest", title: "休息恢复精力", detail });
}