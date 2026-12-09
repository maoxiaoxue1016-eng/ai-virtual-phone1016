// lib/life-simulation/engine.ts — 角色生活模拟引擎
// 根据角色性格/兴趣/时间/精力/压力/孤独/情绪生成每日生活轨迹；
// 按时间推进完成日程动作（记录活动 + 影响角色生活状态）；
// 每日聚合生活总结并写入记忆投影接口。
// 连接其他系统（character-state / emotion / diary / music / reading / autonomous）时只读取，不修改其核心。
import { loadCharacters } from "../character-storage";
import { getCharacterLifeState, applyLifeEvent } from "../character-state/state-engine";
import { getVoiceEmotion } from "../voice-emotion-storage";
import { moodLabel } from "../character-state/types";
import { getCharacterInterestHints } from "../autonomous-engine/autonomous-engine";
import {
    addLifeEvent,
    clearLifeRecords,
    loadDailyLifeSummaries,
    loadDailySchedules,
    loadLifeEvents,
    recordLifeProjectionEvent,
    saveDailyLifeSummary,
    saveDailySchedule,
} from "./storage";
import {
    type DailyLifeStats,
    type DailyLifeSummary,
    type DailySchedule,
    type LifeSimulationAction,
    type LifeSimulationActionType,
    type LifeSimulationEvent,
} from "./types";

function cleanText(value: unknown, maxLength: number): string {
    return String(value ?? "").replace(/\u0000/g, "").trim().slice(0, maxLength);
}

function pad2(value: number): string {
    return String(value).padStart(2, "0");
}

function localDateKey(date: Date): string {
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function localTimeKey(date: Date): string {
    return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function minutesOf(timeKey: string): number {
    const match = /^(\d{2}):(\d{2})$/.exec(timeKey);
    if (!match) return 0;
    return Number(match[1]) * 60 + Number(match[2]);
}

function generateId(prefix: string): string {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

const EMOTION_LABELS: Record<string, string> = {
    neutral: "平静",
    happy: "开心",
    sad: "难过",
    angry: "生气",
    shy: "害羞",
    tired: "疲惫",
    excited: "兴奋",
};

/** 日程动作 → 角色生活状态事件类型（work/study/wake_up/sleep 不影响状态） */
const STATE_EFFECT_TYPE: Partial<Record<LifeSimulationActionType, "reading" | "music" | "shopping" | "rest" | "chat" | "system">> = {
    reading: "reading",
    music: "music",
    shopping: "shopping",
    rest: "rest",
    social: "chat",
};

type SlotSpec = {
    type: LifeSimulationActionType;
    title: string;
    startTime: string;
    durationMin: number;
    detail?: string;
};

/** 根据角色性格/兴趣/状态/情绪生成当天日程片段 */
function buildSlotSpecs(characterId: string): SlotSpec[] {
    const character = loadCharacters().find(item => item.id === characterId);
    const persona = `${character?.persona || ""} ${character?.personality || ""}`;
    const tags = Array.isArray(character?.tags) ? character.tags : [];
    const state = getCharacterLifeState(characterId);
    const emotion = getVoiceEmotion(characterId);
    const energy = state?.energy ?? 0.8;
    const stress = state?.stress ?? 0.2;
    const loneliness = state?.loneliness ?? 0.3;
    const mood = state?.mood ?? 0.5;
    const interestHints = getCharacterInterestHints(characterId);

    const isStudent = /学生|备考|考研|上课|读书|学习/i.test(persona) || tags.some(tag => /学生|备考|考研|上课|读书|学习/i.test(tag));
    const isWorker = /工作|上班|职场|加班|打工|程序员|老师|医生|开店/i.test(persona) || tags.some(tag => /工作|上班|职场|加班/i.test(tag));
    const lowEnergy = energy < 0.35;
    const highStress = stress >= 0.7;
    const highLoneliness = loneliness >= 0.65;
    const happy = mood >= 0.7;

    const slots: SlotSpec[] = [];

    slots.push({ type: "wake_up", title: "起床洗漱", startTime: "07:00", durationMin: 30 });

    // 上午主时段：精力低 → 补觉休息；学生 → 学习；其他 → 工作
    if (lowEnergy) {
        slots.push({ type: "rest", title: "补觉休息", startTime: "07:30", durationMin: 120, detail: "精力不足，先休息恢复" });
        slots.push({ type: "rest", title: "早餐与晨间整理", startTime: "09:30", durationMin: 60 });
    } else {
        slots.push({ type: "rest", title: "早餐与晨间整理", startTime: "07:30", durationMin: 60 });
        slots.push(
            isStudent
                ? { type: "study", title: "上午学习", startTime: "08:30", durationMin: 180, detail: "专注学习与练习" }
                : { type: "work", title: "上午工作", startTime: "08:30", durationMin: 180, detail: isWorker ? "认真完成工作" : "处理日常事务" },
        );
    }

    slots.push({ type: "rest", title: "午餐休息", startTime: "12:00", durationMin: 90 });

    // 下午主时段：压力高 → 休息；精力低 → 缩短
    const afternoonDuration = lowEnergy ? 90 : highStress ? 60 : 150;
    if (highStress) {
        slots.push({ type: "rest", title: "下午放松", startTime: "13:30", durationMin: afternoonDuration, detail: "压力较大，安排休息调整" });
    } else if (isStudent && !lowEnergy) {
        slots.push({ type: "study", title: "下午学习", startTime: "13:30", durationMin: afternoonDuration });
    } else if (lowEnergy) {
        slots.push({ type: "rest", title: "午后小憩", startTime: "13:30", durationMin: afternoonDuration });
    } else {
        slots.push({ type: "work", title: "下午工作", startTime: "13:30", durationMin: afternoonDuration });
    }

    // 傍晚：阅读兴趣 → 阅读；否则散步
    if (interestHints.includes("reading") && !lowEnergy) {
        slots.push({ type: "reading", title: "午后阅读", startTime: "16:00", durationMin: 60, detail: "享受一段安静的阅读时光" });
    } else {
        slots.push({ type: "rest", title: "散步放松", startTime: "16:00", durationMin: 60 });
    }

    // 晚餐社交：孤独高 → 想找用户聊天
    slots.push({
        type: "social",
        title: "晚餐与社交",
        startTime: "18:00",
        durationMin: 60,
        detail: highLoneliness ? "有点想找人聊聊天" : "轻松社交",
    });

    // 晚间自由时段（按兴趣拆分）
    const evening: SlotSpec[] = [];
    if (interestHints.includes("music")) {
        evening.push({ type: "music", title: "听喜欢的音乐", startTime: "19:00", durationMin: 60, detail: happy ? "心情不错，想听歌" : "用音乐放松一下" });
    }
    if (interestHints.includes("reading")) {
        evening.push({ type: "reading", title: "晚间阅读", startTime: "20:00", durationMin: 60 });
    }
    if (interestHints.includes("shopping")) {
        evening.push({ type: "shopping", title: "虚拟逛街", startTime: "21:00", durationMin: 45, detail: "看看新上架的商品，加入购物车" });
    }
    if (evening.length === 0) {
        evening.push({ type: "rest", title: "自由放松", startTime: "19:00", durationMin: 90 });
    }
    if (highStress || mood < 0.35) {
        evening.push({ type: "rest", title: "写日记整理心情", startTime: "21:45", durationMin: 30, detail: "把今天的感受写下来" });
    }
    slots.push(...evening);

    slots.push({ type: "sleep", title: "睡觉", startTime: "23:00", durationMin: 480 });
    return slots;
}

/** 生成（或重新生成）角色当天日程并保存 */
export function generateDailySchedule(characterId: string, nowArg?: Date): DailySchedule | null {
    const id = cleanText(characterId, 160);
    if (!id) return null;
    const now = nowArg && Number.isFinite(nowArg.getTime()) ? nowArg : new Date();
    const date = localDateKey(now);
    const actions: LifeSimulationAction[] = buildSlotSpecs(id).map(slot => ({
        id: generateId("life_action"),
        type: slot.type,
        title: slot.title,
        startTime: slot.startTime,
        durationMin: slot.durationMin,
        detail: slot.detail,
        completed: false,
    }));
    const schedule: DailySchedule = {
        id: `life_schedule_${date}_${id}`,
        characterId: id,
        date,
        actions,
        generatedAt: now.toISOString(),
        updatedAt: now.toISOString(),
    };
    saveDailySchedule(schedule);
    return schedule;
}

/** 读取当天日程；没有则生成（每天只会生成一次） */
export function getOrGenerateTodaySchedule(characterId: string, nowArg?: Date): DailySchedule | null {
    const id = cleanText(characterId, 160);
    if (!id) return null;
    const now = nowArg && Number.isFinite(nowArg.getTime()) ? nowArg : new Date();
    const date = localDateKey(now);
    const existing = loadDailySchedules(id).find(item => item.date === date);
    if (existing) return existing;
    return generateDailySchedule(id, now);
}

/**
 * 按时间推进生活：把“开始时间已到”的日程动作标记为完成，
 * 记录活动事件并影响角色生活状态。跨天打开时补完最近一天的动作。
 */
export function advanceDailyLife(
    characterId: string,
    nowArg?: Date,
): { schedule: DailySchedule | null; newEvents: LifeSimulationEvent[] } {
    const id = cleanText(characterId, 160);
    if (!id) return { schedule: null, newEvents: [] };
    const now = nowArg && Number.isFinite(nowArg.getTime()) ? nowArg : new Date();
    const schedules = loadDailySchedules(id);
    if (schedules.length === 0) return { schedule: null, newEvents: [] };

    const target = schedules[schedules.length - 1];
    const date = target.date;
    const currentMinutes = minutesOf(localTimeKey(now));
    const newEvents: LifeSimulationEvent[] = [];
    let changed = false;

    const actions = target.actions.map(action => {
        if (action.completed) return action;
        if (minutesOf(action.startTime) > currentMinutes) return action;
        changed = true;
        const completedAt = `${date}T${action.startTime}:00`;
        const event = addLifeEvent(id, {
            type: action.type,
            title: action.title,
            detail: action.detail,
            timestamp: completedAt,
            source: "engine",
        });
        if (event) newEvents.push(event);
        const effect = STATE_EFFECT_TYPE[action.type];
        if (effect && effect !== "system") {
            try {
                applyLifeEvent(id, { type: effect, title: action.title, detail: action.detail ? `生活日程：${action.detail}` : "生活日程" });
            } catch {
                /* 状态写入失败不影响生活记录 */
            }
        }
        return { ...action, completed: true, completedAt };
    });

    if (changed) {
        saveDailySchedule({ ...target, actions, updatedAt: now.toISOString() });
    }
    return { schedule: { ...target, actions }, newEvents };
}

/** 组装每日生活总结文案 */
function composeSummaryText(characterName: string, stats: DailyLifeStats, mood: string, emotionLabel?: string): string {
    const parts: string[] = [];
    if (stats.readingMinutes > 0) parts.push(`阅读约${stats.readingMinutes}分钟`);
    if (stats.musicCount > 0) parts.push(`听了${stats.musicCount}首歌`);
    if (stats.shoppingCount > 0) parts.push(`逛了${stats.shoppingCount}次街`);
    if (stats.workCount > 0) parts.push(`工作了${stats.workCount}个时段`);
    if (stats.studyCount > 0) parts.push(`学习了${stats.studyCount}个时段`);
    if (stats.diaryCount > 0) parts.push(`写了${stats.diaryCount}篇日记`);
    if (stats.socialCount > 0) parts.push(`参与了${stats.socialCount}次社交`);
    if (stats.restCount > 0) parts.push(`休息了${stats.restCount}次`);
    if (stats.autonomousCount > 0) parts.push(`自主行动${stats.autonomousCount}次`);
    const head = parts.length > 0 ? `${characterName}今天${parts.join("，")}` : `${characterName}今天比较安静，没有太多活动安排`;
    return `${head}，心情${mood}${emotionLabel ? `（情绪${emotionLabel}）` : ""}。`;
}

/**
 * 生成某天的每日生活总结（聚合日程/活动 + 只读 diary/music/reading/autonomous）。
 * 默认：总结文案变化时才重新保存并写入记忆投影；force=true 时强制重写。
 */
export async function buildDailyLifeSummary(
    characterId: string,
    dateArg?: string,
    nowArg?: Date,
    force = false,
): Promise<DailyLifeSummary | null> {
    const id = cleanText(characterId, 160);
    if (!id) return null;
    const now = nowArg && Number.isFinite(nowArg.getTime()) ? nowArg : new Date();
    const date = /^\d{4}-\d{2}-\d{2}$/.test(dateArg || "") ? dateArg! : localDateKey(now);
    const character = loadCharacters().find(item => item.id === id);
    const characterName = character?.name || id;
    const state = getCharacterLifeState(id);
    const emotion = getVoiceEmotion(id);
    const schedules = loadDailySchedules(id);
    const schedule = schedules.find(item => item.date === date) || null;
    const completed = schedule?.actions.filter(action => action.completed) || [];
    const events = loadLifeEvents(id).filter(event => (event.timestamp || "").slice(0, 10) === date);

    const stats: DailyLifeStats = {
        readingMinutes: completed.filter(action => action.type === "reading").reduce((sum, action) => sum + (action.durationMin || 0), 0),
        musicCount: events.filter(event => event.type === "music").length,
        shoppingCount: events.filter(event => event.type === "shopping").length,
        socialCount: events.filter(event => event.type === "social").length,
        workCount: completed.filter(action => action.type === "work").length,
        studyCount: completed.filter(action => action.type === "study").length,
        restCount: events.filter(event => event.type === "rest").length,
        diaryCount: 0,
        autonomousCount: 0,
    };

    // 只读取其他系统，失败不影响总结
    try {
        const { loadDiaryEntries } = await import("@/lib/diary-entry-storage");
        stats.diaryCount = loadDiaryEntries().filter(entry => entry.characterId === id && (entry.createdAt || "").slice(0, 10) === date).length;
    } catch { /* ignore */ }
    try {
        // 上游新版改了音乐模块的导出名：有就统计，没有就跳过。
        const music = (await import("@/lib/music-storage")) as unknown as Record<string, unknown>;
        const loadPlayHistory = music.loadPlayHistory as
            | ((characterId: string, limit: number) => Array<{ playedAt?: string }>)
            | undefined;
        if (typeof loadPlayHistory === "function") {
            const plays = loadPlayHistory(id, 100).filter(entry => (entry.playedAt || "").slice(0, 10) === date);
            if (plays.length > 0) stats.musicCount = Math.max(stats.musicCount, plays.length);
        }
    } catch { /* ignore */ }
    try {
        const reading = (await import("@/lib/reading-storage")) as unknown as Record<string, unknown>;
        const loadRecentReads = reading.loadRecentReads as
            | ((characterId: string, limit: number) => Promise<Array<{ readAt?: string }>>)
            | undefined;
        if (typeof loadRecentReads === "function") {
            const reads = await loadRecentReads(id, 100);
            const todayReads = reads.filter(entry => (entry.readAt || "").slice(0, 10) === date);
            if (todayReads.length > 0 && stats.readingMinutes === 0) {
                stats.readingMinutes = todayReads.length * 30;
            }
        }
    } catch { /* ignore */ }
    try {
        const { loadAutonomousEvents } = await import("@/lib/autonomous-engine/autonomous-storage");
        stats.autonomousCount = loadAutonomousEvents(id, 100).filter(event => (event.createdAt || "").slice(0, 10) === date).length;
    } catch { /* ignore */ }

    const mood = state ? moodLabel(state.mood) : "平静";
    const emotionLabel = emotion && emotion.enabled !== false ? (EMOTION_LABELS[emotion.emotion] || emotion.emotion) : undefined;
    const summaryText = composeSummaryText(characterName, stats, mood, emotionLabel);
    const existing = loadDailyLifeSummaries(id).find(item => item.date === date);
    if (existing && existing.summary === summaryText && !force) return existing;

    const summary: DailyLifeSummary = {
        id: `life_summary_${date}_${id}`,
        characterId: id,
        date,
        summary: summaryText,
        stats,
        moodLabel: mood,
        emotionLabel,
        createdAt: now.toISOString(),
    };
    saveDailyLifeSummary(summary);
    recordLifeProjectionEvent({ characterId: id, characterName, date, summary: summaryText, timestamp: now.toISOString() });
    return summary;
}

/** 今日生活视图：生成/读取今日日程 + 按时间推进 + 今日活动 + 今日总结 */
export async function getTodayLifeView(
    characterId: string,
    nowArg?: Date,
): Promise<{ schedule: DailySchedule | null; events: LifeSimulationEvent[]; summary: DailyLifeSummary | null }> {
    const id = cleanText(characterId, 160);
    if (!id) return { schedule: null, events: [], summary: null };
    const now = nowArg && Number.isFinite(nowArg.getTime()) ? nowArg : new Date();
    let schedule = getOrGenerateTodaySchedule(id, now);
    const advanced = advanceDailyLife(id, now);
    if (advanced.schedule) schedule = advanced.schedule;
    const date = localDateKey(now);
    const events = loadLifeEvents(id)
        .filter(event => (event.timestamp || "").slice(0, 10) === date)
        .sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    const summary = await buildDailyLifeSummary(id, date, now);
    return { schedule, events, summary };
}

/** 重置角色生活记录（日程/活动/总结/投影） */
export function resetLifeRecords(characterId: string): void {
    clearLifeRecords(cleanText(characterId, 160));
}