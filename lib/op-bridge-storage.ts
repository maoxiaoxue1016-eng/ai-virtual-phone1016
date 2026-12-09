// lib/op-bridge-storage.ts
// OP 后端接入配置的本地持久化（localStorage）。

import {
    DEFAULT_OP_BRIDGE_SETTINGS,
    OP_BRIDGE_STORAGE_KEY,
    type OpBridgeSettings,
} from "./op-bridge-types";

export function loadOpBridgeSettings(): OpBridgeSettings {
    if (typeof window === "undefined") {
        return { ...DEFAULT_OP_BRIDGE_SETTINGS };
    }
    try {
        const raw = window.localStorage.getItem(OP_BRIDGE_STORAGE_KEY);
        if (!raw) return { ...DEFAULT_OP_BRIDGE_SETTINGS };
        const parsed = JSON.parse(raw) as Partial<OpBridgeSettings>;
        return {
            ...DEFAULT_OP_BRIDGE_SETTINGS,
            ...parsed,
            roleMap: parsed.roleMap ?? {},
            opChatByCharacter: parsed.opChatByCharacter ?? {},
        };
    } catch {
        return { ...DEFAULT_OP_BRIDGE_SETTINGS };
    }
}

export function saveOpBridgeSettings(settings: OpBridgeSettings): void {
    if (typeof window === "undefined") return;
    try {
        window.localStorage.setItem(OP_BRIDGE_STORAGE_KEY, JSON.stringify(settings));
    } catch {
        /* 静默 */
    }
}

export function updateOpBridgeSettings(patch: Partial<OpBridgeSettings>): OpBridgeSettings {
    const current = loadOpBridgeSettings();
    const next = {
        ...current,
        ...patch,
        roleMap: patch.roleMap ?? current.roleMap,
        opChatByCharacter: patch.opChatByCharacter ?? current.opChatByCharacter,
    };
    saveOpBridgeSettings(next);
    return next;
}
