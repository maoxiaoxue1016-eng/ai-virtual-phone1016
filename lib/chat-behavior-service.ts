// lib/chat-behavior-service.ts — 角色聊天行为后台服务
// 与 follow-up 服务一样独立于 React 组件运行：
//   1. 用户消息落库后自动推进状态：sent → delivered（送达）→ read（已读，延迟按角色状态）
//   2. 角色自主决定回复：回复 / 延迟回复 / 不回复（已读不回）
//   3. 到点后优先交给已挂载的聊天室生成（保持打字指示器/流式体验），否则走后台回复
//   4. 已读不回：按人格延迟追加解释（“刚刚在忙”“看到消息了，忘记回复”）
// 兼容：群聊、线下模式、无角色（用户模式）完全保持旧逻辑。

import { bgSetInterval } from "./bg-timer";
import {
    CHAT_MESSAGE_PUSHED_EVENT,
    CHAT_REQUEST_REPLY_EVENT,
    loadChatMessages,
    loadChatSessions,
    updateChatMessageStatus,
} from "./chat-storage";
import type { ChatMessage } from "./chat-storage";
import { kvGet } from "./kv-db";
import { markNotificationsRead } from "./notification-center/notification-storage";
import { requestBackgroundChatReply } from "./follow-up-service";
import { loadAllChatBehaviorStates, loadChatBehavior, saveChatBehavior, createDefaultChatBehaviorState } from "./chat-behavior-storage";
import {
    currentActivityType,
    decideChatBehavior,
    decayChatActivity,
    recordChatRead,
    recordChatReply,
    recordChatSkipReply,
    recordUserRead,
} from "./chat-behavior-engine";
import type { ChatBehaviorState, PendingReadRecord, PendingReplyRecord } from "./chat-behavior-types";

const POLL_INTERVAL_MS = 2000;
const DELIVERED_MIN_MS = 300;
const DELIVERED_MAX_MS = 2500;
const FIRE_REPLY_MAX_RETRIES = 3;
const FIRE_REPLY_RETRY_DELAY_MS = 45_000;
const ACTIVITY_DECAY_INTERVAL_MS = 10 * 60 * 1000;
const PENDING_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const OFFLINE_MODE_PREFIX = "chat-offline-mode:";
export const CHAT_TYPING_STARTED_EVENT = "chat-behavior-typing-started";
export const CHAT_TYPING_ENDED_EVENT = "chat-behavior-typing-ended";
const TYPING_MIN_MS = 2000;
const TYPING_MAX_MS = 8000;

function randInt(min: number, max: number): number {
    return Math.round(min + Math.random() * (max - min));
}

function sleep(ms: number): Promise<void> {
    return new Promise<void>(resolve => window.setTimeout(resolve, ms));
}

function dispatchTyping(sessionId: string, characterId: string, started: boolean, durationMs?: number): void {
    if (typeof window === "undefined") return;
    window.dispatchEvent(new CustomEvent(started ? CHAT_TYPING_STARTED_EVENT : CHAT_TYPING_ENDED_EVENT, {
        detail: { sessionId, characterId, durationMs },
    }));
}

// ── Module state ───────────────────────────────────────────
let stopTimer: (() => void) | null = null;
let started = false;
let lastActivityDecayAt = 0;

const pendingDelivered = new Map<string, { sessionId: string; dueAt: number }>();
const pendingRead = new Map<string, PendingReadRecord>(); // key: messageId
const pendingReply = new Map<string, PendingReplyRecord>(); // key: sessionId
const firingReplies = new Set<string>(); // 正在生成回复的会话

// ── Lifecycle ──────────────────────────────────────────────

export function startChatBehaviorService(): void {
    if (started) return;
    started = true;
    if (typeof window === "undefined") return;
    console.log("[ChatBehavior] Service started, polling every", POLL_INTERVAL_MS, "ms");
    hydratePendingFromStorage();
    window.addEventListener(CHAT_MESSAGE_PUSHED_EVENT, onMessagePushed);
    stopTimer = bgSetInterval(poll, POLL_INTERVAL_MS);
}

export function stopChatBehaviorService(): void {
    if (!started) return;
    started = false;
    if (stopTimer) {
        stopTimer();
        stopTimer = null;
    }
    if (typeof window !== "undefined") {
        window.removeEventListener(CHAT_MESSAGE_PUSHED_EVENT, onMessagePushed);
    }
}

// ── Helpers ────────────────────────────────────────────────

function getOrCreateBehavior(characterId: string): ChatBehaviorState {
    const existing = loadChatBehavior(characterId);
    if (existing) return existing;
    const created = createDefaultChatBehaviorState(characterId);
    saveChatBehavior(created);
    return created;
}

function isOfflineMode(sessionId: string): boolean {
    try {
        return kvGet(OFFLINE_MODE_PREFIX + sessionId) === "1";
    } catch {
        return false;
    }
}

function dispatchChatUpdated(sessionId: string): void {
    if (typeof window === "undefined") return;
    window.dispatchEvent(new CustomEvent("chat-messages-updated", { detail: { sessionId } }));
}

function persistPending(characterId: string): void {
    const behavior = getOrCreateBehavior(characterId);
    const sessionsOfCharacter = new Set(
        loadChatSessions()
            .filter(s => !s.isGroup && s.contactId === characterId)
            .map(s => s.id),
    );
    behavior.pendingReads = [...pendingRead.values()]
        .filter(p => sessionsOfCharacter.has(p.sessionId))
        .slice(0, 200);
    behavior.pendingReplies = [...pendingReply.values()]
        .filter(p => p.characterId === characterId)
        .slice(0, 100);
    saveChatBehavior(behavior);
}

function hydratePendingFromStorage(): void {
    const states = loadAllChatBehaviorStates();
    const now = Date.now();
    for (const behavior of states) {
        for (const pending of behavior.pendingReads || []) {
            const due = Date.parse(pending.dueAt);
            if (!Number.isFinite(due) || due - now > PENDING_MAX_AGE_MS) continue;
            const existing = pendingRead.get(pending.messageId);
            if (!existing || Date.parse(existing.dueAt) < due) pendingRead.set(pending.messageId, pending);
        }
        for (const pending of behavior.pendingReplies || []) {
            const fireAt = Date.parse(pending.fireAt);
            if (!Number.isFinite(fireAt) || fireAt - now > PENDING_MAX_AGE_MS) continue;
            const existing = pendingReply.get(pending.sessionId);
            if (!existing || Date.parse(existing.fireAt) < fireAt) pendingReply.set(pending.sessionId, pending);
        }
        behavior.pendingReads = [];
        behavior.pendingReplies = [];
        saveChatBehavior(behavior);
    }
}

// ── Message events ─────────────────────────────────────────

function onMessagePushed(event: Event): void {
    const detail = (event as CustomEvent).detail as { message?: ChatMessage } | undefined;
    const message = detail?.message;
    if (!message) return;
    try {
        if (message.role === "user") handleUserMessage(message);
        else if (message.role === "assistant") handleAssistantMessage(message);
    } catch (error) {
        console.error("[ChatBehavior] message handler error:", error);
    }
}

function handleUserMessage(message: ChatMessage): void {
    if (message.status === "read" || message.status === "replied") return;
    const session = loadChatSessions().find(s => s.id === message.sessionId);
    if (!session || session.isGroup) return; // 群聊保持原逻辑
    const characterId = session.contactId;
    if (!characterId) return; // 用户模式保持原逻辑
    if (isOfflineMode(session.id)) return; // 线下模式保持原逻辑
    const behavior = getOrCreateBehavior(characterId);
    if (!behavior.enabled) return; // 关闭角色聊天行为：回到“点击生成”

    // 新消息 = 新的互动，重置该会话的“已读不回”标记
    delete behavior.readButUnreplied[session.id];

    // 1) 送达计划
    const deliveredAt = Date.now() + randInt(DELIVERED_MIN_MS, DELIVERED_MAX_MS);
    pendingDelivered.set(message.id, { sessionId: message.sessionId, dueAt: deliveredAt });

    // 2) 已读决策
    const decision = decideChatBehavior(characterId);
    const readDueAt = deliveredAt + decision.readDelayMs;
    pendingRead.set(message.id, {
        messageId: message.id,
        sessionId: message.sessionId,
        dueAt: new Date(readDueAt).toISOString(),
        replyDecision: decision.reply,
        replyDelaySec: decision.reply === "skip" ? undefined : decision.replyDelaySec,
        readReason: decision.reason,
    });

    // 3) 回复计划（同会话只保留一个，合并到最新消息的决策）
    if (decision.reply !== "skip") {
        const fireAt = readDueAt + (decision.replyDelaySec ?? 30) * 1000;
        pendingReply.set(message.sessionId, {
            sessionId: message.sessionId,
            characterId,
            fireAt: new Date(fireAt).toISOString(),
            reason: decision.reason,
            retries: 0,
        });
    }

    persistPending(characterId);
}
function handleAssistantMessage(message: ChatMessage): void {
    const session = loadChatSessions().find(s => s.id === message.sessionId);
    if (!session || session.isGroup) return;
    const characterId = session.contactId;
    if (!characterId) return;

    // 角色已回复：把该会话中“已读/送达/发送”且早于本条回复的用户消息标记为 replied
    const messages = loadChatMessages(session.id);
    const repliedAt = message.createdAt;
    let changed = false;
    let lastReadAtMs: number | null = null;
    for (const item of messages) {
        if (item.role !== "user" || item.id === message.id) continue;
        if (item.status === "replied") continue;
        if (item.status !== "read" && item.status !== "delivered" && item.status !== "sent") continue;
        if (Date.parse(item.createdAt) > Date.parse(repliedAt)) continue;
        updateChatMessageStatus(item.id, { status: "replied", repliedAt });
        const readAt = Date.parse(item.readAt || repliedAt);
        if (Number.isFinite(readAt) && (lastReadAtMs === null || readAt > lastReadAtMs)) lastReadAtMs = readAt;
        changed = true;
    }

    // 清除该会话的待回复与已读不回
    pendingReply.delete(session.id);
    const behavior = getOrCreateBehavior(characterId);
    delete behavior.readButUnreplied[session.id];
    persistPending(characterId);

    if (changed) {
        const lastReadAt = lastReadAtMs ? new Date(lastReadAtMs) : new Date(repliedAt);
        const delaySec = Math.max(0, Math.round((Date.parse(repliedAt) - lastReadAt.getTime()) / 1000));
        recordChatReply(characterId, session.id, delaySec, repliedAt);
        dispatchChatUpdated(session.id);
    }
}

// ── Poll loop ──────────────────────────────────────────────

function poll(): void {
    try {
        const now = Date.now();
        processDelivered(now);
        processRead(now);
        processReplies(now);
        processReadButUnreplied(now);
        if (now - lastActivityDecayAt >= ACTIVITY_DECAY_INTERVAL_MS) {
            lastActivityDecayAt = now;
            for (const behavior of loadAllChatBehaviorStates()) {
                decayChatActivity(behavior.characterId);
            }
        }
    } catch (error) {
        console.error("[ChatBehavior] poll error:", error);
    }
}

function processDelivered(now: number): void {
    for (const [messageId, item] of pendingDelivered) {
        if (item.dueAt > now) continue;
        pendingDelivered.delete(messageId);
        const message = loadChatMessages(item.sessionId).find(m => m.id === messageId);
        if (!message || message.role !== "user") continue;
        if (message.status !== "sent") continue;
        updateChatMessageStatus(messageId, { status: "delivered", deliveredAt: new Date(now).toISOString() });
        dispatchChatUpdated(item.sessionId);
    }
}

function processRead(now: number): void {
    for (const [messageId, pending] of pendingRead) {
        const due = Date.parse(pending.dueAt);
        if (!Number.isFinite(due) || due > now) continue;
        pendingRead.delete(messageId);
        const message = loadChatMessages(pending.sessionId).find(m => m.id === messageId);
        if (!message || message.role !== "user") continue;
        if (message.status === "replied") continue;
        updateChatMessageStatus(messageId, { status: "read", readAt: new Date(now).toISOString() });
        const session = loadChatSessions().find(s => s.id === pending.sessionId);
        const characterId = session?.contactId;
        if (characterId) {
            recordChatRead(characterId, pending.sessionId, new Date(now).toISOString());
            if (pending.replyDecision === "skip") {
                recordChatSkipReply(characterId, pending.sessionId, new Date(now).toISOString());
                persistPending(characterId);
            }
        }
        dispatchChatUpdated(pending.sessionId);
    }
}

function processReplies(now: number): void {
    for (const [sessionId, pending] of pendingReply) {
        const fireAt = Date.parse(pending.fireAt);
        if (!Number.isFinite(fireAt) || fireAt > now) continue;
        if (firingReplies.has(sessionId)) continue;
        pendingReply.delete(sessionId);
        const behavior = loadChatBehavior(pending.characterId);
        if (behavior) {
            behavior.pendingReplies = behavior.pendingReplies.filter(p => p.sessionId !== sessionId);
            saveChatBehavior(behavior);
        }
        void fireReply(pending);
    }
}
async function fireReply(pending: PendingReplyRecord): Promise<void> {
    firingReplies.add(pending.sessionId);
    try {
        const session = loadChatSessions().find(s => s.id === pending.sessionId);
        if (!session || session.isGroup) return;
        const characterId = session.contactId;
        if (!characterId || isOfflineMode(session.id)) return;

        // 输入状态：模拟“对方正在输入”2~8 秒随机，再发出回复
        const typingMs = randInt(TYPING_MIN_MS, TYPING_MAX_MS);
        dispatchTyping(pending.sessionId, characterId, true, typingMs);
        await sleep(typingMs);
        dispatchTyping(pending.sessionId, characterId, false, typingMs);

        // 优先交给已挂载的聊天室（保持打字指示器/流式体验）
        const detail: { sessionId: string; handled?: boolean; busy?: boolean } = { sessionId: pending.sessionId };
        window.dispatchEvent(new CustomEvent(CHAT_REQUEST_REPLY_EVENT, { detail }));
        if (detail.handled) {
            if (detail.busy && pending.retries < FIRE_REPLY_MAX_RETRIES) {
                // 正在生成中：稍后重试，避免重复生成
                pendingReply.set(pending.sessionId, {
                    ...pending,
                    fireAt: new Date(Date.now() + FIRE_REPLY_RETRY_DELAY_MS).toISOString(),
                    retries: pending.retries + 1,
                });
                persistPending(characterId);
            }
            return;
        }

        // 聊天室未挂载：后台生成
        const result = await requestBackgroundChatReply(pending.sessionId);
        if (result.ok === false && result.skipped === "already_running" && pending.retries < FIRE_REPLY_MAX_RETRIES) {
            pendingReply.set(pending.sessionId, {
                ...pending,
                fireAt: new Date(Date.now() + FIRE_REPLY_RETRY_DELAY_MS).toISOString(),
                retries: pending.retries + 1,
            });
            persistPending(characterId);
        }
    } catch (error) {
        console.error("[ChatBehavior] reply failed:", error);
        // 失败保留“生成回应”按钮（pendingGenerate 仍为 true），不无限自动重试
    } finally {
        firingReplies.delete(pending.sessionId);
    }
}

function processReadButUnreplied(now: number): void {
    const states = loadAllChatBehaviorStates();
    for (const behavior of states) {
        for (const [sessionId, record] of Object.entries(behavior.readButUnreplied || {})) {
            if (record.followUpFired) continue;
            const since = Date.parse(record.readAt);
            if (!Number.isFinite(since)) continue;
            const gapMs = readButUnrepliedGapMs(behavior, new Date(now));
            if (now - since < gapMs) continue;

            // 若期间已有角色回复，则清理记录
            const messages = loadChatMessages(sessionId);
            const latestAssistant = [...messages].reverse().find(m => m.role === "assistant");
            if (latestAssistant && Date.parse(latestAssistant.createdAt) > since) {
                delete behavior.readButUnreplied[sessionId];
                saveChatBehavior(behavior);
                continue;
            }
            if (firingReplies.has(sessionId)) continue;
            if (isOfflineMode(sessionId)) continue;

            record.followUpFired = true;
            saveChatBehavior(behavior);
            void fireReadButUnrepliedFollowUp(behavior.characterId, sessionId, record, since, now);
        }
    }
}

function readButUnrepliedGapMs(behavior: ChatBehaviorState, now: Date): number {
    const activity = currentActivityType(behavior.characterId, now);
    if (activity?.type === "sleep") return 60 * 60 * 1000;
    if (activity?.type === "work" || activity?.type === "study") return 30 * 60 * 1000;
    // 20~60 分钟，带随机
    return randInt(20, 60) * 60 * 1000;
}

async function fireReadButUnrepliedFollowUp(
    characterId: string,
    sessionId: string,
    record: { readAt: string },
    sinceMs: number,
    nowMs: number,
): Promise<void> {
    firingReplies.add(sessionId);
    try {
        const session = loadChatSessions().find(s => s.id === sessionId);
        if (!session || session.isGroup) return;
        const minutes = Math.max(1, Math.round((nowMs - sinceMs) / 60000));
        const hint = `[你已读过对方的消息但一直没有回复，距阅读已过约${minutes}分钟。请根据你的性格决定：可以主动补充一句（例如解释原因“刚刚在忙”“看到消息了，忘记回复”，或自然继续话题），也可以继续保持沉默。如果选择沉默，请只输出状态值和内心想法，不要输出聊天消息。]`;
        // 后台回复（聊天室挂载时也会展示打字指示）
        void hint;
        await requestBackgroundChatReply(sessionId);
    } catch (error) {
        console.error("[ChatBehavior] read-but-unreplied follow-up failed:", error);
    } finally {
        firingReplies.delete(sessionId);
    }
}

// ── 对外接口（聊天室可见性）──────────────────────────────

/**
 * 聊天室可见时调用：标记该会话中角色已发送的消息为“用户已读”，
 * 并记录 lastUserReadAt（角色可以感知用户是否看过自己的消息）。
 */
export function notifyChatRoomVisible(sessionId: string): void {
    try {
        const session = loadChatSessions().find(s => s.id === sessionId);
        if (!session || session.isGroup) return;
        const characterId = session.contactId;
        if (!characterId) return;
        const behavior = getOrCreateBehavior(characterId);
        const nowIso = new Date().toISOString();
        const messages = loadChatMessages(sessionId);
        let changed = false;
        for (const message of messages) {
            if (message.role !== "assistant") continue;
            if (message.status === "sending" || message.status === "failed") continue;
            if (message.status === "read" && message.readByUser) continue;
            updateChatMessageStatus(message.id, {
                status: "read",
                readByUser: true,
                userReadAt: nowIso,
            });
            changed = true;
        }
        if (changed) {
            recordUserRead(characterId, nowIso);
            dispatchChatUpdated(sessionId);
            // 通知中心联动：用户打开聊天室 → 该角色的聊天通知标记已读
            try {
                markNotificationsRead(characterId, "chat");
            } catch (error) {
                console.warn("[ChatBehavior] mark notifications read failed:", error);
            }
        } else if (!behavior.lastUserReadAt) {
            behavior.lastUserReadAt = nowIso;
            saveChatBehavior(behavior);
        }
    } catch (error) {
        console.error("[ChatBehavior] notify room visible error:", error);
    }
}