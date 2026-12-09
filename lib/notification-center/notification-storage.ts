// lib/notification-center/notification-storage.ts
// 虚拟手机通知与消息中心 —— 存储（按角色隔离）
// key: ai_phone_notifications_v1_{characterId}；无 characterId = 用户模式（user）

import {
  kvGet,
  kvSet,
  kvKeysWithPrefix,
  registerKvMigration,
  registerDynamicPrefix,
} from "../kv-db";
import {
  NOTIFICATION_SETTINGS_KEY,
  createDefaultNotificationSettings,
  type NotificationEntry,
  type NotificationAppId,
  type NotificationSettings,
} from "./types";

export const NOTIFICATIONS_PREFIX = "ai_phone_notifications_v1_";
export const NOTIFICATIONS_CHANGED_EVENT = "notification-center-changed";

registerDynamicPrefix(NOTIFICATIONS_PREFIX);
registerKvMigration(NOTIFICATION_SETTINGS_KEY);

const MAX_NOTIFICATIONS_PER_OWNER = 200;

export function notificationOwnerKey(characterId?: string): string {
  const id = (characterId || "user").replace(/[^a-zA-Z0-9_-]+/g, "_").slice(0, 80) || "user";
  return NOTIFICATIONS_PREFIX + id;
}

function dispatchChanged(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(NOTIFICATIONS_CHANGED_EVENT));
}

function normalizeEntry(raw: unknown): NotificationEntry | null {
  if (!raw || typeof raw !== "object") return null;
  const entry = raw as Partial<NotificationEntry>;
  if (!entry.id || !entry.title) return null;
  return {
    id: String(entry.id),
    characterId: entry.characterId ? String(entry.characterId) : undefined,
    appId: (entry.appId || "system") as NotificationAppId,
    type: (entry.type || "system") as NotificationEntry["type"],
    title: String(entry.title),
    content: String(entry.content ?? ""),
    avatar: entry.avatar ?? null,
    sessionId: entry.sessionId ? String(entry.sessionId) : undefined,
    messageId: entry.messageId ? String(entry.messageId) : undefined,
    read: entry.read === true,
    createdAt: entry.createdAt ? String(entry.createdAt) : new Date().toISOString(),
  };
}

/** 读取某身份的通知（新→旧） */
export function loadNotifications(characterId?: string, limit = 50): NotificationEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = kvGet(notificationOwnerKey(characterId));
    if (!raw) return [];
    const list = JSON.parse(raw) as unknown[];
    return Array.isArray(list)
      ? list.map(normalizeEntry).filter((e): e is NotificationEntry => e !== null).slice(0, limit)
      : [];
  } catch {
    return [];
  }
}

/** 新增一条通知；按设置过滤 + 去重（同会话同内容 30 秒内合并为未读计数） */
export function pushNotification(input: Omit<NotificationEntry, "id" | "read" | "createdAt">): NotificationEntry | null {
  if (typeof window === "undefined") return null;
  const settings = loadNotificationSettings();
  const type = input.type || "system";
  const typeEnabled =
    (type === "message" && settings.chatEnabled) ||
    (type === "life" && settings.lifeEnabled) ||
    (type === "shopping" && settings.shoppingEnabled) ||
    ((type === "social" || type === "friend_request" || type === "call") && settings.socialEnabled) ||
    (type === "system" && settings.systemEnabled);
  if (!typeEnabled) return null;

  const ownerKey = notificationOwnerKey(input.characterId);
  const entry: NotificationEntry = {
    ...input,
    id: `ntf_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    read: false,
    createdAt: new Date().toISOString(),
  };

  try {
    const current = loadNotifications(input.characterId, MAX_NOTIFICATIONS_PER_OWNER);
    // 合并：同一会话 + 同一内容前缀（取前 24 字）+ 30 秒内 → 更新原条目
    const now = Date.now();
    const mergedIdx = current.findIndex((item) =>
      item.sessionId && item.sessionId === entry.sessionId
      && item.type === entry.type
      && item.title === entry.title
      && item.content.slice(0, 24) === entry.content.slice(0, 24)
      && now - new Date(item.createdAt).getTime() < 30_000
    );
    if (mergedIdx !== -1) {
      current[mergedIdx] = { ...current[mergedIdx], content: entry.content, createdAt: entry.createdAt, read: false };
    } else {
      current.unshift(entry);
    }
    kvSet(ownerKey, JSON.stringify(current.slice(0, MAX_NOTIFICATIONS_PER_OWNER)));
    dispatchChanged();
    return entry;
  } catch {
    return null;
  }
}

/** 消息撤回后同步更新对应聊天通知（标题/内容改为「XX撤回了一条消息」） */
export function syncChatNotificationForRecall(
  characterId: string | undefined,
  sessionId: string,
  messageId: string,
  senderName: string,
): void {
  if (typeof window === "undefined" || !sessionId || !messageId) return;
  const ownerKey = notificationOwnerKey(characterId);
  const current = loadNotifications(characterId, MAX_NOTIFICATIONS_PER_OWNER);
  let changed = false;
  const updated = current.map((item) => {
    if (item.sessionId === sessionId && item.messageId === messageId && item.type === "message") {
      changed = true;
      return {
        ...item,
        title: senderName || item.title,
        content: (senderName || item.title) + "撤回了一条消息",
        read: false,
      };
    }
    return item;
  });
  if (changed) {
    kvSet(ownerKey, JSON.stringify(updated.slice(0, MAX_NOTIFICATIONS_PER_OWNER)));
    dispatchChanged();
  }
}

/** 标记单条已读 */
export function markNotificationRead(id: string, characterId?: string): void {
  if (typeof window === "undefined" || !id) return;
  try {
    const current = loadNotifications(characterId, MAX_NOTIFICATIONS_PER_OWNER);
    const target = current.find((item) => item.id === id);
    if (target && !target.read) {
      target.read = true;
      kvSet(notificationOwnerKey(characterId), JSON.stringify(current));
      dispatchChanged();
    }
  } catch {
    /* ignore */
  }
}

/** 按 appId（可选 sessionId）标记已读；characterId 省略时对该身份的 chat 全清 */
export function markNotificationsRead(characterId?: string, appId?: NotificationAppId, sessionId?: string): number {
  if (typeof window === "undefined") return 0;
  try {
    const current = loadNotifications(characterId, MAX_NOTIFICATIONS_PER_OWNER);
    let changed = 0;
    for (const item of current) {
      if (item.read) continue;
      if (appId && item.appId !== appId) continue;
      if (sessionId && item.sessionId !== sessionId) continue;
      item.read = true;
      changed += 1;
    }
    if (changed > 0) {
      kvSet(notificationOwnerKey(characterId), JSON.stringify(current));
      dispatchChanged();
    }
    return changed;
  } catch {
    return 0;
  }
}

/** 清除通知（可按 appId 过滤） */
export function clearNotifications(characterId?: string, appId?: NotificationAppId): number {
  if (typeof window === "undefined") return 0;
  try {
    const current = loadNotifications(characterId, MAX_NOTIFICATIONS_PER_OWNER);
    const next = appId ? current.filter((item) => item.appId !== appId) : [];
    kvSet(notificationOwnerKey(characterId), JSON.stringify(next));
    dispatchChanged();
    return current.length - next.length;
  } catch {
    return 0;
  }
}

/** 全部身份 key（用户 + 各角色） */
export function loadNotificationOwnerKeys(): string[] {
  if (typeof window === "undefined") return [];
  try {
    return kvKeysWithPrefix(NOTIFICATIONS_PREFIX);
  } catch {
    return [];
  }
}

/** 单个身份的未读统计（appId → 数量） */
export function getUnreadByAppForOwner(characterId?: string): Record<string, number> {
  const result: Record<string, number> = {};
  for (const item of loadNotifications(characterId, MAX_NOTIFICATIONS_PER_OWNER)) {
    if (item.read) continue;
    result[item.appId] = (result[item.appId] ?? 0) + 1;
  }
  return result;
}

/**
 * 桌面红点聚合：所有身份（用户 + 全部角色）未读按 appId 汇总。
 * 桌面是“用户的手机”，角色发来的消息/事件都应当显示红点。
 */
export function getUnreadCountByApp(): Record<string, number> {
  const result: Record<string, number> = {};
  const keys = loadNotificationOwnerKeys();
  for (const key of keys) {
    try {
      const raw = kvGet(key);
      if (!raw) continue;
      const list = JSON.parse(raw) as unknown[];
      if (!Array.isArray(list)) continue;
      for (const rawItem of list) {
        const item = normalizeEntry(rawItem);
        if (!item || item.read) continue;
        result[item.appId] = (result[item.appId] ?? 0) + 1;
      }
    } catch {
      /* ignore */
    }
  }
  return result;
}

/** 全部身份（用户 + 所有角色）按 appId 标记已读（桌面打开应用时调用） */
export function markAllOwnersRead(appId?: NotificationAppId, sessionId?: string): number {
  if (typeof window === "undefined") return 0;
  let total = 0;
  for (const key of loadNotificationOwnerKeys()) {
    const ownerId = key.startsWith(NOTIFICATIONS_PREFIX)
      ? key.slice(NOTIFICATIONS_PREFIX.length)
      : "user";
    total += markNotificationsRead(ownerId === "user" ? undefined : ownerId, appId, sessionId);
  }
  return total;
}
export function getTotalUnread(characterId?: string): number {
  let total = 0;
  const byApp = getUnreadByAppForOwner(characterId);
  for (const key of Object.keys(byApp)) total += byApp[key];
  return total;
}

// ── 通知设置 ─────────────────────────────────────────────

export function loadNotificationSettings(): NotificationSettings {
  if (typeof window === "undefined") return createDefaultNotificationSettings();
  try {
    const raw = kvGet(NOTIFICATION_SETTINGS_KEY);
    return raw ? { ...createDefaultNotificationSettings(), ...JSON.parse(raw) } : createDefaultNotificationSettings();
  } catch {
    return createDefaultNotificationSettings();
  }
}

export function saveNotificationSettings(settings: NotificationSettings): void {
  if (typeof window === "undefined") return;
  kvSet(NOTIFICATION_SETTINGS_KEY, JSON.stringify(settings));
  dispatchChanged();
}
