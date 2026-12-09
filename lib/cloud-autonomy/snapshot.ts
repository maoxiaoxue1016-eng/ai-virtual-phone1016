// lib/cloud-autonomy/snapshot.ts
// 客户端：从浏览器存储构建「云端自主快照」并上传到用户自己的 Supabase Storage；
// 同时负责拉取/确认云端定时任务生成的「待发消息」。
import { kvGet, kvSet, registerKvMigration } from "../kv-db";
import { loadCharacters } from "../character-storage";
import { loadAutonomousConfig, loadAutonomousRunState } from "../autonomous-engine/autonomous-storage";
import { loadLastInteraction } from "../emotion-engine/emotion-engine";
import { loadApiConfigs, loadBindingConfig, resolveBinding } from "../settings-storage";
import { loadCloudBackupConfig, isCloudBackupConfigured } from "../cloud-backup/config";
import { ensureBucket, getObject, putObject } from "../cloud-backup/storage-client";
import { getVoiceEmotion } from "../voice-emotion-storage";
import { getLatestCharacterStateValues } from "../chat-storage";
import { loadFollowUpConfig } from "../settings-storage";
import {
  CLOUD_AUTONOMY_PENDING_PATH,
  CLOUD_AUTONOMY_SNAPSHOT_PATH,
  type CloudAutonomyCharacter,
  type CloudAutonomyPending,
  type CloudAutonomyPendingEntry,
  type CloudAutonomySnapshot,
} from "./types";

const DEVICE_ID_KEY = "ai_phone_device_id_v1";
registerKvMigration(DEVICE_ID_KEY);

const EMOTION_LABELS: Record<string, string> = {
  neutral: "平静",
  happy: "开心",
  sad: "难过",
  angry: "生气",
  shy: "害羞",
  tired: "疲惫",
  excited: "兴奋",
};

function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

/** 云端定时依赖用户已配置的云备份（同一个 Supabase 项目）。 */
export function isCloudAutonomyConfigured(): boolean {
  const config = loadCloudBackupConfig();
  return isCloudBackupConfigured(config);
}

export function getDeviceId(): string {
  let id = kvGet(DEVICE_ID_KEY);
  if (!id) {
    id = `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    kvSet(DEVICE_ID_KEY, id);
  }
  return id;
}

/** 用当前浏览器数据构建快照（含每个角色的自主配置、最近互动、聊天 API 配置）。 */
export function buildAutonomySnapshot(): CloudAutonomySnapshot {
  const characters: CloudAutonomyCharacter[] = [];
  const apiConfigs = loadApiConfigs();
  const bindingConfig = loadBindingConfig();
  const all = loadCharacters();
  for (const character of all) {
    const config = loadAutonomousConfig(character.id);
    if (!config) continue;
    const runState = loadAutonomousRunState(character.id);
    const lastInteraction = loadLastInteraction(character.id);
    const binding = resolveBinding(bindingConfig, character.id, "chat");
    const apiConfig = apiConfigs.find(item => item.id === binding.apiConfigId);
    const voiceEmotion = getVoiceEmotion(character.id);
    const stateValues = getLatestCharacterStateValues(character.id);
    const anxietyEntry = stateValues.find(sv => sv.name === loadFollowUpConfig().anxietyFieldName);
    const anxiety = anxietyEntry && Number.isFinite(anxietyEntry.value) ? clampNumber(anxietyEntry.value, 0, 100) : undefined;
    const emotion =
      voiceEmotion && voiceEmotion.enabled !== false
        ? {
            name: voiceEmotion.emotion,
            label: EMOTION_LABELS[voiceEmotion.emotion] ?? voiceEmotion.emotion,
            intensity: typeof voiceEmotion.intensity === "number" ? clampNumber(voiceEmotion.intensity, 0, 1) : 1,
            anxiety,
          }
        : anxiety !== undefined
          ? { name: "neutral", label: "平静", intensity: 0, anxiety }
          : null;
    characters.push({
      id: character.id,
      name: character.name || character.id,
      avatar: character.avatar ?? null,
      persona: character.persona || "",
      personality: character.personality,
      enabled: config.enabled,
      level: config.level,
      messageBehavior: config.behaviors.message,
      lastMessageAt: runState.lastRunAtByBehavior.message ?? null,
      lastHourlyAt: runState.lastHourlyAt ?? null,
      lastInteractionAt: lastInteraction || null,
      api: apiConfig
        ? {
            provider: apiConfig.provider,
            baseUrl: apiConfig.baseUrl,
            apiKey: apiConfig.apiKey,
            model: apiConfig.defaultModel,
          }
        : null,
      emotion,
    });
  }
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    deviceId: getDeviceId(),
    characters,
  };
}

/** 上传快照（每次 App 打开、以及定时刷新）。失败抛出异常，由调用方兜底。 */
export async function uploadAutonomySnapshot(): Promise<void> {
  const config = loadCloudBackupConfig();
  if (!isCloudBackupConfigured(config)) return;
  await ensureBucket(config);
  const snapshot = buildAutonomySnapshot();
  snapshot.updatedAt = new Date().toISOString();
  await putObject(config, CLOUD_AUTONOMY_SNAPSHOT_PATH, JSON.stringify(snapshot), "application/json");
}

/** 拉取云端定时任务生成的待发消息。 */
export async function fetchPendingMessages(): Promise<CloudAutonomyPendingEntry[]> {
  const config = loadCloudBackupConfig();
  if (!isCloudBackupConfigured(config)) return [];
  const blob = await getObject(config, CLOUD_AUTONOMY_PENDING_PATH);
  if (!blob) return [];
  try {
    const parsed = JSON.parse(await blob.text()) as CloudAutonomyPending;
    if (parsed && Array.isArray(parsed.entries)) return parsed.entries;
  } catch {
    /* 损坏则视为空 */
  }
  return [];
}

/** 确认已投递：把 pending 写回剩余条目（通常为空数组，相当于清空）。 */
export async function ackPendingMessages(remaining: CloudAutonomyPendingEntry[] = []): Promise<void> {
  const config = loadCloudBackupConfig();
  if (!isCloudBackupConfigured(config)) return;
  const payload: CloudAutonomyPending = { version: 1, entries: remaining };
  await putObject(config, CLOUD_AUTONOMY_PENDING_PATH, JSON.stringify(payload), "application/json");
}