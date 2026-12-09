// lib/autonomous-engine/timed-wake.ts — 「定时醒来」（角色给自己排的到点任务）
//
// 与「稍后主动联系」的区别：
//   · 稍后主动联系 = 隔 N 分钟回来发一条消息，只能说话。
//   · 定时醒来     = 自己定几点（或每天几点）到点醒来；醒来后自己决定干什么，
//                    不只是发消息，也可以真的动手做事（调用工具 / 跑自己写的工作流）。
//
// 运行边界：纯前端，页面打开期间由调度器每 30 秒检查一次。
// 页面关掉期间不会执行；重新打开后会补跑 12 小时内到点的计划，超过 12 小时记为错过。
import { bgSetInterval } from "../bg-timer";
import { kvGet, kvSet, registerKvMigration } from "../kv-db";
import { getInternalCapability, SELF_WAKE_CAPABILITY_ID } from "../internal-capability-storage";
import type { ToolCall, ToolExecutionContext, ToolResult } from "../tool-executor";
import { syncNativeWakeAlarm } from "../shell/native-wake";

const STORAGE_KEY = "ai_phone_self_wake_jobs_v1";
const SETTINGS_KEY = "ai_phone_self_wake_settings_v1";
const DAILY_KEY = "ai_phone_self_wake_daily_v1";
const PROMPTS_KEY = "ai_phone_self_wake_prompts_v1";
registerKvMigration(STORAGE_KEY);
registerKvMigration(SETTINGS_KEY);
registerKvMigration(DAILY_KEY);
registerKvMigration(PROMPTS_KEY);

const POLL_INTERVAL_MS = 30_000;
/** 页面重开后最多补跑多久以内的计划 */
const CATCH_UP_MAX_MS = 12 * 60 * 60 * 1000;
/** 到点后多久之内还算「准时」；超过就算补跑 */
const ON_TIME_GRACE_MS = 5 * 60 * 1000;
const MAX_JOBS = 80;

export type SelfWakeMode = "message" | "work";
export type SelfWakeRepeat = "once" | "daily";
export type SelfWakeSource = "character" | "user";
export type SelfWakeStatus = "pending" | "done" | "skipped" | "failed";

export type SelfWakeJob = {
    id: string;
    characterId: string;
    sessionId?: string;
    createdAt: number;
    /** 到点时间（毫秒时间戳） */
    fireAt: number;
    mode: SelfWakeMode;
    repeat: SelfWakeRepeat;
    /** 留给自己的交代，可以留空（那就纯粹「醒了再说」） */
    intent: string;
    source: SelfWakeSource;
    status: SelfWakeStatus;
    runCount: number;
    lastRunAt?: number;
    lastResult?: string;
};

export type SelfWakeSettings = {
    /** 安静时段内不醒来（避免半夜三点自己发帖） */
    quietEnabled: boolean;
    /** 安静时段开始，单位是「当天第几分钟」 */
    quietStart: number;
    quietEnd: number;
    /** 每个角色每天最多醒几次 */
    maxPerDay: number;
};

export const DEFAULT_SELF_WAKE_SETTINGS: SelfWakeSettings = {
    quietEnabled: true,
    quietStart: 23 * 60 + 30,
    quietEnd: 7 * 60,
    maxPerDay: 6,
};

// ── 存储 ─────────────────────────────────────────────

function isJob(value: unknown): value is SelfWakeJob {
    if (!value || typeof value !== "object") return false;
    const item = value as Partial<SelfWakeJob>;
    return typeof item.id === "string"
        && typeof item.characterId === "string"
        && typeof item.createdAt === "number"
        && typeof item.fireAt === "number"
        && typeof item.intent === "string"
        && (item.mode === "message" || item.mode === "work")
        && (item.repeat === "once" || item.repeat === "daily")
        && typeof item.status === "string";
}

/** 每个角色一份「醒来时固定带上的提示」，空字符串=没有。按角色隔离。 */
export function loadSelfWakePrompt(characterId: string): string {
    if (typeof window === "undefined" || !characterId) return "";
    try {
        const parsed = JSON.parse(kvGet(PROMPTS_KEY) || "{}") as unknown;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return "";
        const value = (parsed as Record<string, unknown>)[characterId];
        return typeof value === "string" ? value : "";
    } catch {
        return "";
    }
}

export function saveSelfWakePrompt(characterId: string, prompt: string): void {
    if (typeof window === "undefined" || !characterId) return;
    let all: Record<string, unknown> = {};
    try {
        const parsed = JSON.parse(kvGet(PROMPTS_KEY) || "{}") as unknown;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            all = { ...(parsed as Record<string, unknown>) };
        }
    } catch {
        all = {};
    }
    const trimmed = prompt.trim();
    if (trimmed) all[characterId] = prompt;
    else delete all[characterId];
    kvSet(PROMPTS_KEY, JSON.stringify(all));
}

export function loadSelfWakeJobs(): SelfWakeJob[] {
    if (typeof window === "undefined") return [];
    try {
        const raw = kvGet(STORAGE_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        if (!Array.isArray(parsed)) return [];
        return parsed.filter(isJob).sort((a, b) => a.fireAt - b.fireAt);
    } catch {
        return [];
    }
}

function saveJobs(jobs: SelfWakeJob[]): void {
    if (typeof window === "undefined") return;
    kvSet(STORAGE_KEY, JSON.stringify(jobs.slice(0, MAX_JOBS)));
    scheduleNativeAlarm();
}

/**
 * 把「下一次该醒的时间」交给安卓壳去定原生闹钟。
 * App 被切后台 / 锁屏时，壳到点会把页面在后台拉起来跑一轮；浏览器里是空操作。
 */
function scheduleNativeAlarm(): void {
    try {
        const next = listPendingSelfWakeJobs()[0];
        syncNativeWakeAlarm(next ? next.fireAt : null);
    } catch (error) {
        console.warn("[SelfWake] 同步原生闹钟失败:", error);
    }
}

export function loadSelfWakeSettings(): SelfWakeSettings {
    if (typeof window === "undefined") return { ...DEFAULT_SELF_WAKE_SETTINGS };
    try {
        const raw = kvGet(SETTINGS_KEY);
        const parsed = raw ? JSON.parse(raw) : null;
        if (!parsed || typeof parsed !== "object") return { ...DEFAULT_SELF_WAKE_SETTINGS };
        const item = parsed as Partial<SelfWakeSettings>;
        return {
            quietEnabled: item.quietEnabled !== false,
            quietStart: typeof item.quietStart === "number" ? item.quietStart : DEFAULT_SELF_WAKE_SETTINGS.quietStart,
            quietEnd: typeof item.quietEnd === "number" ? item.quietEnd : DEFAULT_SELF_WAKE_SETTINGS.quietEnd,
            maxPerDay: typeof item.maxPerDay === "number" ? Math.max(1, Math.min(48, item.maxPerDay)) : DEFAULT_SELF_WAKE_SETTINGS.maxPerDay,
        };
    } catch {
        return { ...DEFAULT_SELF_WAKE_SETTINGS };
    }
}

export function saveSelfWakeSettings(next: SelfWakeSettings): void {
    if (typeof window === "undefined") return;
    kvSet(SETTINGS_KEY, JSON.stringify(next));
}

export function listPendingSelfWakeJobs(characterId?: string): SelfWakeJob[] {
    return loadSelfWakeJobs()
        .filter(job => job.status === "pending")
        .filter(job => (characterId ? job.characterId === characterId : true))
        .sort((a, b) => a.fireAt - b.fireAt);
}

export function upsertSelfWakeJob(job: SelfWakeJob): SelfWakeJob {
    const jobs = loadSelfWakeJobs().filter(item => item.id !== job.id);
    jobs.push(job);
    saveJobs(jobs);
    return job;
}

export function removeSelfWakeJob(id: string): void {
    saveJobs(loadSelfWakeJobs().filter(item => item.id !== id));
}

export function clearSelfWakeJobs(characterId?: string): void {
    if (!characterId) {
        saveJobs([]);
        return;
    }
    saveJobs(loadSelfWakeJobs().filter(item => item.characterId !== characterId));
}

let idSeed = 0;

function makeJobId(characterId: string): string {
    idSeed += 1;
    return `wake_${characterId}_${Date.now()}_${idSeed}_${Math.random().toString(36).slice(2, 6)}`;
}

/** 新建并保存一个醒来计划（角色侧工具和设置页共用） */
export function createSelfWakeJob(input: {
    characterId: string;
    sessionId?: string;
    fireAt: number;
    mode: SelfWakeMode;
    repeat: SelfWakeRepeat;
    intent: string;
    source: SelfWakeSource;
}): SelfWakeJob {
    const job: SelfWakeJob = {
        id: makeJobId(input.characterId),
        characterId: input.characterId,
        sessionId: input.sessionId,
        createdAt: Date.now(),
        fireAt: input.fireAt,
        mode: input.mode,
        repeat: input.repeat,
        intent: input.intent,
        source: input.source,
        status: "pending",
        runCount: 0,
    };
    return upsertSelfWakeJob(job);
}

// ── 每日次数配额 ──────────────────────────────────────

function dayKey(ms: number): string {
    const date = new Date(ms);
    return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

function loadDailyCounts(): Record<string, Record<string, number>> {
    if (typeof window === "undefined") return {};
    try {
        const raw = kvGet(DAILY_KEY);
        const parsed = raw ? JSON.parse(raw) : null;
        return parsed && typeof parsed === "object" ? parsed as Record<string, Record<string, number>> : {};
    } catch {
        return {};
    }
}

function saveDailyCounts(counts: Record<string, Record<string, number>>): void {
    if (typeof window === "undefined") return;
    const keys = Object.keys(counts).sort();
    while (keys.length > 3) {
        const drop = keys.shift();
        if (drop) delete counts[drop];
    }
    kvSet(DAILY_KEY, JSON.stringify(counts));
}

export function countSelfWakesToday(characterId: string, nowMs = Date.now()): number {
    const counts = loadDailyCounts();
    return counts[dayKey(nowMs)]?.[characterId] ?? 0;
}

function bumpDailyCount(characterId: string, nowMs: number): void {
    const counts = loadDailyCounts();
    const key = dayKey(nowMs);
    const day = counts[key] ?? {};
    day[characterId] = (day[characterId] ?? 0) + 1;
    counts[key] = day;
    saveDailyCounts(counts);
}

// ── 时间解析 / 显示 ───────────────────────────────────

function pad2(value: number): string {
    return value < 10 ? `0${value}` : String(value);
}

export function formatClock(ms: number): string {
    const date = new Date(ms);
    return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

export function formatWakeTime(ms: number): string {
    const date = new Date(ms);
    const now = new Date();
    const sameDay = date.getFullYear() === now.getFullYear()
        && date.getMonth() === now.getMonth()
        && date.getDate() === now.getDate();
    const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const isTomorrow = date.getFullYear() === tomorrow.getFullYear()
        && date.getMonth() === tomorrow.getMonth()
        && date.getDate() === tomorrow.getDate();
    if (sameDay) return `今天 ${formatClock(ms)}`;
    if (isTomorrow) return `明天 ${formatClock(ms)}`;
    return `${date.getMonth() + 1}月${date.getDate()}日 ${formatClock(ms)}`;
}

export function formatMinutesOfDay(minutes: number): string {
    const safe = ((Math.round(minutes) % 1440) + 1440) % 1440;
    return `${pad2(Math.floor(safe / 60))}:${pad2(safe % 60)}`;
}

export function parseMinutesOfDay(raw: string): number | null {
    const match = /^(\d{1,2})[:：](\d{1,2})$/.exec(String(raw || "").trim());
    if (!match) return null;
    const hour = Number(match[1]);
    const minute = Number(match[2]);
    if (hour > 23 || minute > 59) return null;
    return hour * 60 + minute;
}

function minutesOfDay(ms: number): number {
    const date = new Date(ms);
    return date.getHours() * 60 + date.getMinutes();
}

function inQuietWindow(minutes: number, settings: SelfWakeSettings): boolean {
    const { quietStart, quietEnd } = settings;
    if (quietStart === quietEnd) return false;
    if (quietStart < quietEnd) return minutes >= quietStart && minutes < quietEnd;
    return minutes >= quietStart || minutes < quietEnd;
}

/** 把时间往后推到安静时段之外（同一天内或次日） */
function deferPastQuiet(fireAt: number, settings: SelfWakeSettings): number {
    if (!settings.quietEnabled) return fireAt;
    let candidate = fireAt;
    for (let guard = 0; guard < 8; guard += 1) {
        if (!inQuietWindow(minutesOfDay(candidate), settings)) return candidate;
        const date = new Date(candidate);
        if (settings.quietStart < settings.quietEnd) {
            date.setHours(Math.floor(settings.quietEnd / 60), settings.quietEnd % 60, 0, 0);
            if (date.getTime() <= candidate) date.setDate(date.getDate() + 1);
        } else {
            date.setHours(Math.floor(settings.quietEnd / 60), settings.quietEnd % 60, 0, 0);
            if (date.getTime() <= candidate) date.setDate(date.getDate() + 1);
        }
        candidate = date.getTime();
    }
    return candidate;
}

/**
 * 把角色给的 `at` 解析成绝对时间：支持 "HH:mm" / "H:mm" / "YYYY-MM-DD HH:mm" / ISO 字符串。
 * 只给时间且今天已过 → 顺延到明天。
 */
export function parseWakeAt(raw: string, now: Date): number | null {
    const text = String(raw || "").trim();
    if (!text) return null;

    const clock = /^(\d{1,2})[:：](\d{1,2})$/.exec(text);
    if (clock) {
        const hour = Number(clock[1]);
        const minute = Number(clock[2]);
        if (hour > 23 || minute > 59) return null;
        const candidate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour, minute, 0, 0);
        if (candidate.getTime() <= now.getTime() + 60_000) candidate.setDate(candidate.getDate() + 1);
        return candidate.getTime();
    }

    const full = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})[ T](\d{1,2})[:：](\d{1,2})$/.exec(text);
    if (full) {
        const candidate = new Date(
            Number(full[1]), Number(full[2]) - 1, Number(full[3]),
            Number(full[4]), Number(full[5]), 0, 0,
        );
        return Number.isFinite(candidate.getTime()) ? candidate.getTime() : null;
    }

    const parsed = Date.parse(text);
    return Number.isFinite(parsed) ? parsed : null;
}

function nextDailyFireAt(fireAt: number, now: number): number {
    const step = 24 * 60 * 60 * 1000;
    let next = fireAt + step;
    while (next <= now) next += step;
    return next;
}

// ── 角色侧工具：「定时醒来」 ─────────────────────────────

function cleanString(value: unknown, maxLength: number): string {
    return String(value ?? "").replace(/\u0000/g, "").trim().slice(0, maxLength);
}

export async function executeSelfWakeTool(call: ToolCall, context?: ToolExecutionContext): Promise<ToolResult> {
    const capability = getInternalCapability(SELF_WAKE_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") {
        return {
            name: "定时醒来",
            success: false,
            error: "定时醒来能力未启用",
            userNotice: "定时醒来能力未启用",
        };
    }

    if (!context?.characterId || context.appId !== "chat" || context.sourceEngine !== "chat") {
        return {
            name: "定时醒来",
            success: false,
            error: "当前场景暂不支持定时醒来",
            userNotice: "当前场景暂不支持定时醒来",
        };
    }

    const intent = cleanString(call.args.intent ?? call.args.note ?? call.args.memo, 400);
    const now = new Date();
    const atRaw = call.args.at ?? call.args.time ?? call.args.when;
    const delayRaw = call.args.delayMinutes ?? call.args.delay_minutes;
    let fireAt: number | null = null;
    if (typeof atRaw === "string" && atRaw.trim()) {
        fireAt = parseWakeAt(atRaw, now);
    } else if (delayRaw !== undefined && delayRaw !== null && String(delayRaw).trim() !== "") {
        const minutes = Number(delayRaw);
        if (Number.isFinite(minutes) && minutes > 0) {
            fireAt = now.getTime() + Math.min(minutes, 60 * 24 * 30) * 60_000;
        }
    }
    if (!fireAt) {
        return {
            name: "定时醒来",
            success: false,
            error: "缺少或无法解析到点时间",
            userNotice: "没听清几点醒，再用一次",
        };
    }
    if (fireAt - now.getTime() < 60_000) {
        return {
            name: "定时醒来",
            success: false,
            error: "到点时间太近（至少 1 分钟后）",
            userNotice: "这个时间太近了，至少留 1 分钟",
        };
    }

    const mode: SelfWakeMode = call.args.mode === "work" ? "work" : "message";
    const repeat: SelfWakeRepeat = call.args.repeat === "daily" ? "daily" : "once";
    const settings = loadSelfWakeSettings();
    const adjusted = deferPastQuiet(fireAt, settings);

    const job = createSelfWakeJob({
        characterId: context.characterId,
        sessionId: context.sessionId,
        fireAt: adjusted,
        mode,
        repeat,
        intent,
        source: "character",
    });

    const whenText = `${formatWakeTime(job.fireAt)}${repeat === "daily" ? "（之后每天这个点）" : ""}`;
    const shifted = adjusted !== fireAt ? `（原本 ${formatClock(fireAt)} 落在安静时段，已顺延）` : "";
    return {
        name: "定时醒来",
        success: true,
        data: [
            `已排好：${whenText}醒来。${shifted}`,
            intent ? `留给自己的话：${intent}` : "没有留话，到点看情况自己决定。",
            `方式：${mode === "work" ? "可以动手做事（能用工具、能跑自己写的工作流）" : "以说话为主"}`,
        ].join("\n"),
        userNotice: `已定好 ${whenText} 醒来`,
    };
}

// ── 到点执行 ─────────────────────────────────────────

function buildWakePrompt(job: SelfWakeJob, characterName: string, now: Date, catchUp: boolean, extraPrompt = ""): string {
    const extra = extraPrompt.trim();
    const lines = [
        `现在是 ${formatClock(now.getTime())}。`,
        `你（${characterName}）之前给自己定了这个时间，现在到点了，你醒过来。`,
        job.intent ? `你当时给自己留的交代：${job.intent}` : "你当时没留具体交代，只说这个点醒来看看。",
        catchUp ? "（这个时间其实已经过去一会儿了，你现在才腾出手。）" : "",
        extra ? "【你给自己定的固定提醒，每次醒来都按这个来】" : "",
        extra,
        "",
        job.mode === "work"
            ? "现在没有别人在场，屋里就你自己。你想做什么就做什么——要动手就动手，你手上的工具可以直接调用，昨天自己写好的工具/工作流也能用。"
            : "现在没有别人在场。你可以想想这件事，也可以动手做点什么；要动手就直接调用工具，别只在嘴上说做了。也可以什么都不做。",
        "不用为了做而做，觉得没必要就不做；做不完也没关系，下次接着来。",
        "",
        "最后：如果想跟对方说点什么，就直接写出来，像平时发消息那样，一两句就够；",
        "如果觉得不必打扰对方，只输出 __SILENT__。",
        "不要解释你在做什么，不要写旁白。平时怎么回复，现在就怎么回复——状态栏、内心这些该有就有，按平时的格式来。",
    ];
    return lines.filter(line => line !== "").join("\n");
}

export type SelfWakeRunResult = { status: SelfWakeStatus; detail: string };

export async function runSelfWakeJob(job: SelfWakeJob, catchUp = false): Promise<SelfWakeRunResult> {
    if (typeof window === "undefined") return { status: "failed", detail: "定时醒来只能在 App 内运行" };

    try {
        const [{ loadChatSessions, loadChatMessages }, { generateChatCompletion, flattenCompletionResult }] =
            await Promise.all([import("@/lib/chat-storage"), import("@/lib/chat-engine")]);

        const session = loadChatSessions().find(item => !item.isGroup && item.contactId === job.characterId);
        if (!session) return { status: "failed", detail: "这个角色还没有聊天会话" };

        const { loadCharacters } = await import("@/lib/character-storage");
        const character = loadCharacters().find(item => item.id === job.characterId);
        const characterName = character?.name || job.characterId;
        const now = new Date();

        const prompt = buildWakePrompt(job, characterName, now, catchUp, loadSelfWakePrompt(job.characterId));
        const history = [{
            id: `_wake_${job.id}_${Date.now()}`,
            sessionId: session.id,
            role: "user" as const,
            content: prompt,
            status: "sent" as const,
            createdAt: now.toISOString(),
        }];

        const result = await generateChatCompletion(session, history, {
            appTags: ["chat", "text", "self_wake"],
            toolsAllowed: true,
            forceEnableTools: true,
        });
        const raw = flattenCompletionResult(result);
        const text = raw.replace(/__SILENT__/gi, "").trim();
        if (!text) return { status: "skipped", detail: "角色这次没吭声" };

        // 走普通回复同一条解析管线：状态栏/内心/状态值/富媒体动作都能正确落库，
        // 不会把 [状态栏] 原文当正文显示成一大段文字。
        const { parseAndSaveResponse } = await import("@/lib/follow-up-service");
        const saved = await parseAndSaveResponse(
            text.slice(0, 4000),
            session.id,
            0,
            undefined,
            loadChatMessages(session.id),
            { silent: true },
        );

        const { parseAIResponse } = await import("@/lib/rich-message-parser");
        const parsedPreview = parseAIResponse(text, []);
        const preview = parsedPreview.parts
            .map(part => (part.content || "").trim())
            .filter(Boolean)
            .join(" ")
            .slice(0, 80) || "发来一条消息";

        try {
            const { dispatchChatMessageNotice } = await import("@/lib/chat-notification-events");
            const { sendBrowserNotification } = await import("@/lib/browser-notification");
            if (saved.hasVisible) {
                dispatchChatMessageNotice({
                    sessionId: session.id,
                    senderName: characterName,
                    body: preview,
                    avatar: character?.avatar ?? null,
                });
                sendBrowserNotification(characterName, {
                    body: preview.slice(0, 50),
                    icon: character?.avatar || undefined,
                });
            }
        } catch {
            /* 通知失败不影响消息落地 */
        }

        return { status: "done", detail: text.slice(0, 120) };
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error ?? "未知错误");
        return { status: "failed", detail: `执行失败：${message.slice(0, 200)}` };
    }
}

const firing = new Set<string>();

async function processJob(job: SelfWakeJob, catchUp: boolean): Promise<void> {
    if (firing.has(job.id)) return;
    firing.add(job.id);
    try {
        const now = Date.now();
        const settings = loadSelfWakeSettings();
        const used = countSelfWakesToday(job.characterId, now);
        if (used >= settings.maxPerDay) {
            const all = loadSelfWakeJobs();
            const index = all.findIndex(item => item.id === job.id);
            if (index >= 0) {
                all[index] = job.repeat === "daily"
                    ? { ...all[index], fireAt: nextDailyFireAt(job.fireAt, now), lastResult: `今天已醒 ${used} 次，顺延到明天` }
                    : { ...all[index], status: "skipped", lastResult: `今天已醒 ${used} 次，这次跳过` };
                saveJobs(all);
            }
            return;
        }

        bumpDailyCount(job.characterId, now);
        const outcome = await runSelfWakeJob(job, catchUp);
        const finishedAt = Date.now();
        const all = loadSelfWakeJobs();
        const index = all.findIndex(item => item.id === job.id);
        if (index < 0) return;
        const current = all[index];
        const runCount = (current.runCount ?? 0) + 1;
        if (job.repeat === "daily") {
            all[index] = {
                ...current,
                fireAt: deferPastQuiet(nextDailyFireAt(job.fireAt, finishedAt), settings),
                status: "pending",
                runCount,
                lastRunAt: finishedAt,
                lastResult: outcome.detail,
            };
        } else {
            all[index] = {
                ...current,
                status: outcome.status,
                runCount,
                lastRunAt: finishedAt,
                lastResult: outcome.detail,
            };
        }
        saveJobs(all);
    } finally {
        firing.delete(job.id);
    }
}

/**
 * 检查并执行到点的计划。
 * @param catchUp 为 true 时把「页面关闭期间错过、且不超过 12 小时」的一并补跑。
 */
export async function pollSelfWakes(catchUp = false): Promise<number> {
    if (typeof window === "undefined") return 0;
    const now = Date.now();
    const settings = loadSelfWakeSettings();
    const jobs = loadSelfWakeJobs();
    const due: SelfWakeJob[] = [];

    for (let index = 0; index < jobs.length; index += 1) {
        const job = jobs[index];
        if (job.status !== "pending") continue;
        if (firing.has(job.id)) continue;
        if (job.fireAt > now) continue;

        // 安静时段：顺延，不吵
        if (settings.quietEnabled && inQuietWindow(minutesOfDay(job.fireAt), settings)) {
            jobs[index] = {
                ...job,
                fireAt: deferPastQuiet(job.fireAt, settings),
                lastResult: "落在安静时段，已顺延",
            };
            continue;
        }

        // 错过太久：单次计划记错过，每日计划顺延
        if (job.fireAt < now - CATCH_UP_MAX_MS) {
            jobs[index] = job.repeat === "daily"
                ? { ...job, fireAt: deferPastQuiet(nextDailyFireAt(job.fireAt, now), settings), lastResult: "错过太久，已顺延" }
                : { ...job, status: "skipped", lastResult: "页面关闭太久，这次错过了" };
            continue;
        }

        // 非补跑模式下只处理最近 5 分钟内到点的（更早的等下次补跑）
        if (!catchUp && job.fireAt < now - ON_TIME_GRACE_MS) continue;

        due.push(job);
    }
    saveJobs(jobs);

    for (const job of due) {
        const late = now - job.fireAt > ON_TIME_GRACE_MS;
        void processJob(job, late);
    }
    return due.length;
}

// ── 调度器 ───────────────────────────────────────────

let stopTimer: (() => void) | null = null;

export function startSelfWakeScheduler(): void {
    if (stopTimer) return;
    stopTimer = bgSetInterval(() => {
        void pollSelfWakes(false).catch(error => console.warn("[SelfWake] poll error:", error));
    }, POLL_INTERVAL_MS);
    console.log("[SelfWake] 定时醒来调度器已启动");
    scheduleNativeAlarm();
    void pollSelfWakes(true).catch(error => console.warn("[SelfWake] catch-up error:", error));
}

export function stopSelfWakeScheduler(): void {
    if (stopTimer) {
        stopTimer();
        stopTimer = null;
    }
}