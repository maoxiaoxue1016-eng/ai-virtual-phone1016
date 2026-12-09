// lib/cloud-autonomy/client.ts
// 云端定时客户端：
// - 开关（默认跟随云备份是否配置，开箱即用）
// - 定时把自主快照上传到 Supabase Storage，并触发 /api/cloud-autonomy/tick 生成待发消息
// - 轮询拉取待发消息，投递成角色的真实聊天消息（App 关闭期间云端生成的消息，打开后立即补上）
import { kvGet, kvSet } from "../kv-db";
import { loadCloudBackupConfig, isCloudBackupConfigured } from "../cloud-backup/config";
import { uploadAutonomySnapshot, fetchPendingMessages, ackPendingMessages } from "./snapshot";
import {
  CLOUD_AUTONOMY_ENABLED_KEY,
  type CloudAutonomyPendingEntry,
} from "./types";
import { startGardenWakePoller } from "../garden-wake-client";

const POLL_INTERVAL_MS = 30 * 60_000;

/** 云端定时开关：未设置过时，默认跟随云备份配置（配置了云备份即开启）。 */
export function isCloudAutonomyEnabled(): boolean {
  try {
    const raw = kvGet(CLOUD_AUTONOMY_ENABLED_KEY);
    if (raw == null) return isCloudBackupConfigured(loadCloudBackupConfig());
    return raw === "1" || raw === "true";
  } catch {
    return false;
  }
}

export function setCloudAutonomyEnabled(enabled: boolean): void {
  kvSet(CLOUD_AUTONOMY_ENABLED_KEY, enabled ? "1" : "0");
}

function configHeaders(): Record<string, string> | null {
  const config = loadCloudBackupConfig();
  if (!isCloudBackupConfigured(config)) return null;
  return {
    "x-supabase-url": config.url.replace(/\/+$/, ""),
    "x-supabase-service-key": config.key,
  };
}

/** 触发云端定时：让服务端检查并生成待发消息（幂等，失败只警告）。 */
export async function runCloudAutonomyTick(): Promise<boolean> {
  if (!isCloudAutonomyEnabled()) return false;
  const headers = configHeaders();
  if (!headers) return false;
  try {
    const res = await fetch("/api/cloud-autonomy/tick", {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: "{}",
      cache: "no-store",
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      console.warn("[CloudAutonomy] tick failed:", res.status, text.slice(0, 200));
      return false;
    }
    return true;
  } catch (err) {
    console.warn("[CloudAutonomy] tick error:", err instanceof Error ? err.message : err);
    return false;
  }
}

/** 上传一次自主快照（失败静默，等下一次）。 */
export async function syncCloudAutonomySnapshot(): Promise<void> {
  if (!isCloudAutonomyEnabled()) return;
  try {
    await uploadAutonomySnapshot();
  } catch (err) {
    console.warn("[CloudAutonomy] snapshot upload failed:", err instanceof Error ? err.message : err);
  }
}

async function deliverOne(entry: CloudAutonomyPendingEntry): Promise<boolean> {
  try {
    const [{ loadChatSessions, pushChatMessage, createResponseBatchId }, { loadCharacters }] = await Promise.all([
      import("@/lib/chat-storage"),
      import("@/lib/character-storage"),
    ]);
    const session = loadChatSessions().find(item => !item.isGroup && item.contactId === entry.characterId);
    if (!session) return false;
    pushChatMessage({
      sessionId: session.id,
      role: "assistant",
      content: entry.body,
      responseBatchId: createResponseBatchId(),
      rawResponseText: entry.body,
      createdAt: entry.createdAt,
    });
    try {
      const [{ dispatchChatMessageNotice }, { sendBrowserNotification }, { notifyNativeMessage }] = await Promise.all([
        import("@/lib/chat-notification-events"),
        import("@/lib/browser-notification"),
        import("@/lib/push-notifications"),
      ]);
      const character = loadCharacters().find(item => item.id === entry.characterId);
      dispatchChatMessageNotice({
        sessionId: session.id,
        senderName: entry.characterName,
        body: entry.body.slice(0, 80),
        avatar: character?.avatar ?? null,
      });
      sendBrowserNotification(entry.characterName, {
        body: entry.body.slice(0, 50),
        icon: character?.avatar || undefined,
      });
      void notifyNativeMessage(entry.characterName, entry.body.slice(0, 60));
    } catch {
      /* 通知失败不影响消息投递 */
    }
    return true;
  } catch (err) {
    console.warn("[CloudAutonomy] deliver failed:", err instanceof Error ? err.message : err);
    return false;
  }
}

/** 拉取云端待发消息并投递成真实聊天消息；投递成功则确认清除。返回投递条数。 */
export async function deliverCloudPendingMessages(): Promise<number> {
  if (!isCloudAutonomyEnabled()) return 0;
  let entries: CloudAutonomyPendingEntry[] = [];
  try {
    entries = await fetchPendingMessages();
  } catch (err) {
    console.warn("[CloudAutonomy] fetch pending failed:", err instanceof Error ? err.message : err);
    return 0;
  }
  if (entries.length === 0) return 0;
  let delivered = 0;
  const remaining: CloudAutonomyPendingEntry[] = [];
  for (const entry of entries) {
    const ok = await deliverOne(entry);
    if (ok) delivered += 1;
    else remaining.push(entry);
  }
  try {
    await ackPendingMessages(remaining);
  } catch (err) {
    console.warn("[CloudAutonomy] ack pending failed:", err instanceof Error ? err.message : err);
  }
  return delivered;
}

/**
 * 启动云端定时（页面/APK 运行期间）：
 * 立刻上传快照 + 触发云端生成 + 投递待发消息；之后每 10 分钟重复一次；
 * 回到前台时立即投递一次。返回停止函数。
 */
export function startCloudAutonomy(): () => void {
  if (typeof window === "undefined") return () => {};
  let stopped = false;
  let timer: ReturnType<typeof setInterval> | null = null;

  const run = async () => {
    if (stopped || !isCloudAutonomyEnabled()) return;
    await syncCloudAutonomySnapshot();
    await runCloudAutonomyTick();
    await deliverCloudPendingMessages();
  };

  void run();
  timer = setInterval(() => { void run(); }, POLL_INTERVAL_MS);

  const onVisible = () => {
    if (document.visibilityState === "visible") {
      void deliverCloudPendingMessages();
      void runCloudAutonomyTick();
    }
  };
  document.addEventListener("visibilitychange", onVisible);

  const stopGardenWake = startGardenWakePoller();

  return () => {
    stopped = true;
    if (timer) clearInterval(timer);
    document.removeEventListener("visibilitychange", onVisible);
    stopGardenWake();
  };
}