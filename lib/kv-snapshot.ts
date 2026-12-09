// 本机设置快照：把 kv（设置、云端配置、角色卡等）、预设、世界书、正则
// 另存一份到 App 私有目录，再存一份到「下载/小手机」。
// 目的：安卓 / 清理软件有时会把 WebView 的本地库甚至整个 App 数据清掉，
// 表现为「一打开就恢复默认」。
// 这里不做覆盖写：只在本地这一项是空的时候才把快照补回去。

import { kvEntries, kvGet, isKvHydrated, kvSet } from "./kv-db";
import {
    isSettingsHydrated,
    readPresetsCache,
    readRegexesCache,
    readWorldBooksCache,
    writePresetsCache,
    writeRegexesCache,
    writeWorldBooksCache,
} from "./settings-db";

type ShellSnapshotBridge = {
    snapshotSave?: (json: string) => boolean;
    snapshotLoad?: () => string;
    snapshotSavedAt?: () => number;
    snapshotSaveExternal?: (json: string) => boolean;
    snapshotLoadExternal?: () => string;
};

function shellBridge(): ShellSnapshotBridge | null {
    if (typeof window === "undefined") return null;
    const bridge = (window as unknown as { AndroidShell?: ShellSnapshotBridge }).AndroidShell;
    return bridge ?? null;
}

const MAX_ENTRY_CHARS = 1_500_000;
// 「下载」目录那份不用每次写，10 分钟一次足够，省 IO 和省电。
const EXTERNAL_MIN_INTERVAL_MS = 10 * 60 * 1000;
let lastExternalAt = 0;

export function isKvSnapshotAvailable(): boolean {
    const bridge = shellBridge();
    return Boolean(bridge && typeof bridge.snapshotSave === "function" && typeof bridge.snapshotLoad === "function");
}

/** 把当前设置写一份快照。forceExternal 用于启动/切后台时立刻同步下载目录那份。 */
export function saveKvSnapshot(forceExternal = false): boolean {
    if (!isKvHydrated()) return false;
    const bridge = shellBridge();
    if (!bridge || typeof bridge.snapshotSave !== "function") return false;
    try {
        const entries = kvEntries().filter(item => item.value.length <= MAX_ENTRY_CHARS);
        const settingsReady = isSettingsHydrated();
        const presets = settingsReady ? readPresetsCache() : [];
        const worldBooks = settingsReady ? readWorldBooksCache() : [];
        const regexes = settingsReady ? readRegexesCache() : [];
        if (entries.length === 0 && presets.length === 0 && worldBooks.length === 0 && regexes.length === 0) {
            return false;
        }
        const payload = JSON.stringify({
            v: 2,
            at: new Date().toISOString(),
            entries,
            presets,
            worldBooks,
            regexes,
        });
        const saved = bridge.snapshotSave(payload) === true;
        const now = Date.now();
        if (typeof bridge.snapshotSaveExternal === "function"
            && (forceExternal || now - lastExternalAt >= EXTERNAL_MIN_INTERVAL_MS)) {
            if (bridge.snapshotSaveExternal(payload) === true) lastExternalAt = now;
        }
        return saved;
    } catch (error) {
        console.warn("[KvSnapshot] save failed:", error);
        return false;
    }
}

function loadSnapshotRaw(bridge: ShellSnapshotBridge): string {
    const inner = typeof bridge.snapshotLoad === "function" ? bridge.snapshotLoad() : "";
    if (inner) return inner;
    return typeof bridge.snapshotLoadExternal === "function" ? bridge.snapshotLoadExternal() : "";
}

/**
 * 启动时调用：只在「本地这一项确实是空的」时才从快照补回，
 * 只补当前不存在的键，绝不覆盖已有数据。返回补回的条数。
 */
export function restoreKvSnapshotIfNeeded(): number {
    if (!isKvHydrated()) return 0;
    const bridge = shellBridge();
    if (!bridge || (typeof bridge.snapshotLoad !== "function" && typeof bridge.snapshotLoadExternal !== "function")) {
        return 0;
    }
    try {
        const raw = loadSnapshotRaw(bridge);
        if (!raw) return 0;
        const parsed = JSON.parse(raw) as {
            entries?: Array<{ key?: unknown; value?: unknown }>;
            presets?: unknown;
            worldBooks?: unknown;
            regexes?: unknown;
        };
        let restored = 0;
        // 不再要求「整个 kv 是空的」才恢复：启动时会先写入一批默认键，
        // 只要本地还剩一个键，旧逻辑就一条都不补，表现就是「设置全被清空」。
        // 这里逐键判断，只补本地确实没有的键，不会覆盖任何已有值。
        if (Array.isArray(parsed.entries)) {
            for (const item of parsed.entries) {
                if (!item || typeof item.key !== "string" || typeof item.value !== "string") continue;
                const current = kvGet(item.key);
                const isEmptyish = current === null
                    || current === ""
                    || current === "[]"
                    || current === "{}"
                    || current === "null";
                if (isEmptyish && item.value && item.value !== "[]" && item.value !== "{}") {
                    kvSet(item.key, item.value);
                    restored += 1;
                }
            }
        }
        if (isSettingsHydrated()) {
            // 预设/世界书/正则同样按条补：只补本地缺失的 id，已有的不动。
            const mergeById = <T extends { id?: unknown }>(current: T[], snapshot: unknown): { items: T[]; added: number } => {
                if (!Array.isArray(snapshot) || snapshot.length === 0) return { items: current, added: 0 };
                const ids = new Set(current.map(item => String(item?.id ?? "")).filter(Boolean));
                const additions = (snapshot as T[]).filter(item => item && typeof item === "object"
                    && typeof item.id === "string" && item.id && !ids.has(item.id));
                if (additions.length === 0) return { items: current, added: 0 };
                return { items: [...current, ...additions], added: additions.length };
            };
            const presets = mergeById(readPresetsCache() as Array<{ id?: unknown }>, parsed.presets);
            if (presets.added > 0) {
                writePresetsCache(presets.items as never);
                restored += presets.added;
            }
            const worldBooks = mergeById(readWorldBooksCache() as Array<{ id?: unknown }>, parsed.worldBooks);
            if (worldBooks.added > 0) {
                writeWorldBooksCache(worldBooks.items as never);
                restored += worldBooks.added;
            }
            const regexes = mergeById(readRegexesCache() as Array<{ id?: unknown }>, parsed.regexes);
            if (regexes.added > 0) {
                writeRegexesCache(regexes.items as never);
                restored += regexes.added;
            }
        }
        return restored;
    } catch (error) {
        console.warn("[KvSnapshot] restore failed:", error);
        return 0;
    }
}
