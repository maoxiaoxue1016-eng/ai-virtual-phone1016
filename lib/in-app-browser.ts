// 内置浏览器桥：APK 里的原生浏览器（主界面覆盖层，用户可实时看到）。
// 角色通过它逛/搜/评论/发布小红书等真实网页，不再依赖电脑桥。
// 新安卓壳走 AndroidShell.browserCall；老 Capacitor 壳走 InAppBrowser 插件。
// 网页版没有原生桥，所有方法返回 not_available。

type CapacitorBridgeWindow = Window & {
    Capacitor?: {
        isNativePlatform?: () => boolean;
        Plugins?: Record<string, unknown>;
    };
};

type InAppBrowserPlugin = {
    [method: string]: (args?: Record<string, unknown>) => Promise<unknown>;
};

type AndroidShellBridge = {
    browserCall?(method: string, argsJson: string, callbackId: string): void;
};

type ShellWindow = Window & {
    AndroidShell?: AndroidShellBridge;
    __AndroidShellBrowserResult?: (id: string, json: string) => void;
};

const shellPending = new Map<string, (data: Record<string, unknown>) => void>();
let shellSeq = 0;

function getCapacitor(): CapacitorBridgeWindow["Capacitor"] | null {
    if (typeof window === "undefined") return null;
    return (window as CapacitorBridgeWindow).Capacitor ?? null;
}

function getPlugin(): InAppBrowserPlugin | null {
    const cap = getCapacitor();
    if (!cap || typeof cap.isNativePlatform !== "function" || !cap.isNativePlatform()) return null;
    const plugin = cap.Plugins?.InAppBrowser as InAppBrowserPlugin | undefined;
    return plugin && typeof plugin === "object" ? plugin : null;
}

function getShell(): AndroidShellBridge | null {
    if (typeof window === "undefined") return null;
    const shell = (window as ShellWindow).AndroidShell;
    return shell && typeof shell.browserCall === "function" ? shell : null;
}

function ensureShellReceiver(): void {
    if (typeof window === "undefined") return;
    const w = window as ShellWindow;
    if (typeof w.__AndroidShellBrowserResult === "function") return;
    w.__AndroidShellBrowserResult = (id: string, json: string) => {
        const resolve = shellPending.get(id);
        if (!resolve) return;
        shellPending.delete(id);
        let parsed: Record<string, unknown> = {};
        try { parsed = JSON.parse(json) as Record<string, unknown>; } catch { parsed = { ok: false, error: "bad_native_json" }; }
        resolve(parsed);
    };
}

function normalizeShellResult(raw: Record<string, unknown>): InAppBrowserResult {
    if (raw && (raw.ok === false || (typeof raw.error === "string" && raw.error && raw.ok !== true))) {
        return { ok: false, error: String(raw.error || "native_error") };
    }
    return { ok: true, data: raw };
}

async function invokeShell<T = Record<string, unknown>>(
    method: string,
    args?: Record<string, unknown>,
): Promise<InAppBrowserResult<T>> {
    const shell = getShell();
    if (!shell || typeof shell.browserCall !== "function") return { ok: false, error: "not_available" };
    ensureShellReceiver();
    const id = "b" + Date.now().toString(36) + "_" + (++shellSeq);
    return new Promise<InAppBrowserResult<T>>(resolve => {
        const timer = setTimeout(() => {
            shellPending.delete(id);
            resolve({ ok: false, error: "native_timeout" });
        }, 30000);
        shellPending.set(id, (raw: Record<string, unknown>) => {
            clearTimeout(timer);
            resolve(normalizeShellResult(raw) as InAppBrowserResult<T>);
        });
        try {
            shell.browserCall!(method, JSON.stringify(args ?? {}), id);
        } catch (err) {
            clearTimeout(timer);
            shellPending.delete(id);
            resolve({ ok: false, error: err instanceof Error ? err.message : String(err) });
        }
    });
}

/** 是否运行在带内置浏览器的手机 App（APK）里。 */
export function isInAppBrowserAvailable(): boolean {
    return getShell() !== null || getPlugin() !== null;
}

export type InAppBrowserResult<T = Record<string, unknown>> = {
    ok: boolean;
    data?: T;
    error?: string;
};

async function invoke<T = Record<string, unknown>>(
    method: string,
    args?: Record<string, unknown>,
): Promise<InAppBrowserResult<T>> {
    const shell = getShell();
    if (shell) return invokeShell<T>(method, args);
    const plugin = getPlugin();
    if (!plugin || typeof plugin[method] !== "function") {
        return { ok: false, error: "not_available" };
    }
    try {
        const raw = (await plugin[method](args ?? {})) as Record<string, unknown> | undefined;
        return { ok: true, data: (raw ?? {}) as T };
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { ok: false, error: message || "native_error" };
    }
}

/** 打开内置浏览器并加载网址（已打开则直接跳转）。 */
export async function openInAppBrowser(url: string): Promise<InAppBrowserResult<{ ok?: boolean }>> {
    return invoke<{ ok?: boolean }>("open", { url });
}

/** 关闭内置浏览器（回到聊天）。 */
export async function closeInAppBrowser(): Promise<InAppBrowserResult<{ ok?: boolean }>> {
    return invoke<{ ok?: boolean }>("close", {});
}

/** 内置浏览器当前是否打开。 */
export async function inAppBrowserIsOpen(): Promise<boolean> {
    const r = await invoke<{ open?: boolean }>("isOpen", {});
    return r.ok ? Boolean(r.data?.open) : false;
}

export type InAppBrowserNode = {
    ref: string;
    tag: string;
    text?: string;
    aria?: string;
    role?: string;
    type?: string;
    value?: string;
    placeholder?: string;
    clickable?: boolean;
    editable?: boolean;
    img?: string;
    x: number;
    y: number;
    w: number;
    h: number;
};

export type InAppBrowserSnapshot = {
    ok?: boolean;
    url?: string;
    title?: string;
    count?: number;
    nodes?: InAppBrowserNode[];
    error?: string;
};

/** 抓取当前网页快照（可交互元素列表+坐标）。 */
export async function getInAppBrowserSnapshot(): Promise<InAppBrowserResult<InAppBrowserSnapshot>> {
    return invoke<InAppBrowserSnapshot>("snapshot", {});
}

export type InAppBrowserScreenshot = { ok?: boolean; mime?: string; base64?: string; error?: string };

/** 截取内置浏览器当前画面，返回 JPEG data URL。 */
export async function takeInAppBrowserScreenshot(): Promise<InAppBrowserResult<InAppBrowserScreenshot>> {
    return invoke<InAppBrowserScreenshot>("screenshot", {});
}

/** 按快照里的 ref 点击元素。 */
export async function clickInAppBrowser(ref: string): Promise<InAppBrowserResult> {
    return invoke("click", { ref });
}

/** 按快照里的 ref 向输入框输入文字。 */
export async function typeInAppBrowser(ref: string, text: string): Promise<InAppBrowserResult> {
    return invoke("type", { ref, text });
}

/** 在浏览器里打开新网址。 */
export async function navigateInAppBrowser(url: string): Promise<InAppBrowserResult> {
    return invoke("navigate", { url });
}

/** 浏览器后退一页。 */
export async function goInAppBrowserBack(): Promise<InAppBrowserResult> {
    return invoke("back", {});
}

/** 浏览器前进一页。 */
export async function goInAppBrowserForward(): Promise<InAppBrowserResult> {
    return invoke("forward", {});
}

/** 滚动网页：up/down/left/right。 */
export async function scrollInAppBrowser(direction: "up" | "down" | "left" | "right"): Promise<InAppBrowserResult> {
    return invoke("scroll", { direction });
}

/** 在网页里执行一段 JavaScript。 */
export async function evaluateInAppBrowser(js: string): Promise<InAppBrowserResult> {
    return invoke("evaluate", { js });
}

export type InAppBrowserState = { ok?: boolean; url?: string; title?: string; canGoBack?: boolean; canGoForward?: boolean; hasPendingFileChooser?: boolean; dialogs?: string[]; error?: string };

/** 让浏览器打开系统文件选择器选图片/文件（自动点击页面第一个 <input type=file>）。 */
export async function uploadInAppBrowserFile(): Promise<InAppBrowserResult> {
    return invoke("uploadFile", {});
}

export type InAppBrowserWaitResult = { ok: boolean; found?: boolean; waitedMs?: number; error?: string };

/** 等待：可等固定毫秒数，或等某个 CSS 选择器元素出现（用 evaluate 轮询）。 */
export async function waitInAppBrowser(options: { ms?: number; selector?: string }): Promise<InAppBrowserWaitResult> {
    const ms = Math.min(Math.max(Number(options.ms) || 3000, 500), 30000);
    const selector = String(options.selector || "").trim();
    const deadline = Date.now() + ms;
    if (selector) {
        const js = "JSON.stringify({found:!!document.querySelector(" + JSON.stringify(selector) + ")})";
        while (Date.now() < deadline) {
            const r = await evaluateInAppBrowser(js);
            const flat = r.ok ? JSON.stringify(r.data) : "";
            if (r.ok && (r.data?.found === true || /"found":true/.test(flat))) {
                return { ok: true, found: true, waitedMs: ms - Math.max(0, deadline - Date.now()) };
            }
            await sleep(500);
        }
        return { ok: true, found: false, waitedMs: ms };
    }
    await sleep(ms);
    return { ok: true, waitedMs: ms };
}

function sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
}

/** 读取浏览器当前状态（网址/标题/能否前进后退/弹窗记录/文件选择器状态）。 */
export async function getInAppBrowserState(): Promise<InAppBrowserResult<InAppBrowserState>> {
    return invoke<InAppBrowserState>("getState", {});
}
