// lib/notification-center/notification-engine.ts
// 通知生成辅助层：
//   - recordChatNotification / recordLifeNotification / recordShoppingNotification /
//     recordSocialNotification / recordSystemNotification / recordCallNotification
//   - 所有记录都写入按角色隔离的通知存储（notification-storage）
// 聊天消息监听由 desktop-shell 负责（复用 CHAT_MESSAGE_PUSHED_EVENT），
// 本模块保持轻量，不依赖 chat-storage，避免引入重型依赖链。

import { pushNotification, loadNotificationSettings } from "./notification-storage";
import type { NotificationAppId, NotificationType } from "./types";

/** 桌面弹窗事件：detail = NotificationEntry（非 message 类型才弹窗） */
export const NOTIFICATION_POPUP_EVENT = "notification-center-popup";

function dispatchPopup(entry: NonNullable<ReturnType<typeof pushNotification>>): void {
  if (typeof window === "undefined") return;
  try {
    if (!loadNotificationSettings().popupEnabled) return;
    window.dispatchEvent(new CustomEvent(NOTIFICATION_POPUP_EVENT, { detail: entry }));
  } catch {
    /* ignore */
  }
}

function emit(
  characterId: string | undefined,
  appId: NotificationAppId,
  type: NotificationType,
  title: string,
  content: string,
  extra?: { avatar?: string | null; sessionId?: string; messageId?: string },
): void {
  if (!title || !content) return;
  const entry = pushNotification({
    characterId,
    appId,
    type,
    title,
    content,
    avatar: extra?.avatar ?? null,
    sessionId: extra?.sessionId,
    messageId: extra?.messageId,
  });
  if (entry && type !== "message") dispatchPopup(entry);
}

/** 聊天消息通知（assistant 消息 → 手机微信图标红点 + 通知中心） */
export function recordChatNotification(input: {
  characterId?: string;
  sessionId?: string;
  title: string;
  content: string;
  avatar?: string | null;
  messageId?: string;
}): void {
  emit(input.characterId, "chat", "message", input.title, input.content, {
    avatar: input.avatar,
    sessionId: input.sessionId,
    messageId: input.messageId,
  });
}

/** 生活通知（日记/作息/日程等） */
export function recordLifeNotification(input: {
  characterId?: string;
  title: string;
  content: string;
  appId?: NotificationAppId;
  avatar?: string | null;
}): void {
  emit(input.characterId, input.appId ?? "diary", "life", input.title, input.content, { avatar: input.avatar });
}

/** 购物通知（订单完成/发货/到货等） */
export function recordShoppingNotification(input: {
  characterId?: string;
  title: string;
  content: string;
  avatar?: string | null;
}): void {
  emit(input.characterId, "shopping", "shopping", input.title, input.content, { avatar: input.avatar });
}

/** 社交/朋友圈通知 */
export function recordSocialNotification(input: {
  characterId?: string;
  title: string;
  content: string;
  avatar?: string | null;
}): void {
  emit(input.characterId, "moments", "social", input.title, input.content, { avatar: input.avatar });
}

/** 来电通知 */
export function recordCallNotification(input: {
  characterId?: string;
  sessionId?: string;
  title: string;
  content: string;
  avatar?: string | null;
}): void {
  emit(input.characterId, "chat", "call", input.title, input.content, {
    avatar: input.avatar,
    sessionId: input.sessionId,
  });
}

/** 系统通知 */
export function recordSystemNotification(input: {
  characterId?: string;
  title: string;
  content: string;
  avatar?: string | null;
}): void {
  emit(input.characterId, "settings", "system", input.title, input.content, { avatar: input.avatar });
}
