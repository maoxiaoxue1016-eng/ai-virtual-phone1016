// lib/capability-permission/storage.ts — 角色能力授权存储
// Key：
//   ai_phone_capabilities_v1_{characterId}      角色能力授权状态（allow/deny/ask）
//   ai_phone_capability_logs_v1_{characterId}   授权日志
// 角色之间完全隔离；无 characterId 时为用户模式（独立 user 键，不拦截）。
import { kvGet, kvKeysWithPrefix, kvRemove, kvSet, registerDynamicPrefix } from "../kv-db";
import {
    CAPABILITY_KEYS,
    type CapabilityKey,
    type CapabilityLogAction,
    type CapabilityLogEntry,
    type CapabilityLogResult,
    type CapabilityStatus,
    type CharacterCapabilityPermission,
} from "./types";

const PERMISSION_PREFIX = "ai_phone_capabilities_v1_";
const LOG_PREFIX = "ai_phone_capability_logs_v1_";
const MAX_LOGS = 200;

registerDynamicPrefix(PERMISSION_PREFIX);
registerDynamicPrefix(LOG_PREFIX);

/** 用户模式固定标识（无 characterId 时使用） */
export const USER_CAPABILITY_ID = "user";

function cleanText(value: unknown, maxLength: number): string {
    return String(value ?? "").replace(/\u0000/g, "").trim().slice(0, maxLength);
}

function resolveOwnerId(characterId?: string): string {
    return cleanText(characterId, 160) || USER_CAPABILITY_ID;
}

function isCapabilityKey(value: unknown): value is CapabilityKey {
    return typeof value === "string" && (CAPABILITY_KEYS as string[]).includes(value);
}

function isStatus(value: unknown): value is CapabilityStatus {
    return value === "allow" || value === "deny" || value === "ask";
}

function permissionKey(characterId?: string): string {
    return `${PERMISSION_PREFIX}${resolveOwnerId(characterId)}`;
}

function logKey(characterId?: string): string {
    return `${LOG_PREFIX}${resolveOwnerId(characterId)}`;
}

// ── 授权状态 ─────────────────────────────────────

function normalizePermission(value: unknown): CharacterCapabilityPermission | null {
    if (!value || typeof value !== "object") return null;
    const record = value as Record<string, unknown>;
    const characterId = cleanText(record.characterId, 160);
    const capability = record.capability;
    if (!characterId || !isCapabilityKey(capability) || !isStatus(record.status)) return null;
    return {
        characterId,
        capability,
        status: record.status,
        updatedAt: typeof record.updatedAt === "string" ? record.updatedAt : new Date().toISOString(),
    };
}

function loadRaw(characterId?: string): CharacterCapabilityPermission[] {
    if (typeof window === "undefined") return [];
    try {
        const raw = kvGet(permissionKey(characterId));
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed.map(normalizePermission).filter((item): item is CharacterCapabilityPermission => Boolean(item));
    } catch {
        return [];
    }
}

/** 读取角色能力授权（无 characterId = 用户模式；无记录返回空） */
export function loadCapabilityPermissions(characterId?: string): CharacterCapabilityPermission[] {
    const ownerId = resolveOwnerId(characterId);
    return loadRaw(ownerId);
}

/** 读取单个能力的授权状态（无记录返回 undefined） */
export function loadCapabilityStatus(characterId?: string, capability?: CapabilityKey): CapabilityStatus | undefined {
    if (!capability || !isCapabilityKey(capability)) return undefined;
    const ownerId = resolveOwnerId(characterId);
    const entry = loadRaw(ownerId).find(item => item.capability === capability);
    return entry?.status;
}

/** 保存单个能力授权状态 */
export function saveCapabilityStatus(
    characterId: string | undefined,
    capability: CapabilityKey,
    status: CapabilityStatus,
): CharacterCapabilityPermission | null {
    if (!isCapabilityKey(capability) || !isStatus(status)) return null;
    if (typeof window === "undefined") return null;
    const ownerId = resolveOwnerId(characterId);
    const entry: CharacterCapabilityPermission = {
        characterId: ownerId,
        capability,
        status,
        updatedAt: new Date().toISOString(),
    };
    const current = loadRaw(ownerId);
    const next = [...current.filter(item => item.capability !== capability), entry];
    kvSet(permissionKey(ownerId), JSON.stringify(next));
    if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("capability-permission-updated", { detail: { characterId: ownerId, capability } }));
    }
    return entry;
}

/** 重置角色全部能力授权（恢复默认「询问」） */
export function resetCapabilityRecords(characterId?: string): void {
    const ownerId = resolveOwnerId(characterId);
    if (typeof window === "undefined") return;
    kvRemove(permissionKey(ownerId));
    kvRemove(logKey(ownerId));
}

// ── 授权日志 ─────────────────────────────────────

function normalizeLog(value: unknown): CapabilityLogEntry | null {
    if (!value || typeof value !== "object") return null;
    const record = value as Record<string, unknown>;
    const id = cleanText(record.id, 160);
    const characterId = cleanText(record.characterId, 160);
    const timestamp = cleanText(record.timestamp, 80);
    if (!id || !characterId || !isCapabilityKey(record.capability) || !timestamp) return null;
    const action = record.action === "request" || record.action === "grant" || record.action === "deny"
        || record.action === "ask" || record.action === "check" || record.action === "reset"
        ? record.action : "check";
    const result = record.result === "allow" || record.result === "deny" || record.result === "ask"
        || record.result === "pending" || record.result === "granted" || record.result === "denied"
        || record.result === "reset"
        ? record.result : "pending";
    return {
        id,
        characterId,
        capability: record.capability,
        action,
        result,
        timestamp,
        detail: cleanText(record.detail, 600) || undefined,
    };
}

function loadLogsRaw(characterId?: string): CapabilityLogEntry[] {
    if (typeof window === "undefined") return [];
    try {
        const raw = kvGet(logKey(characterId));
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed.map(normalizeLog).filter((item): item is CapabilityLogEntry => Boolean(item));
    } catch {
        return [];
    }
}

export function loadCapabilityLogs(characterId?: string, limit = 50): CapabilityLogEntry[] {
    const ownerId = resolveOwnerId(characterId);
    return loadLogsRaw(ownerId)
        .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
        .slice(0, Math.max(1, limit));
}

/** 追加一条授权日志（engine 使用） */
export function addCapabilityLog(input: {
    characterId: string;
    capability: CapabilityKey;
    action: CapabilityLogAction;
    result: CapabilityLogResult;
    detail?: string;
    timestamp?: string;
}): CapabilityLogEntry | null {
    const characterId = cleanText(input.characterId, 160);
    if (!characterId || !isCapabilityKey(input.capability)) return null;
    if (typeof window === "undefined") return null;
    const entry: CapabilityLogEntry = {
        id: `cap_log_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        characterId,
        capability: input.capability,
        action: input.action,
        result: input.result,
        timestamp: input.timestamp || new Date().toISOString(),
        detail: cleanText(input.detail, 600) || undefined,
    };
    const current = loadLogsRaw(characterId);
    kvSet(logKey(characterId), JSON.stringify([entry, ...current].slice(0, MAX_LOGS)));
    return entry;
}

/** 读取所有已配置能力授权的角色 key（供扫描/调试） */
export function loadCapabilityOwnerKeys(): string[] {
    if (typeof window === "undefined") return [];
    try {
        return kvKeysWithPrefix(PERMISSION_PREFIX).map(key => key.slice(PERMISSION_PREFIX.length));
    } catch {
        return [];
    }
}