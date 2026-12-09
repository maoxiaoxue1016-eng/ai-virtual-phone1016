// lib/garden-wake-client.ts
// 云端唤醒快通道（花园唤醒 / 开发工单完成共用）：
// 桥把唤醒消息写入云端 garden-wake/pending.json，
// App 运行期间每 20 秒检查一次；发现后把唤醒作为入站提示喂给角色，
// 让角色真的去行动，而不是只显示一条消息。
import { loadCloudBackupConfig, isCloudBackupConfigured } from "./cloud-backup/config";
import { getObject, putObject } from "./cloud-backup/storage-client";

export type GardenWakeEntry = {
  id: string;
  characterId: string;
  characterName: string;
  body: string;
  createdAt: string;
  /** 来源：garden=花园唤醒（默认）；dev=开发工单完成通知 */
  kind?: "garden" | "dev";
};

export type GardenWakePending = {
  version: 1;
  entries: GardenWakeEntry[];
};

const GARDEN_WAKE_PATH = "garden-wake/pending.json";
const POLL_INTERVAL_MS = 20 * 1000;
const NOTE_TTL_MS = 2 * 60 * 1000;
// 投递失败超过 24h 的唤醒条目直接放弃，避免云端 pending.json 永久挂起
const ENTRY_TTL_MS = 24 * 60 * 60 * 1000;

let stopTimer: (() => void) | null = null;
const processing = new Set<string>();
const pushedNotes = new Map<string, number>();

function isConfigured(): boolean {
  const config = loadCloudBackupConfig();
  return isCloudBackupConfigured(config);
}

async function fetchPending(): Promise<GardenWakeEntry[]> {
  const config = loadCloudBackupConfig();
  if (!isCloudBackupConfigured(config)) return [];
  const blob = await getObject(config, GARDEN_WAKE_PATH);
  if (!blob) return [];
  try {
    const parsed = JSON.parse(await blob.text()) as GardenWakePending;
    if (parsed && Array.isArray(parsed.entries)) return parsed.entries;
  } catch {
    /* 损坏视为空 */
  }
  return [];
}

async function ackPending(remaining: GardenWakeEntry[]): Promise<void> {
  const config = loadCloudBackupConfig();
  if (!isCloudBackupConfigured(config)) return;
  await putObject(config, GARDEN_WAKE_PATH, JSON.stringify({ version: 1, entries: remaining }), "application/json");
}

function shouldPushNote(entryId: string): boolean {
  const last = pushedNotes.get(entryId);
  if (last && Date.now() - last < NOTE_TTL_MS) return false;
  pushedNotes.set(entryId, Date.now());
  return true;
}

async function deliverOne(entry: GardenWakeEntry): Promise<boolean> {
  try {
    const [{ loadChatSessions, pushChatMessage }, { requestBackgroundChatReply }] = await Promise.all([
      import("@/lib/chat-storage"),
      import("@/lib/follow-up-service"),
    ]);
    const session = loadChatSessions().find(item => !item.isGroup && item.contactId === entry.characterId);
    if (!session) return true; // 角色不在本地，直接清除，避免无限重试

    const isDevWake = entry.kind === "dev";
    if (isDevWake) {
      // 开发工单完成由 dev-ticket-notifier 统一负责（带完整结果的私聊唤醒 + 去重 + 重试）。
      // 这里只补一条系统通知，不把长结果塞进聊天记录，也不触发第二次回复，
      // 避免双唤醒乱说话、以及长文本挤占上下文导致角色忘记之前的事。
      try {
        const [{ dispatchChatMessageNotice }, { notifyNativeMessage }] = await Promise.all([
          import("@/lib/chat-notification-events"),
          import("@/lib/push-notifications"),
        ]);
        dispatchChatMessageNotice({
          sessionId: session.id,
          senderName: "开发工单",
          body: "开发工单已出结果",
          avatar: null,
        });
        void notifyNativeMessage("开发工单", "开发工单已出结果");
      } catch {
        /* 通知失败不影响投递 */
      }
      return true;
    }
    const wakeLabel = "🌷 花园唤醒";
    if (shouldPushNote(entry.id)) {
      pushChatMessage({
        sessionId: session.id,
        role: "system",
        content: wakeLabel + "：" + entry.body,
        status: "sent",
        createdAt: new Date().toISOString(),
      });
    }

    const result = await requestBackgroundChatReply(session.id);
    if (!result.ok) {
      // 正在生成中或生成失败：保留到下轮重试，避免唤醒一次性丢失
      return false;
    }

    try {
      const [{ dispatchChatMessageNotice }, { notifyNativeMessage }] = await Promise.all([
        import("@/lib/chat-notification-events"),
        import("@/lib/push-notifications"),
      ]);
      dispatchChatMessageNotice({
        sessionId: session.id,
        senderName: "🌷 花园",
        body: entry.body.slice(0, 80),
        avatar: null,
      });
      void notifyNativeMessage("🌷 花园", entry.body.slice(0, 60));
    } catch {
      /* 通知失败不影响投递 */
    }
    return true;
  } catch (err) {
    console.warn("[GardenWake] deliver failed:", err instanceof Error ? err.message : err);
    return false;
  }
}

/** 拉取并投递花园唤醒消息；返回投递条数。 */
export async function deliverGardenWakePending(): Promise<number> {
  if (!isConfigured()) return 0;
  let entries: GardenWakeEntry[] = [];
  try {
    entries = await fetchPending();
  } catch (err) {
    console.warn("[GardenWake] fetch failed:", err instanceof Error ? err.message : err);
    return 0;
  }
  if (entries.length === 0) return 0;
  let delivered = 0;
  const remaining: GardenWakeEntry[] = [];
  for (const entry of entries) {
    if (processing.has(entry.id)) {
      remaining.push(entry);
      continue;
    }
    // 投递超过 24h 仍未成功：放弃，避免云端条目永久挂起
    const ageMs = Date.now() - new Date(entry.createdAt || 0).getTime();
    if (Number.isFinite(ageMs) && ageMs > ENTRY_TTL_MS) continue;
    processing.add(entry.id);
    try {
      const ok = await deliverOne(entry);
      if (ok) delivered += 1;
      else remaining.push(entry);
    } finally {
      processing.delete(entry.id);
    }
  }
  try {
    await ackPending(remaining);
  } catch (err) {
    console.warn("[GardenWake] ack failed:", err instanceof Error ? err.message : err);
  }
  return delivered;
}

/** 启动花园唤醒快通道：App 运行期间每 20 秒检查一次。返回停止函数。 */
export function startGardenWakePoller(): () => void {
  if (typeof window === "undefined") return () => {};
  if (stopTimer) return () => {};
  let stopped = false;
  let timer: ReturnType<typeof setInterval> | null = null;
  const run = async () => {
    if (stopped) return;
    try {
      await deliverGardenWakePending();
    } catch {
      /* 静默 */
    }
  };
  void run();
  timer = setInterval(() => {
    void run();
  }, POLL_INTERVAL_MS);
  stopTimer = () => {
    stopped = true;
    if (timer) clearInterval(timer);
    stopTimer = null;
  };
  return stopTimer;
}