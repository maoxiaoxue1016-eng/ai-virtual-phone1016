// lib/chat-behavior-storage.ts — 角色聊天行为存储（kv，按角色隔离）
// Storage key：ai_phone_chat_behavior_v1_{characterId}
// 角色A的行为数据不能影响角色B；无 characterId（用户模式）不读写任何行为状态。

import { kvGet, kvSet, kvKeysWithPrefix, registerDynamicPrefix } from "./kv-db";
import {
    CHAT_BEHAVIOR_STORAGE_PREFIX,
    type ChatBehaviorState,
    type PendingReadRecord,
    type PendingReplyRecord,
    type ReadButUnrepliedRecord,
} from "./chat-behavior-types";

registerDynamicPrefix(CHAT_BEHAVIOR_STORAGE_PREFIX);

function cleanText(value: unknown, maxLength: number): string {
    return String(value ?? "").replace(/\u0000/g, "").trim().slice(0, maxLength);
}

function clamp01(value: number): number {
    if (!Number.isFinite(value)) return 0;
    return Math.min(1, Math.max(0, value));
}

function toInt(value: unknown): number {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

export function createDefaultChatBehaviorState(characterId: string): ChatBehaviorState {
    return {
        characterId: cleanText(characterId, 160),
        enabled: true,
        messageRecall: true,
        chatActivity: 0.2,
        avgReplyDelaySec: undefined,
        replyCount: 0,
        readCount: 0,
        skipReplyCount: 0,
        lastReadAt: undefined,
        lastRepliedAt: undefined,
        lastUserReadAt: undefined,
        readButUnreplied: {},
        pendingReads: [],
        pendingReplies: [],
        updatedAt: new Date().toISOString(),
    };
}

function behaviorKey(characterId: string): string {
    return `${CHAT_BEHAVIOR_STORAGE_PREFIX}${cleanText(characterId, 160)}`;
}

function normalizePendingRead(value: unknown): PendingReadRecord | null {
    if (!value || typeof value !== "object") return null;
    const record = value as Record<string, unknown>;
    const messageId = cleanText(record.messageId, 200);
    const sessionId = cleanText(record.sessionId, 200);
    const dueAt = cleanText(record.dueAt, 80);
    if (!messageId || !sessionId || !dueAt) return null;
    return {
        messageId,
        sessionId,
        dueAt,
        replyDecision: record.replyDecision === "skip" || record.replyDecision === "delay" ? record.replyDecision : "reply",
        replyDelaySec: typeof record.replyDelaySec === "number" && Number.isFinite(record.replyDelaySec)
            ? Math.max(0, record.replyDelaySec)
            : undefined,
        readReason: cleanText(record.readReason, 400) || "角色行为决策",
    };
}

function normalizePendingReply(value: unknown): PendingReplyRecord | null {
    if (!value || typeof value !== "object") return null;
    const record = value as Record<string, unknown>;
    const sessionId = cleanText(record.sessionId, 200);
    const characterId = cleanText(record.characterId, 200);
    const fireAt = cleanText(record.fireAt, 80);
    if (!sessionId || !characterId || !fireAt) return null;
    return {
        sessionId,
        characterId,
        fireAt,
        reason: cleanText(record.reason, 400) || "角色行为决策",
        retries: toInt(record.retries),
    };
}

function normalizeReadButUnreplied(value: unknown): Record<string, ReadButUnrepliedRecord> {
    if (!value || typeof value !== "object") return {};
    const result: Record<string, ReadButUnrepliedRecord> = {};
    for (const [sessionId, raw] of Object.entries(value as Record<string, unknown>)) {
        const id = cleanText(sessionId, 200);
        if (!id || !raw || typeof raw !== "object") continue;
        const record = raw as Record<string, unknown>;
        const readAt = cleanText(record.readAt, 80);
        if (!readAt) continue;
        result[id] = {
            sessionId: id,
            readAt,
            followUpFired: record.followUpFired === true,
        };
    }
    return result;
}

/**
 * 读取角色聊天行为状态。
 * - 有 characterId：读取 ai_phone_chat_behavior_v1_{characterId}
 * - 无 characterId / 无记录：返回 null（用户模式保持旧聊天）
 */
export function loadChatBehavior(characterId: string): ChatBehaviorState | null {
    const id = cleanText(characterId, 160);
    if (!id || typeof window === "undefined") return null;
    try {
        const raw = kvGet(behaviorKey(id));
        if (!raw) return null;
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        if (cleanText(parsed.characterId, 160) !== id) return null;
        const fallback = createDefaultChatBehaviorState(id);
        return {
            characterId: id,
            enabled: parsed.enabled !== false,
            messageRecall: parsed.messageRecall !== false,
            chatActivity: clamp01(Number(parsed.chatActivity ?? fallback.chatActivity)),
            avgReplyDelaySec: typeof parsed.avgReplyDelaySec === "number" && Number.isFinite(parsed.avgReplyDelaySec)
                ? Math.max(0, parsed.avgReplyDelaySec)
                : undefined,
            replyCount: toInt(parsed.replyCount),
            readCount: toInt(parsed.readCount),
            skipReplyCount: toInt(parsed.skipReplyCount),
            lastReadAt: cleanText(parsed.lastReadAt, 80) || undefined,
            lastRepliedAt: cleanText(parsed.lastRepliedAt, 80) || undefined,
            lastUserReadAt: cleanText(parsed.lastUserReadAt, 80) || undefined,
            readButUnreplied: normalizeReadButUnreplied(parsed.readButUnreplied),
            pendingReads: Array.isArray(parsed.pendingReads)
                ? parsed.pendingReads.map(normalizePendingRead).filter((item): item is PendingReadRecord => Boolean(item))
                : [],
            pendingReplies: Array.isArray(parsed.pendingReplies)
                ? parsed.pendingReplies.map(normalizePendingReply).filter((item): item is PendingReplyRecord => Boolean(item))
                : [],
            updatedAt: cleanText(parsed.updatedAt, 80) || new Date().toISOString(),
        };
    } catch {
        return null;
    }
}

export function saveChatBehavior(state: ChatBehaviorState): void {
    const id = cleanText(state.characterId, 160);
    if (!id || typeof window === "undefined") return;
    const next: ChatBehaviorState = { ...state, characterId: id, updatedAt: new Date().toISOString() };
    kvSet(behaviorKey(id), JSON.stringify(next));
    if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("chat-behavior-updated", { detail: { characterId: id } }));
    }
}

export function resetChatBehavior(characterId: string): void {
    const id = cleanText(characterId, 160);
    if (!id) return;
    saveChatBehavior(createDefaultChatBehaviorState(id));
}

export function loadAllChatBehaviorStates(): ChatBehaviorState[] {
    if (typeof window === "undefined") return [];
    try {
        return kvKeysWithPrefix(CHAT_BEHAVIOR_STORAGE_PREFIX)
            .map(key => key.slice(CHAT_BEHAVIOR_STORAGE_PREFIX.length))
            .map(id => loadChatBehavior(id))
            .filter((state): state is ChatBehaviorState => Boolean(state));
    } catch {
        return [];
    }
}