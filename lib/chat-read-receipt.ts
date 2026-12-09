// lib/chat-read-receipt.ts — 已读回执（外挂层新增，不改作者原逻辑）
// 1) 角色回复后，把用户的消息标成「已读 / 已回复」，聊天页出现蓝色双勾；
// 2) 给追发、定时醒来、冷场重连提供「对方是否已读、是否已读不回」的语境；
// 3) 记录当前打开的聊天室，避免角色在你正看着聊天时插话。

import { loadChatMessages, updateChatMessageStatus } from "./chat-storage";

let activeRoomSessionId: string | null = null;

export function setActiveChatRoom(sessionId: string | null): void {
    activeRoomSessionId = sessionId;
}

export function isChatRoomActive(sessionId: string): boolean {
    if (activeRoomSessionId !== sessionId) return false;
    if (typeof document !== "undefined" && document.visibilityState !== "visible") return false;
    return true;
}

export function getActiveChatRoom(): string | null {
    return activeRoomSessionId;
}

/** 角色读过了但选择不回（静默）：用户消息标成已读。 */
export function markUserMessagesRead(sessionId: string, atIso?: string): void {
    const at = atIso || new Date().toISOString();
    let changed = false;
    for (const message of loadChatMessages(sessionId)) {
        if (message.role !== "user") continue;
        if (message.status === "read" || message.status === "replied") continue;
        updateChatMessageStatus(message.id, {
            status: "read",
            readAt: message.readAt || at,
        });
        changed = true;
    }
    notifyChanged(sessionId, changed);
}

/** 角色回复后：用户消息标成「已读并回复」，显示蓝色双勾。 */
export function markUserMessagesReplied(sessionId: string, atIso?: string): void {
    const at = atIso || new Date().toISOString();
    let changed = false;
    for (const message of loadChatMessages(sessionId)) {
        if (message.role !== "user") continue;
        if (message.status === "replied" && message.repliedAt) continue;
        updateChatMessageStatus(message.id, {
            status: "replied",
            readAt: message.readAt || at,
            repliedAt: at,
        });
        changed = true;
    }
    notifyChanged(sessionId, changed);
}

function notifyChanged(sessionId: string, changed: boolean): void {
    if (!changed || typeof window === "undefined") return;
    window.dispatchEvent(new CustomEvent("chat-messages-updated", { detail: { sessionId } }));
}

export type PendingReadState = {
    /** 最后一条用户消息之后是否有角色消息（角色是否在等回复） */
    hasPending: boolean;
    lastAssistantAt?: string;
    minutesSinceReply?: number;
    /** 用户是否已经看过角色最后那条消息 */
    read: boolean;
    /** 已读多久（分钟） */
    readMinutes?: number;
};

export function getPendingReadState(sessionId: string, nowMs = Date.now()): PendingReadState {
    const messages = loadChatMessages(sessionId);
    let lastUserIndex = -1;
    for (let i = messages.length - 1; i >= 0; i--) {
        if (messages[i].role === "user") { lastUserIndex = i; break; }
    }
    const afterUser = messages.slice(lastUserIndex + 1);
    const assistant = [...afterUser].reverse().find(message =>
        message.role === "assistant" && Boolean(message.content?.trim() || message.mediaType)
    );
    if (!assistant) return { hasPending: false, read: false };

    const createdMs = Date.parse(assistant.createdAt);
    const readAtMs = assistant.userReadAt ? Date.parse(assistant.userReadAt) : NaN;
    const read = assistant.readByUser === true || assistant.status === "read" || assistant.status === "replied";
    return {
        hasPending: true,
        lastAssistantAt: assistant.createdAt,
        minutesSinceReply: Number.isFinite(createdMs) ? Math.max(0, Math.round((nowMs - createdMs) / 60000)) : undefined,
        read,
        readMinutes: read && Number.isFinite(readAtMs) ? Math.max(0, Math.round((nowMs - readAtMs) / 60000)) : undefined,
    };
}

/** 给主动消息用的「对方已读/未读」语境。 */
export function buildReadReceiptHint(sessionId: string): string {
    const state = getPendingReadState(sessionId);
    if (!state.hasPending) return "";
    if (state.read) {
        const mins = state.readMinutes ?? state.minutesSinceReply ?? 0;
        return [
            "【对方的已读状态】对方已经看过你最后那条消息" + (mins > 0 ? `（约${mins}分钟前）` : "") + "，到现在还没回你。",
            "这说明对方看到了却没回。你可以按自己的性格有点在意、有点不安，或者嘴硬、试探、再问一句；但不要用「系统」「已读回执」这种说法，也不要像客服一样质问。",
        ].join("\n");
    }
    return [
        "【对方的已读状态】你最后那条消息对方还没打开看（可能不在手机旁、在忙，也可能暂时不想看）。",
        "不要默认对方是故意不理你，也不要一上来就质问「为什么不回」；按你的性格自然一点。",
    ].join("\n");
}