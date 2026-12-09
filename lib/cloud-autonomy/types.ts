// lib/cloud-autonomy/types.ts
// 云端定时主动消息：快照 + 待发消息的数据结构（网页/APK 与 Vercel 定时任务共用）。
// 数据放在用户自己的 Supabase Storage（ai-phone-backup 桶）autonomous/ 目录下。

export const CLOUD_AUTONOMY_SNAPSHOT_PATH = "autonomous/snapshot.json";
export const CLOUD_AUTONOMY_PENDING_PATH = "autonomous/pending.json";

/** 云端定时总开关（浏览器 kv）。 */
export const CLOUD_AUTONOMY_ENABLED_KEY = "ai_phone_cloud_autonomy_enabled_v1";
/** 已投递的云端消息 id（去重，防止 ack 失败重复弹）。 */
export const CLOUD_AUTONOMY_DELIVERED_KEY = "ai_phone_cloud_autonomy_delivered_v1";

export type CloudAutonomyCharacterApi = {
  provider: string;
  baseUrl?: string;
  apiKey: string;
  model: string;
};

export type CloudAutonomyCharacter = {
  id: string;
  name: string;
  avatar?: string | null;
  persona: string;
  personality?: string;
  enabled: boolean;
  level: "low" | "medium" | "high";
  messageBehavior: boolean;
  lastMessageAt?: string | null;
  lastHourlyAt?: string | null;
  lastInteractionAt?: string | null;
  api?: CloudAutonomyCharacterApi | null;
  /** 情绪快照：当前情绪名/中文/强度 0-1 + 焦虑值 0-100（可选） */
  emotion?: {
    name: string;
    label: string;
    intensity: number;
    anxiety?: number;
  } | null;
};

export type CloudAutonomySnapshot = {
  version: 1;
  updatedAt: string;
  deviceId: string;
  characters: CloudAutonomyCharacter[];
};

export type CloudAutonomyPendingEntry = {
  id: string;
  characterId: string;
  characterName: string;
  body: string;
  createdAt: string;
};

export type CloudAutonomyPending = {
  version: 1;
  entries: CloudAutonomyPendingEntry[];
};
export const CLOUD_AUTONOMY_STATE_PATH = "autonomous/tick-state.json";

/** 云端定时任务自身的发送记录（客户端不覆盖），防止 App 关闭期间重复生成。 */
export type CloudAutonomyTickState = {
  version: 1;
  lastSentByCharacter: Record<string, string>;
};
