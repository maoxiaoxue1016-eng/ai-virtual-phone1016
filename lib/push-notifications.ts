// lib/push-notifications.ts
// 弹消息统一出口：
// - 网页：继续用浏览器通知（后台标签页时弹出）
// - APK（Capacitor）：系统本地通知，并预排「角色主动消息」的系统通知（App 关闭也会弹出）
import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { loadCharacters } from "./character-storage";
import { loadAutonomousConfig, loadAutonomousRunState } from "./autonomous-engine/autonomous-storage";
import { COOLDOWN_HOURS, IDLE_MESSAGE_THRESHOLDS } from "./autonomous-engine/autonomous-engine";
import { loadLastInteraction } from "./emotion-engine/emotion-engine";
import { startKeepAlive } from "./keep-alive";
import type { LocalNotificationSchema } from "@capacitor/local-notifications";

const SCHEDULED_IDS_KEY = "ai_phone_scheduled_notif_ids_v1";
registerKvMigration(SCHEDULED_IDS_KEY);

const MESSAGE_COOLDOWN_MS = COOLDOWN_HOURS.message * 3_600_000;
const MIN_DELAY_MS = 15 * 60_000;
const MAX_HORIZON_MS = 36 * 3_600_000;
const NOTIF_ID_BASE = 71000;
const TIMED_WAKE_NOTIF_ID_BASE = 81000;
const TIMED_WAKE_NOTIFS_KEY = "ai_phone_timed_wake_notifs_v1";
registerKvMigration(TIMED_WAKE_NOTIFS_KEY);
const FOLLOW_UP_NOTIF_ID_BASE = 82000;
const FOLLOW_UP_NOTIFS_KEY = "ai_phone_followup_notifs_v1";
registerKvMigration(FOLLOW_UP_NOTIFS_KEY);


/** 是否运行在 Capacitor 原生壳（APK）里。 */
export function isNativeApp(): boolean {
  if (typeof window === "undefined") return false;
  const cap = (globalThis as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  return Boolean(cap && typeof cap.isNativePlatform === "function" && cap.isNativePlatform());
}

function getScheduledIds(): number[] {
  try {
    const raw = kvGet(SCHEDULED_IDS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((value): value is number => Number.isFinite(Number(value))).map(Number);
  } catch {
    return [];
  }
}

function saveScheduledIds(ids: number[]): void {
  kvSet(SCHEDULED_IDS_KEY, JSON.stringify(ids));
}

/** 请求系统通知权限（仅 APK）。返回是否已授予。 */
export async function ensurePushPermission(): Promise<boolean> {
  if (!isNativeApp()) return false;
  try {
    const { LocalNotifications } = await import("@capacitor/local-notifications");
    const permission = await LocalNotifications.requestPermissions();
    return permission.display === "granted";
  } catch {
    return false;
  }
}

/**
 * 计算某个角色下一次「主动消息」大概何时触发（未开启自主消息则返回 null）。
 * 规则与自主引擎一致：距离上次主动消息 >= 冷却 4 小时，且距离上次互动 >= 空闲阈值（低 12h / 中 6h / 高 2h）。
 */
export function computeNextProactiveMessageAt(characterId: string, now: Date = new Date()): Date | null {
  const config = loadAutonomousConfig(characterId);
  if (!config || !config.enabled || config.behaviors.message !== true) return null;
  const state = loadAutonomousRunState(characterId);
  const lastProactiveRaw = state.lastRunAtByBehavior.message;
  const lastProactive = lastProactiveRaw ? Date.parse(lastProactiveRaw) : 0;
  const cooldownAt = Number.isFinite(lastProactive) && lastProactive > 0 ? lastProactive + MESSAGE_COOLDOWN_MS : 0;
  const lastInteraction = loadLastInteraction(characterId);
  const interactionAt = lastInteraction ? Date.parse(lastInteraction) : 0;
  const thresholdMs = IDLE_MESSAGE_THRESHOLDS[config.level] * 3_600_000;
  const idleAt = Number.isFinite(interactionAt) && interactionAt > 0 ? interactionAt + thresholdMs : 0;
  const earliest = Math.max(cooldownAt, idleAt, now.getTime() + MIN_DELAY_MS);
  if (earliest > now.getTime() + MAX_HORIZON_MS) return null;
  return new Date(earliest);
}

/**
 * 重排所有角色「主动消息」的系统通知（APK 专用）。
 * 这些通知由系统在 App 关闭时也会弹出；点开 App 后会由离线补发生成真实消息。
 */
export async function scheduleNextAutonomousNotifications(): Promise<void> {
  if (!isNativeApp()) return;
  try {
    const { LocalNotifications } = await import("@capacitor/local-notifications");
    const previous = getScheduledIds();
    if (previous.length > 0) {
      await LocalNotifications.cancel({ notifications: previous.map(id => ({ id })) });
    }
    const characters = loadCharacters();
    const now = new Date();
    const jobs: LocalNotificationSchema[] = [];
    const ids: number[] = [];
    for (const character of characters) {
      const at = computeNextProactiveMessageAt(character.id, now);
      if (!at) continue;
      let hash = 0;
      for (const ch of character.id) hash = (hash * 31 + ch.charCodeAt(0)) % 900;
      const id = NOTIF_ID_BASE + hash;
      if (ids.includes(id)) continue;
      jobs.push({
        id,
        title: character.name ? character.name + "想你了" : "角色想你了",
        body: "好一阵子没见了，快来看看我在做什么～",
        iconColor: "#7C6CF5",
        schedule: { at, allowWhileIdle: true },
        extra: { characterId: character.id, kind: "autonomous" },
      });
      ids.push(id);
    }
    if (jobs.length > 0) {
      await LocalNotifications.schedule({ notifications: jobs });
      saveScheduledIds(ids);
    } else {
      saveScheduledIds([]);
    }
  } catch (error) {
    console.warn("[PushNotifications] schedule failed:", error);
  }
}

/** APK 收到新消息时弹系统通知（页面不可见时）。网页仍走浏览器通知。 */
export async function notifyNativeMessage(title: string, body: string): Promise<void> {
  if (!isNativeApp()) return;
  if (typeof document !== "undefined" && !document.hidden) return;
  try {
    const { LocalNotifications } = await import("@capacitor/local-notifications");
    await LocalNotifications.schedule({
      notifications: [{
        id: Math.floor(Math.random() * 900_000) + 100_000,
        title,
        body: body.slice(0, 120),
        iconColor: "#7C6CF5",
        schedule: { at: new Date() },
      }],
    });
  } catch {
    /* 通知失败不影响消息 */
  }
}

let pushInitialized = false;
/** 启动时初始化：请求权限 + 重排通知。 */
export async function initPushNotifications(): Promise<void> {
  if (pushInitialized) return;
  pushInitialized = true;
  if (!isNativeApp()) return;
  await ensurePushPermission();
  await scheduleNextAutonomousNotifications();
  void resyncFollowUpNotifications();
  void resyncTimedWakeNotifications();
  void startKeepAlive();
  // 运行期间每 5 分钟重排一次所有“主动类”系统通知，保证新设置的稍后/追问都能预排上。
  const resyncTimer = setInterval(() => {
    void scheduleNextAutonomousNotifications();
    void resyncFollowUpNotifications();
    void resyncTimedWakeNotifications();
  }, 5 * 60 * 1000);
  if (typeof window !== "undefined") {
    const unload = () => { try { clearInterval(resyncTimer); } catch { /* ignore */ } };
    window.addEventListener("pagehide", unload);
  }
}

/** 清空所有已排期的本地通知（APK 专用）。 */
export async function cancelScheduledNotifications(): Promise<void> {
  if (!isNativeApp()) return;
  try {
    const { LocalNotifications } = await import("@capacitor/local-notifications");
    const previous = getScheduledIds();
    if (previous.length > 0) {
      await LocalNotifications.cancel({ notifications: previous.map(id => ({ id })) });
      saveScheduledIds([]);
    }
  } catch {
    /* ignore */
  }
}

// ─── 稍后主动联系（Timed Wake）的系统本地通知 ───
// 「稍后主动联系」在 APK 里除了本地轮询，还会排一条系统通知：即使 App 完全关闭，
// 到点系统也会响；点开 App 后由 FollowUp 轮询补发真实消息。
type TimedWakeNotifTarget = {
  id: string;
  sessionId: string;
  characterId: string;
  fireAt: number;
  intent: string;
};

function timedWakeNotifId(scheduleId: string): number {
  let hash = 0;
  for (let i = 0; i < scheduleId.length; i++) {
    hash = (hash * 31 + scheduleId.charCodeAt(i)) % 9000;
  }
  return TIMED_WAKE_NOTIF_ID_BASE + hash;
}

function loadTimedWakeNotifMap(): Record<string, number> {
  try {
    const raw = kvGet(TIMED_WAKE_NOTIFS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveTimedWakeNotifMap(map: Record<string, number>): void {
  kvSet(TIMED_WAKE_NOTIFS_KEY, JSON.stringify(map));
}

/** 为某个会话排一条「稍后主动联系」系统通知（先取消该会话旧的通知）。 */
export async function scheduleTimedWakeNotification(target: TimedWakeNotifTarget): Promise<void> {
  if (!isNativeApp()) return;
  await cancelTimedWakeNotifications(target.sessionId);
  try {
    const { LocalNotifications } = await import("@capacitor/local-notifications");
    const character = loadCharacters().find(c => c.id === target.characterId);
    const title = character?.name ? character.name + "想找你" : "角色想找你";
    const body = "到点啦，来看看我：" + String(target.intent || "想跟你聊两句").slice(0, 80);
    const notifId = timedWakeNotifId(target.id);
    await LocalNotifications.schedule({
      notifications: [{
        id: notifId,
        title,
        body,
        iconColor: "#7C6CF5",
        schedule: { at: new Date(target.fireAt), allowWhileIdle: true },
        extra: { kind: "timed_wake", scheduleId: target.id, sessionId: target.sessionId },
      }],
    });
    const map = loadTimedWakeNotifMap();
    map[target.sessionId] = notifId;
    saveTimedWakeNotifMap(map);
  } catch (error) {
    console.warn("[PushNotifications] schedule timed wake failed:", error);
  }
}

/** 取消某个会话已排的「稍后主动联系」系统通知。 */
export async function cancelTimedWakeNotifications(sessionId: string): Promise<void> {
  if (!isNativeApp()) return;
  const map = loadTimedWakeNotifMap();
  const notifId = map[sessionId];
  if (typeof notifId !== "number") return;
  try {
    const { LocalNotifications } = await import("@capacitor/local-notifications");
    await LocalNotifications.cancel({ notifications: [{ id: notifId }] });
  } catch {
    /* ignore */
  }
  delete map[sessionId];
  saveTimedWakeNotifMap(map);
}

/**
 * 重排所有「稍后主动联系」的系统通知：
 * 先取消已排的旧通知，再按当前待发计划重新注册（含 App 重启后补排，防止提醒丢失）。
 */
export async function resyncTimedWakeNotifications(): Promise<void> {
  if (!isNativeApp()) return;
  try {
    const { LocalNotifications } = await import("@capacitor/local-notifications");
    const { loadTimedWakeSchedules } = await import("./timed-wake-storage");
    const previous = Object.values(loadTimedWakeNotifMap()).filter(
      (value): value is number => typeof value === "number",
    );
    if (previous.length > 0) {
      await LocalNotifications.cancel({ notifications: previous.map(id => ({ id })) });
    }
    const now = Date.now();
    const newMap: Record<string, number> = {};
    for (const sched of loadTimedWakeSchedules()) {
      if (!Number.isFinite(sched.fireAt) || sched.fireAt <= now) continue;
      const id = timedWakeNotifId(sched.id);
      const character = loadCharacters().find(c => c.id === sched.characterId);
      const title = character?.name ? character.name + "想找你" : "角色想找你";
      await LocalNotifications.schedule({
        notifications: [{
          id,
          title,
          body: "到点啦，来看看我：" + String(sched.intent || "想跟你聊两句").slice(0, 80),
          iconColor: "#7C6CF5",
          schedule: { at: new Date(sched.fireAt), allowWhileIdle: true },
          extra: { kind: "timed_wake", scheduleId: sched.id, sessionId: sched.sessionId },
        }],
      });
      newMap[sched.sessionId] = id;
    }
    saveTimedWakeNotifMap(newMap);
  } catch (error) {
    console.warn("[PushNotifications] resync timed wake failed:", error);
  }
}

// ─── 角色焦虑追问（Follow-Up）的系统本地通知 ───
// 角色因焦虑设置的“过一会儿再找你说句话”，同样预排成系统通知：App 关闭到点也会响，
// 点开 App 后由 FollowUp 轮询补发真实消息。
function followUpNotifId(sessionId: string): number {
  let hash = 0;
  for (let i = 0; i < sessionId.length; i++) {
    hash = (hash * 31 + sessionId.charCodeAt(i)) % 9000;
  }
  return FOLLOW_UP_NOTIF_ID_BASE + hash;
}

function loadFollowUpNotifIds(): number[] {
  try {
    const raw = kvGet(FOLLOW_UP_NOTIFS_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveFollowUpNotifIds(ids: number[]): void {
  kvSet(FOLLOW_UP_NOTIFS_KEY, JSON.stringify(ids));
}

/** 重排所有“焦虑追问”的系统通知：先取消旧的，再按当前待发计划重新排。 */
export async function resyncFollowUpNotifications(): Promise<void> {
  if (!isNativeApp()) return;
  try {
    const { LocalNotifications } = await import("@capacitor/local-notifications");
    const previous = loadFollowUpNotifIds();
    if (previous.length > 0) {
      await LocalNotifications.cancel({ notifications: previous.map(id => ({ id })) });
    }
    const now = Date.now();
    const horizon = now + 36 * 3_600_000;
    const { loadAllFollowUpSchedules, loadChatSessions } = await import("./chat-storage");
    const sessions = loadChatSessions();
    const jobs: LocalNotificationSchema[] = [];
    const ids: number[] = [];
    for (const sched of loadAllFollowUpSchedules()) {
      if (!Number.isFinite(sched.fireAt) || sched.fireAt <= now || sched.fireAt > horizon) continue;
      const session = sessions.find(item => item.id === sched.sessionId);
      const character = session && !session.isGroup ? loadCharacters().find(c => c.id === session.contactId) : null;
      const title = character?.name ? character.name + "想找你" : "角色想找你";
      const id = followUpNotifId(sched.sessionId);
      if (ids.includes(id)) continue;
      jobs.push({
        id,
        title,
        body: "好一阵没见，想跟你说句话～",
        iconColor: "#7C6CF5",
        schedule: { at: new Date(sched.fireAt), allowWhileIdle: true },
        extra: { kind: "followup", sessionId: sched.sessionId },
      });
      ids.push(id);
    }
    if (jobs.length > 0) {
      await LocalNotifications.schedule({ notifications: jobs });
    }
    saveFollowUpNotifIds(ids);
  } catch (error) {
    console.warn("[PushNotifications] resync follow-up failed:", error);
  }
}

export type PushPermissionState = "granted" | "denied" | "prompt" | "unsupported";

/** 查询当前通知权限状态：APK 走系统通知权限，网页走浏览器 Notification API。 */
export async function getPushPermissionState(): Promise<PushPermissionState> {
  if (isNativeApp()) {
    try {
      const { LocalNotifications } = await import("@capacitor/local-notifications");
      const permission = await LocalNotifications.checkPermissions();
      if (permission.display === "granted") return "granted";
      if (permission.display === "denied") return "denied";
      return "prompt";
    } catch {
      return "unsupported";
    }
  }
  if (typeof Notification !== "undefined" && "permission" in Notification) {
    if (Notification.permission === "granted") return "granted";
    if (Notification.permission === "denied") return "denied";
    return "prompt";
  }
  return "unsupported";
}

/** 主动请求通知权限（APK 弹系统授权框，网页弹浏览器授权框）。授权成功后顺手预排一次通知。 */
export async function requestPushPermission(): Promise<PushPermissionState> {
  if (isNativeApp()) {
    try {
      const { LocalNotifications } = await import("@capacitor/local-notifications");
      const permission = await LocalNotifications.requestPermissions();
      const state: PushPermissionState =
        permission.display === "granted" ? "granted" : permission.display === "denied" ? "denied" : "prompt";
      if (state === "granted") void scheduleNextAutonomousNotifications();
      return state;
    } catch {
      return "unsupported";
    }
  }
  if (typeof Notification !== "undefined" && "requestPermission" in Notification) {
    try {
      const result = await Notification.requestPermission();
      return result === "granted" ? "granted" : result === "denied" ? "denied" : "prompt";
    } catch {
      return "unsupported";
    }
  }
  return "unsupported";
}