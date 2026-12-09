// lib/chat-behavior-engine.ts — 角色聊天行为决策引擎
// 输入：角色生活状态（精力/心情/孤独/压力）、声音情绪、自主程度。
// 输出：已读风格与延迟、回复决策（回复/延迟/不回复）与回复速度（5秒~数小时）。
// 所有决策带随机区间（不固定），角色之间完全隔离；无 characterId 时保持用户模式。

import { getCharacterLifeState } from "./character-state/state-engine";
import { getVoiceEmotion } from "./voice-emotion-storage";
import { loadAutonomousConfig } from "./autonomous-engine/autonomous-storage";
import { moodLabel, levelLabel } from "./character-state/types";
import type { ChatBehaviorDecision, ChatBehaviorContext, ChatMessageReadStyle, ChatMessageReplyDecision } from "./chat-behavior-types";
import { CHAT_BEHAVIOR_REPLY_MAX_DELAY_SEC, CHAT_BEHAVIOR_REPLY_MIN_DELAY_SEC } from "./chat-behavior-types";
import { createDefaultChatBehaviorState, loadChatBehavior, saveChatBehavior } from "./chat-behavior-storage";
import type { ChatMessageRecallDecision } from "./chat-behavior-types";

function rand(min: number, max: number): number {
    return min + Math.random() * (max - min);
}

function randInt(min: number, max: number): number {
    return Math.round(rand(min, max));
}

function clampDelaySec(value: number): number {
    return Math.min(CHAT_BEHAVIOR_REPLY_MAX_DELAY_SEC, Math.max(CHAT_BEHAVIOR_REPLY_MIN_DELAY_SEC, Math.round(value)));
}

/** 角色生活日程已停用：聊天行为只看精力、情绪与自主程度。 */
export function currentActivityType(
    _characterId: string,
    _nowArg?: Date,
): { type: string; title: string } | null {
    return null;
}

function safe<T>(fn: () => T, fallback: T): T {
    try {
        return fn();
    } catch {
        return fallback;
    }
}

/**
 * 根据角色当前状态生成聊天行为决策。
 * 规则示例：
 * - 睡觉：暂不读，醒来再回（延迟可达数小时）
 * - 工作/学习：延迟已读，忙完再回
 * - 压力高：可能“看了不回复”（已读不回）
 * - 孤独高/开心：立即已读、积极回复
 * - 疲惫：延迟回复（简单回复）
 * - 自主程度：high 回复更快更主动，low 更慢
 */
export function decideChatBehavior(characterId: string, nowArg?: Date): ChatBehaviorDecision {
    const now = nowArg && Number.isFinite(nowArg.getTime()) ? nowArg : new Date();
    const behavior = loadChatBehavior(characterId);

    const life = safe(() => getCharacterLifeState(characterId), null);
    const emotion = safe(() => getVoiceEmotion(characterId), null);
    const activity = currentActivityType(characterId, now);
    const autonomy = safe(() => loadAutonomousConfig(characterId), null);

    const energy = life?.energy ?? 0.8;
    const mood = life?.mood ?? 0.5;
    const loneliness = life?.loneliness ?? 0.3;
    const stress = life?.stress ?? 0.2;
    const emotionName = emotion?.emotion ?? "neutral";
    const activityType = activity?.type ?? null;

    const context: ChatBehaviorContext = {
        emotion: emotionName,
        emotionIntensity: emotion?.intensity,
        moodLabel: moodLabel(mood),
        energyLabel: levelLabel(energy),
        lonelinessLabel: levelLabel(loneliness),
        stressLabel: levelLabel(stress),
        activityType: activityType ?? undefined,
        activityTitle: activity?.title,
        autonomyLevel: autonomy?.level,
    };

    // ── 已读决策：立即读 / 延迟读 / 暂不读 ──
    let readStyle: ChatMessageReadStyle = "instant";
    let readDelayMs = randInt(1200, 6000);
    let readReason = "空闲：立即查看";

    if (activityType === "sleep") {
        readStyle = "hold";
        readDelayMs = randInt(20, 60) * 60 * 1000;
        readReason = "正在睡觉：暂时不看";
    } else if (activityType === "work" || activityType === "study") {
        readStyle = "delayed";
        readDelayMs = randInt(90, 420) * 1000;
        readReason = "正在工作/学习：稍后查看";
    } else if (energy <= 0.35) {
        readStyle = "delayed";
        readDelayMs = randInt(60, 300) * 1000;
        readReason = "精力不足：放慢节奏";
    } else if (loneliness >= 0.6) {
        readStyle = "instant";
        readDelayMs = randInt(800, 3000);
        readReason = "很孤独：立刻查看";
    } else if (stress >= 0.65) {
        readStyle = "delayed";
        readDelayMs = randInt(60, 240) * 1000;
        readReason = "压力大：先缓一缓";
    } else {
        readStyle = "instant";
        readDelayMs = randInt(1200, 6000);
        readReason = "空闲：立即查看";
    }

    // ── 回复决策：回复 / 延迟回复 / 不回复 ──
    let reply: ChatMessageReplyDecision = "reply";
    let replyDelaySec = randInt(8, 45);
    let replyReason = "空闲：较快回复";

    if (activityType === "sleep") {
        reply = "delay";
        replyDelaySec = randInt(30, 240) * 60; // 醒来再回（可达数小时）
        replyReason = "正在睡觉：醒来再回复";
    } else if (activityType === "work" || activityType === "study") {
        reply = "delay";
        replyDelaySec = randInt(2, 20) * 60;
        replyReason = "正在工作/学习：忙完再回";
    } else if (stress >= 0.65) {
        // 压力高：可能看了不回复（已读不回）
        if (Math.random() < 0.6) {
            reply = "skip";
            replyReason = "压力大：看了但不想回";
        } else {
            reply = "delay";
            replyDelaySec = randInt(10, 45) * 60;
            replyReason = "压力大：需要整理情绪";
        }
    } else if (emotionName === "tired") {
        reply = "delay";
        replyDelaySec = randInt(5, 25) * 60;
        replyReason = "疲惫：晚点简单回复";
    } else if (emotionName === "angry") {
        reply = "delay";
        replyDelaySec = randInt(3, 30) * 60;
        replyReason = "还在生气：暂时不想回";
    } else if (loneliness >= 0.55 || emotionName === "happy" || emotionName === "excited") {
        reply = "reply";
        replyDelaySec = randInt(5, 20);
        replyReason = "开心/孤独：积极回复";
    } else if (mood >= 0.55) {
        reply = "reply";
        replyDelaySec = randInt(8, 40);
        replyReason = "心情不错：正常回复";
    } else if (mood <= 0.35) {
        reply = "delay";
        replyDelaySec = randInt(3, 25) * 60;
        replyReason = "心情低落：想静静";
    } else {
        reply = "reply";
        replyDelaySec = randInt(10, 60);
        replyReason = "空闲：正常回复";
    }

    // 自主程度影响：high 更快更主动，low 更慢
    if (reply !== "skip") {
        const autonomyLevel = autonomy?.level ?? "medium";
        if (autonomyLevel === "high") replyDelaySec = clampDelaySec(replyDelaySec * 0.6);
        else if (autonomyLevel === "low") replyDelaySec = clampDelaySec(replyDelaySec * 1.6);
        else replyDelaySec = clampDelaySec(replyDelaySec);
    }

    return {
        readStyle,
        readDelayMs,
        reply,
        replyDelaySec: reply === "skip" ? undefined : replyDelaySec,
        typingMs: reply === "skip" ? undefined : randInt(2000, 8000),
        reason: `${readReason}；${replyReason}`,
        context,
    };
}

// ── 行为统计 ──────────────────────────────────────────────

function patchBehavior(characterId: string, patch: (state: NonNullable<ReturnType<typeof loadChatBehavior>>) => void): void {
    const behavior = loadChatBehavior(characterId) ?? createDefaultWithId(characterId);
    patch(behavior);
    saveBehavior(behavior);
}

function createDefaultWithId(characterId: string): NonNullable<ReturnType<typeof loadChatBehavior>> {
    return createDefaultChatBehaviorState(characterId);
}

function saveBehavior(state: NonNullable<ReturnType<typeof loadChatBehavior>>): void {
    saveChatBehavior(state);
}

export function recordChatRead(characterId: string, sessionId: string, atIso?: string): void {
    patchBehavior(characterId, (state) => {
        state.readCount += 1;
        state.lastReadAt = atIso || new Date().toISOString();
        state.chatActivity = Math.min(1, state.chatActivity + 0.03);
        const record = state.readButUnreplied[sessionId];
        if (record) record.readAt = state.lastReadAt;
    });
}

export function recordChatSkipReply(characterId: string, sessionId: string, atIso?: string): void {
    patchBehavior(characterId, (state) => {
        state.skipReplyCount += 1;
        // 已读不回：记录会话与阅读时间，供“未回复追加”机制使用
        state.readButUnreplied[sessionId] = {
            sessionId,
            readAt: atIso || new Date().toISOString(),
            followUpFired: false,
        };
    });
}

export function recordChatReply(characterId: string, sessionId: string, delaySec?: number, atIso?: string): void {
    patchBehavior(characterId, (state) => {
        state.replyCount += 1;
        state.lastRepliedAt = atIso || new Date().toISOString();
        if (typeof delaySec === "number" && Number.isFinite(delaySec) && delaySec >= 0) {
            if (typeof state.avgReplyDelaySec === "number" && Number.isFinite(state.avgReplyDelaySec)) {
                state.avgReplyDelaySec = Math.round(state.avgReplyDelaySec * 0.7 + delaySec * 0.3);
            } else {
                state.avgReplyDelaySec = Math.round(delaySec);
            }
        }
        state.chatActivity = Math.min(1, state.chatActivity + 0.05);
        delete state.readButUnreplied[sessionId];
    });
}

export function recordUserRead(characterId: string, atIso?: string): void {
    patchBehavior(characterId, (state) => {
        state.lastUserReadAt = atIso || new Date().toISOString();
    });
}

/** 活跃度随时间缓慢衰减（每小时调用约一次） */
export function decayChatActivity(characterId: string): void {
    patchBehavior(characterId, (state) => {
        state.chatActivity = Math.max(0.01, state.chatActivity - 0.01);
    });
}

export function setChatBehaviorEnabled(characterId: string, enabled: boolean): void {
    patchBehavior(characterId, (state) => {
        state.enabled = enabled === true;
    });
}

export function getChatBehaviorEnabled(characterId: string): boolean {
    return loadChatBehavior(characterId)?.enabled !== false;
}

/**
 * 角色发送消息后的「消息撤回」行为决策（message_recall）。
 * 依据：角色聊天行为设置（messageRecall 开关）、情绪、压力、精力与消息内容暗示。
 * 规则（确定性，无随机撤回）：
 *   1) 角色设置关闭撤回 → 永不撤回。
 *   2) 消息自带纠错/犹豫暗示（说错、打错、撤回、重发、口误等）→ 必然撤回（角色自己表达了撤回意图）。
 *   3) 无暗示时：仅当「压力高 + 谨慎型情绪（害羞/难过/中性）」同时出现才撤回，正常聊天永不随机撤回。
 * 角色之间完全隔离；返回延迟均在 2 分钟撤回窗口内。
 */
export function decideChatMessageRecall(
    characterId: string,
    message?: { content?: string; mediaType?: string },
): ChatMessageRecallDecision {
    // 消息撤回功能已移除：角色永不自动撤回消息。
    return { shouldRecall: false, delayMs: 0, reason: "消息撤回功能已移除" };
}