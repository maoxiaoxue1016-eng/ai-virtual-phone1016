// 手机动态感知桥：通过 APK 里的原生 AccessibilityBridge 插件，读取「最近打开了哪些应用」。
// 只读取应用名与时间，不读取任何内容；支付/银行/密码类应用会被原生过滤。
// 操作手机真实 App（点击/输入/滑动/截图）已由「跳转桥」取代，本桥不再提供操作能力。
// 网页版没有原生插件，所有方法都会返回 not_available。

type CapacitorBridgeWindow = Window & {
    Capacitor?: {
        isNativePlatform?: () => boolean;
        Plugins?: Record<string, unknown>;
    };
};

type AccessibilityPlugin = {
    [method: string]: (args?: Record<string, unknown>) => Promise<unknown>;
};

function getCapacitor(): CapacitorBridgeWindow["Capacitor"] | null {
    if (typeof window === "undefined") return null;
    return (window as CapacitorBridgeWindow).Capacitor ?? null;
}

function getPlugin(): AccessibilityPlugin | null {
    const cap = getCapacitor();
    if (!cap || typeof cap.isNativePlatform !== "function" || !cap.isNativePlatform()) return null;
    const plugin = cap.Plugins?.AccessibilityBridge as AccessibilityPlugin | undefined;
    return plugin && typeof plugin === "object" ? plugin : null;
}

/** 是否运行在带感知插件的手机 App（APK）里。 */
export function isAccessibilityBridgeAvailable(): boolean {
    return getPlugin() !== null;
}

export type AccessibilityBridgeResult<T = Record<string, unknown>> = {
    ok: boolean;
    data?: T;
    error?: string;
};

async function invoke<T = Record<string, unknown>>(
    method: string,
    args?: Record<string, unknown>,
): Promise<AccessibilityBridgeResult<T>> {
    const plugin = getPlugin();
    if (!plugin || typeof plugin[method] !== "function") {
        return { ok: false, error: "not_available" };
    }
    try {
        const raw = (await plugin[method](args ?? {})) as Record<string, unknown> | undefined;
        const data = raw && typeof raw === "object" && "result" in raw
            ? (raw as { result?: T }).result
            : (raw as T | undefined);
        return { ok: true, data };
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { ok: false, error: message || "native_error" };
    }
}

/** 无障碍服务是否已在系统设置里开启（用于前台应用感知）。 */
export async function getAccessibilityEnabled(): Promise<boolean> {
    const r = await invoke<{ enabled?: boolean }>("isEnabled");
    return r.ok ? Boolean(r.data?.enabled) : false;
}

/** 跳转到系统「无障碍」设置页，让用户手动开启服务。 */
export async function openAccessibilitySettings(): Promise<AccessibilityBridgeResult> {
    return invoke("openSettings");
}

export type PhoneActivityEntry = { pkg: string; at: string };

/** 读取最近前台应用切换记录（只含应用名/包名与时间，不含任何内容；支付/银行应用会被原生过滤）。 */
export async function getPhoneActivityLog(): Promise<AccessibilityBridgeResult<{ apps?: PhoneActivityEntry[] }>> {
    return invoke<{ apps?: PhoneActivityEntry[] }>("getActivityLog", {});
}

// ── 手机屏幕操控（需开启无障碍服务，仅 APK 内可用）──
// 原生操作接口统一返回 JSON 字符串：成功 {"ok":true,...}，失败 {"error":"...","hint":"..."}。

export type PhoneScreenNode = {
    id: number;
    path: string;
    text?: string;
    desc?: string;
    hidden?: boolean;
    cls?: string;
    clickable: boolean;
    editable: boolean;
    scrollable: boolean;
    checkable: boolean;
    checked: boolean;
    focused: boolean;
    x: number;
    y: number;
    w: number;
    h: number;
};

export type PhoneScreenDump = {
    ok: boolean;
    nodes?: PhoneScreenNode[];
    count?: number;
    note?: string;
    error?: string;
    hint?: string;
    sensitive?: boolean;
};

function parseNativePayload(raw: unknown): { ok: boolean; data?: Record<string, unknown>; error?: string; hint?: string; sensitive?: boolean } {
    if (typeof raw === "string" && raw.trim()) {
        try {
            const obj = JSON.parse(raw) as Record<string, unknown>;
            if (obj && typeof obj === "object") {
                if (typeof obj.error === "string") {
                    return {
                        ok: false,
                        error: obj.error,
                        hint: typeof obj.hint === "string" ? obj.hint : "",
                        sensitive: obj.error === "sensitive_screen",
                    };
                }
                return { ok: true, data: obj };
            }
        } catch { /* 非 JSON 原样返回 */ }
    }
    return raw !== undefined ? { ok: true, data: { raw } } : { ok: false, error: "empty_native_result" };
}

async function invokeNativeString(
    method: string,
    args?: Record<string, unknown>,
): Promise<{ ok: boolean; data?: Record<string, unknown>; error?: string; hint?: string; sensitive?: boolean }> {
    const r = await invoke<string>(method, args);
    if (!r.ok) return { ok: false, error: r.error };
    return parseNativePayload(r.data);
}

/** 读取当前屏幕的可操作节点（文本/可点/可输入/可滑动/坐标），支付与敏感内容自动打码。 */
export async function getPhoneScreen(maxNodes = 120): Promise<AccessibilityBridgeResult<PhoneScreenDump>> {
    const r = await invokeNativeString("getScreen", { maxNodes });
    if (!r.ok) {
        return { ok: false, error: r.error, data: { ok: false, error: r.error, hint: r.hint, sensitive: r.sensitive } as PhoneScreenDump };
    }
    const nodes = Array.isArray(r.data?.nodes) ? r.data.nodes as PhoneScreenNode[] : [];
    return {
        ok: true,
        data: {
            ok: true,
            nodes,
            count: typeof r.data?.count === "number" ? r.data.count : nodes.length,
            note: typeof r.data?.note === "string" ? r.data.note : undefined,
        },
    };
}

/** 按文本/节点 id 点击屏幕上的元素。 */
export async function clickPhoneNode(args: { text?: string; id?: number }): Promise<AccessibilityBridgeResult> {
    const r = await invokeNativeString("click", { text: args.text ?? null, id: args.id ?? null });
    if (!r.ok) return { ok: false, error: r.error, data: { error: r.error, hint: r.hint } };
    return { ok: true, data: r.data };
}

/** 按屏幕坐标点击（坐标来自「查看手机屏幕」返回的 x/y/w/h 中心点）。 */
export async function tapPhoneAt(x: number, y: number): Promise<AccessibilityBridgeResult> {
    const r = await invokeNativeString("tap", { x, y });
    if (!r.ok) return { ok: false, error: r.error, data: { error: r.error, hint: r.hint } };
    return { ok: true, data: r.data };
}

/** 向当前聚焦/可编辑输入框输入文字（先点输入框再输入）。 */
export async function typePhoneText(text: string): Promise<AccessibilityBridgeResult> {
    const r = await invokeNativeString("typeText", { text });
    if (!r.ok) return { ok: false, error: r.error, data: { error: r.error, hint: r.hint } };
    return { ok: true, data: r.data };
}

/** 滑动屏幕：up/down/left/right。 */
export async function scrollPhone(direction: "up" | "down" | "left" | "right"): Promise<AccessibilityBridgeResult> {
    const r = await invokeNativeString("scroll", { direction });
    if (!r.ok) return { ok: false, error: r.error, data: { error: r.error, hint: r.hint } };
    return { ok: true, data: r.data };
}

/** 手机返回（当前页面返回上一页）。 */
export async function goPhoneBack(): Promise<AccessibilityBridgeResult> {
    const r = await invokeNativeString("goBack", {});
    if (!r.ok) return { ok: false, error: r.error, data: { error: r.error, hint: r.hint } };
    return { ok: true, data: r.data };
}

/** 手机回到桌面。 */
export async function goPhoneHome(): Promise<AccessibilityBridgeResult> {
    const r = await invokeNativeString("goHome", {});
    if (!r.ok) return { ok: false, error: r.error, data: { error: r.error, hint: r.hint } };
    return { ok: true, data: r.data };
}

export type PhoneScreenshotResult = { ok: boolean; mime?: string; base64?: string; error?: string; hint?: string };

/** 截取当前屏幕，返回 JPEG data URL（支付/敏感界面会被原生拒绝或打码）。 */
export async function takePhoneScreenshot(): Promise<AccessibilityBridgeResult<PhoneScreenshotResult>> {
    const r = await invokeNativeString("screenshot", {});
    if (!r.ok) {
        return { ok: false, error: r.error, data: { ok: false, error: r.error, hint: r.hint } };
    }
    const mime = typeof r.data?.mime === "string" ? r.data.mime : "image/jpeg";
    const base64 = typeof r.data?.base64 === "string" ? r.data.base64 : "";
    if (!base64) return { ok: false, error: "empty_screenshot", data: { ok: false, error: "empty_screenshot" } };
    return { ok: true, data: { ok: true, mime, base64 } };
}

/** 通过包名/名称唤起手机里已安装的应用（如「小红书」）。 */
export async function openPhoneApp(app: string): Promise<AccessibilityBridgeResult> {
    const r = await invokeNativeString("openApp", { app });
    if (!r.ok) return { ok: false, error: r.error, data: { error: r.error, hint: r.hint } };
    return { ok: true, data: r.data };
}
