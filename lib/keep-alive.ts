// lib/keep-alive.ts
// APK 后台保活：控制原生前台服务 + 跳转电池/自启动设置。
// 网页端（浏览器）这些方法一律返回 false / 无操作。

function isNative(): boolean {
  if (typeof window === "undefined") return false;
  const cap = (globalThis as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  return Boolean(cap && typeof cap.isNativePlatform === "function" && cap.isNativePlatform());
}

type KeepAliveBridge = {
  start?: () => Promise<void>;
  stop?: () => Promise<void>;
  isRunning?: () => Promise<{ running: boolean }>;
  requestIgnoreBatteryOptimizations?: () => Promise<void>;
  openBatteryOptimizationSettings?: () => Promise<void>;
  openAppSettings?: () => Promise<void>;
};

function getBridge(): KeepAliveBridge | null {
  if (!isNative()) return null;
  try {
    const cap = (globalThis as { Capacitor?: { Plugins?: Record<string, KeepAliveBridge> } }).Capacitor;
    return cap?.Plugins?.KeepAliveBridge ?? null;
  } catch {
    return null;
  }
}

/** 开启后台保活（前台服务）。返回是否成功调用。 */
export async function startKeepAlive(): Promise<boolean> {
  const bridge = getBridge();
  if (!bridge?.start) return false;
  try {
    await bridge.start();
    return true;
  } catch {
    return false;
  }
}

/** 关闭后台保活。返回是否成功调用。 */
export async function stopKeepAlive(): Promise<boolean> {
  const bridge = getBridge();
  if (!bridge?.stop) return false;
  try {
    await bridge.stop();
    return true;
  } catch {
    return false;
  }
}

/** 查询保活服务当前是否在运行。 */
export async function isKeepAliveRunning(): Promise<boolean> {
  const bridge = getBridge();
  if (!bridge?.isRunning) return false;
  try {
    const result = await bridge.isRunning();
    return Boolean(result?.running);
  } catch {
    return false;
  }
}

/** 请求加入电池优化白名单（部分机型会弹系统授权框）。 */
export async function requestIgnoreBatteryOptimizations(): Promise<boolean> {
  const bridge = getBridge();
  if (!bridge?.requestIgnoreBatteryOptimizations) return false;
  try {
    await bridge.requestIgnoreBatteryOptimizations();
    return true;
  } catch {
    return false;
  }
}

/** 打开电池优化设置页（通用兜底入口）。 */
export async function openBatteryOptimizationSettings(): Promise<boolean> {
  const bridge = getBridge();
  if (!bridge?.openBatteryOptimizationSettings) return false;
  try {
    await bridge.openBatteryOptimizationSettings();
    return true;
  } catch {
    return false;
  }
}

/** 打开本应用的系统设置页（自启动/权限入口）。 */
export async function openAppSettings(): Promise<boolean> {
  const bridge = getBridge();
  if (!bridge?.openAppSettings) return false;
  try {
    await bridge.openAppSettings();
    return true;
  } catch {
    return false;
  }
}
