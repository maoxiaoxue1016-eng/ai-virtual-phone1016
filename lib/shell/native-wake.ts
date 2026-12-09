// lib/shell/native-wake.ts
// 壳内原生闹钟桥：网页算出「下一次该醒的时间」，交给安卓壳去定闹钟。
// 到点时即使 App 没在前台，壳也会把页面在后台拉起来跑一轮，跑完自己收工。
// 浏览器里（非壳）这些调用全是空操作，不影响网页版。

type NativeWakeBridge = {
    wakeAt?: (atMs: number) => void;
    wakeCancel?: () => void;
};

function bridge(): NativeWakeBridge | undefined {
    if (typeof window === "undefined") return undefined;
    return (window as unknown as { AndroidShell?: NativeWakeBridge }).AndroidShell;
}

/**
 * 同步原生闹钟。
 * @param fireAt 下一次醒来的时间戳；null 表示没有待办，把闹钟撤掉。
 */
export function syncNativeWakeAlarm(fireAt: number | null): void {
    const api = bridge();
    if (!api || typeof api.wakeAt !== "function") return;
    try {
        if (fireAt === null || !Number.isFinite(fireAt)) {
            api.wakeCancel?.();
            return;
        }
        // 至少往后留 10 秒：刚醒过一轮时不要把闹钟又定在 1 秒后，避免自己叫自己。
        api.wakeAt(Math.max(Date.now() + 10_000, Math.floor(fireAt)));
    } catch (error) {
        console.warn("[NativeWake] 同步闹钟失败:", error);
    }
}

/** 当前运行环境是不是安卓壳（网页版返回 false）。 */
export function isAndroidShell(): boolean {
    return typeof bridge()?.wakeAt === "function";
}