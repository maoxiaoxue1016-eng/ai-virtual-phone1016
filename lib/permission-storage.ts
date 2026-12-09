// lib/permission-storage.ts — 角色独立权限中心（kv 存储，按角色隔离）。
// 无 characterId 时保持用户模式（独立 user 键，不读角色数据）。
// 只建立权限管理层：不真正调用摄像头/麦克风。

import { kvGet, kvSet, registerDynamicPrefix } from "./kv-db";
import {
    createDefaultPermissionState,
    type CharacterPermissionState,
    type PermissionLogAction,
    type PermissionLogEntry,
    type PermissionLogResult,
    type PermissionType,
} from "./permission-types";

const PERMISSION_PREFIX = "ai_phone_permissions_v1_";
const LOG_PREFIX = "ai_phone_permission_logs_v1_";
const MAX_PERMISSION_LOGS = 200;

registerDynamicPrefix(PERMISSION_PREFIX);
registerDynamicPrefix(LOG_PREFIX);

/** 用户模式固定标识（无 characterId 时使用） */
export const USER_PERMISSION_ID = "user";

function cleanText(value: unknown, maxLength: number): string {
    return String(value ?? "").replace(/\u0000/g, "").trim().slice(0, maxLength);
}

/** 归一化 characterId：空值归为用户模式 */
function resolveOwnerId(characterId?: string): string {
    return cleanText(characterId, 160) || USER_PERMISSION_ID;
}

function permissionKey(characterId?: string): string {
    return `${PERMISSION_PREFIX}${resolveOwnerId(characterId)}`;
}

function logKey(characterId?: string): string {
    return `${LOG_PREFIX}${resolveOwnerId(characterId)}`;
}

function normalizePermissionState(value: unknown, characterId: string): CharacterPermissionState {
    const fallback = createDefaultPermissionState(characterId);
    if (!value || typeof value !== "object") return fallback;
    const record = value as Record<string, unknown>;
    const camera = record.camera === "allow" || record.camera === "once" ? record.camera : "deny";
    const microphone = record.microphone === "allow" || record.microphone === "once" ? record.microphone : "deny";
    const photosRaw = record.photos && typeof record.photos === "object"
        ? record.photos as Record<string, unknown>
        : null;
    const photosEnabled = photosRaw ? photosRaw.enabled === true : false;
    const selectedIds = photosRaw && Array.isArray(photosRaw.selectedIds)
        ? (photosRaw.selectedIds as unknown[]).filter((x): x is string => typeof x === "string").slice(0, 200)
        : undefined;
    return {
        characterId,
        camera,
        microphone,
        photos: selectedIds && selectedIds.length > 0 ? { enabled: photosEnabled, selectedIds } : { enabled: photosEnabled },
        files: record.files === true,
        location: record.location === true,
        music: record.music === true,
        reading: record.reading === true,
        diary: record.diary === true,
        updatedAt: cleanText(record.updatedAt, 80) || fallback.updatedAt,
    };
}

/** 读取角色权限（无 characterId = 用户模式；无记录返回默认全拒绝） */
export function getCharacterPermissions(characterId?: string): CharacterPermissionState {
    const ownerId = resolveOwnerId(characterId);
    if (typeof window === "undefined") return createDefaultPermissionState(ownerId);
    try {
        const raw = kvGet(permissionKey(characterId));
        if (!raw) return createDefaultPermissionState(ownerId);
        return normalizePermissionState(JSON.parse(raw), ownerId);
    } catch {
        return createDefaultPermissionState(ownerId);
    }
}

/** 保存角色权限（无 characterId = 用户模式） */
export function setCharacterPermissions(characterId: string | undefined, state: CharacterPermissionState): void {
    if (typeof window === "undefined") return;
    const ownerId = resolveOwnerId(characterId);
    const normalized: CharacterPermissionState = {
        ...state,
        characterId: ownerId,
        camera: state.camera === "allow" || state.camera === "once" ? state.camera : "deny",
        microphone: state.microphone === "allow" || state.microphone === "once" ? state.microphone : "deny",
        photos: {
            enabled: state.photos.enabled === true,
            ...(Array.isArray(state.photos.selectedIds) && state.photos.selectedIds.length > 0
                ? { selectedIds: state.photos.selectedIds.slice(0, 200) }
                : {}),
        },
        files: state.files === true,
        location: state.location === true,
        music: state.music === true,
        reading: state.reading === true,
        diary: state.diary === true,
        updatedAt: new Date().toISOString(),
    };
    try {
        kvSet(permissionKey(characterId), JSON.stringify(normalized));
    } catch {
        /* ignore */
    }
}

/** 重置为默认（全部拒绝） */
export function resetCharacterPermissions(characterId?: string): CharacterPermissionState {
    const ownerId = resolveOwnerId(characterId);
    const fallback = createDefaultPermissionState(ownerId);
    setCharacterPermissions(characterId, fallback);
    appendPermissionLog(characterId, {
        permissionType: "camera",
        action: "reset",
        result: "checked",
        detail: "恢复默认（全部拒绝）",
    });
    return fallback;
}

// ── 权限日志 ──

function normalizeLogEntry(value: unknown): PermissionLogEntry | null {
    if (!value || typeof value !== "object") return null;
    const record = value as Record<string, unknown>;
    const id = cleanText(record.id, 160);
    const characterId = cleanText(record.characterId, 160);
    const permissionType = cleanText(record.permissionType, 40);
    const action = cleanText(record.action, 40);
    const result = cleanText(record.result, 40);
    const timestamp = cleanText(record.timestamp, 80);
    if (!id || !characterId || !permissionType || !action || !result || !timestamp) return null;
    return {
        id,
        characterId,
        permissionType: permissionType as PermissionType,
        action: action as PermissionLogAction,
        result: result as PermissionLogResult,
        timestamp,
        detail: cleanText(record.detail, 500) || undefined,
    };
}

function loadLogsByKey(key: string): PermissionLogEntry[] {
    if (typeof window === "undefined") return [];
    try {
        const raw = kvGet(key);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed
            .map(normalizeLogEntry)
            .filter((entry): entry is PermissionLogEntry => Boolean(entry))
            .sort((a, b) => b.timestamp.localeCompare(a.timestamp));
    } catch {
        return [];
    }
}

function appendPermissionLog(
    characterId: string | undefined,
    input: { permissionType: PermissionType; action: PermissionLogAction; result: PermissionLogResult; detail?: string },
): PermissionLogEntry {
    const ownerId = resolveOwnerId(characterId);
    const entry: PermissionLogEntry = {
        id: `perm_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        characterId: ownerId,
        permissionType: input.permissionType,
        action: input.action,
        result: input.result,
        timestamp: new Date().toISOString(),
        detail: cleanText(input.detail, 500) || undefined,
    };
    if (typeof window !== "undefined") {
        try {
            const current = loadLogsByKey(logKey(characterId));
            kvSet(logKey(characterId), JSON.stringify([entry, ...current].slice(0, MAX_PERMISSION_LOGS)));
        } catch {
            /* ignore */
        }
    }
    return entry;
}

/** 读取权限日志（按角色隔离；无 characterId = 用户模式） */
export function loadPermissionLogs(characterId?: string, limit = 50): PermissionLogEntry[] {
    const logs = loadLogsByKey(logKey(characterId));
    return logs.slice(0, Math.max(1, Math.min(limit, MAX_PERMISSION_LOGS)));
}

// ── 请求 / 检查 ──

/** 请求授权（模拟）：根据当前授权状态返回结果并记录日志 */
export function requestPermission(characterId: string | undefined, type: PermissionType): PermissionLogResult {
    const state = getCharacterPermissions(characterId);
    if (type === "camera" || type === "microphone") {
        const value = state[type];
        appendPermissionLog(characterId, { permissionType: type, action: "request", result: value });
        return value;
    }
    if (type === "photos") {
        const granted = state.photos.enabled === true;
        appendPermissionLog(characterId, { permissionType: type, action: "request", result: granted ? "allow" : "deny" });
        return granted ? "allow" : "deny";
    }
    const granted = state[type] === true;
    appendPermissionLog(characterId, { permissionType: type, action: "request", result: granted ? "allow" : "deny" });
    return granted ? "allow" : "deny";
}

/** 检查授权（模拟）：返回是否允许（once 视为本次允许） */
export function checkPermission(characterId: string | undefined, type: PermissionType): boolean {
    const state = getCharacterPermissions(characterId);
    let allowed: boolean;
    if (type === "camera" || type === "microphone") {
        allowed = state[type] === "allow" || state[type] === "once";
    } else if (type === "photos") {
        allowed = state.photos.enabled === true;
    } else {
        allowed = state[type] === true;
    }
    appendPermissionLog(characterId, { permissionType: type, action: "check", result: allowed ? "checked" : "deny", detail: allowed ? "已授权" : "未授权" });
    return allowed;
}