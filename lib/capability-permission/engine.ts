// lib/capability-permission/engine.ts — 角色能力授权引擎
// 角色使用外部能力前必须经过用户授权：
//   allow（允许）/ deny（拒绝）/ ask（询问，默认，未授权前拦截）。
// 角色之间完全隔离；无 characterId 时保持用户模式（一律放行，不拦截）。
import {
    addCapabilityLog,
    loadCapabilityStatus,
    resetCapabilityRecords as resetCapabilityStorage,
    saveCapabilityStatus,
} from "./storage";
import {
    CAPABILITY_LABELS,
    CAPABILITY_PENDING_REASON,
    DEFAULT_CAPABILITY_STATUS,
    type CapabilityCheckResult,
    type CapabilityKey,
    type CapabilityStatus,
} from "./types";

function cleanText(value: unknown, maxLength: number): string {
    return String(value ?? "").replace(/\u0000/g, "").trim().slice(0, maxLength);
}

function resolveId(characterId?: string): string {
    return cleanText(characterId, 160);
}

/** 读取角色某能力的授权状态（无记录 → 默认；用户模式 → allow） */
export function getCapabilityStatus(characterId: string | undefined, capability: CapabilityKey): CapabilityStatus {
    const id = resolveId(characterId);
    if (!id) return "allow";
    let status = loadCapabilityStatus(id, capability) || DEFAULT_CAPABILITY_STATUS[capability] || "ask";
    // MCP 开箱即用：历史「询问」按「允许」处理（个人使用场景），明确「拒绝」仍然生效
    if (capability === "mcp" && status === "ask") status = "allow";
    return status;
}

/** 检查能力是否可用（纯只读，不写日志） */
export function checkCapability(characterId: string | undefined, capability: CapabilityKey): CapabilityCheckResult {
    const id = resolveId(characterId);
    if (!id) return { allowed: true, status: "allow", capability };
    const status = getCapabilityStatus(id, capability);
    const allowed = status === "allow";
    return {
        allowed,
        status,
        characterId: id,
        capability,
        reason: allowed ? undefined : buildPendingReason(capability),
    };
}

/** 角色请求使用能力：记录请求日志并返回当前授权结果 */
export function requestCapability(characterId: string | undefined, capability: CapabilityKey): CapabilityCheckResult {
    const id = resolveId(characterId);
    if (!id) return { allowed: true, status: "allow", capability };
    const result = checkCapability(id, capability);
    if (!result.allowed) {
        addCapabilityLog({
            characterId: id,
            capability,
            action: "request",
            result: result.status === "ask" ? "pending" : "denied",
            detail: `角色请求使用${CAPABILITY_LABELS[capability]}能力`,
        });
    }
    return result;
}

/** 授权：允许角色使用该能力 */
export function grantCapability(characterId: string, capability: CapabilityKey, detail?: string): CapabilityCheckResult {
    const id = resolveId(characterId);
    if (!id) return { allowed: true, status: "allow", capability };
    saveCapabilityStatus(id, capability, "allow");
    addCapabilityLog({
        characterId: id,
        capability,
        action: "grant",
        result: "granted",
        detail: cleanText(detail, 300) || `用户授权：允许使用${CAPABILITY_LABELS[capability]}能力`,
    });
    return checkCapability(id, capability);
}

/** 拒绝：禁止角色使用该能力 */
export function denyCapability(characterId: string, capability: CapabilityKey, detail?: string): CapabilityCheckResult {
    const id = resolveId(characterId);
    if (!id) return { allowed: true, status: "allow", capability };
    saveCapabilityStatus(id, capability, "deny");
    addCapabilityLog({
        characterId: id,
        capability,
        action: "deny",
        result: "denied",
        detail: cleanText(detail, 300) || `用户拒绝：禁止使用${CAPABILITY_LABELS[capability]}能力`,
    });
    return checkCapability(id, capability);
}

/** 设置任意授权状态（allow/deny/ask）并记录日志 */
export function setCapabilityStatus(
    characterId: string,
    capability: CapabilityKey,
    status: CapabilityStatus,
    detail?: string,
): CapabilityCheckResult {
    const id = resolveId(characterId);
    if (!id) return { allowed: true, status: "allow", capability };
    saveCapabilityStatus(id, capability, status);
    const note = cleanText(detail, 300) || undefined;
    if (status === "allow") {
        addCapabilityLog({ characterId: id, capability, action: "grant", result: "granted", detail: note || `允许使用${CAPABILITY_LABELS[capability]}能力` });
    } else if (status === "deny") {
        addCapabilityLog({ characterId: id, capability, action: "deny", result: "denied", detail: note || `禁止使用${CAPABILITY_LABELS[capability]}能力` });
    } else {
        addCapabilityLog({ characterId: id, capability, action: "ask", result: "ask", detail: note || `恢复为询问：${CAPABILITY_LABELS[capability]}能力需要用户决定` });
    }
    return checkCapability(id, capability);
}

/** 重置角色全部能力授权（恢复默认「询问」） */
export function resetCapabilityPermissions(characterId: string): void {
    const id = resolveId(characterId);
    if (!id) return;
    resetCapabilityStorage(id);
}

/** 守卫结果：集成点使用 */
export type CapabilityGuardResult =
    | { allowed: true }
    | { allowed: false; status: CapabilityStatus; reason: string };

/** 能力守卫：用户模式放行；角色未授权（ask/deny）返回「等待用户授权」并记录请求 */
export function guardCapability(characterId: string | undefined, capability: CapabilityKey): CapabilityGuardResult {
    const id = resolveId(characterId);
    if (!id) return { allowed: true };
    const result = requestCapability(id, capability);
    if (result.allowed) return { allowed: true };
    return { allowed: false, status: result.status, reason: result.reason || CAPABILITY_PENDING_REASON };
}

function buildPendingReason(capability: CapabilityKey): string {
    return `${CAPABILITY_PENDING_REASON}：角色使用${CAPABILITY_LABELS[capability]}能力`;
}