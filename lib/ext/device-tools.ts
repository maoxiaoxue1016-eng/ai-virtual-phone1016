// 外挂层：手机控制 + 文件与终端的执行。
//
// 所有真实动作都在安卓壳里（DeviceControlService / FileBridge / ShellRunner），
// 这里只做三件事：找到桥、把参数摆正、把返回整理成角色看得懂的一段话。

import type { ToolCall, ToolExecutionContext, ToolResult } from "@/lib/tool-executor";
import { getInternalCapability } from "@/lib/internal-capability-storage";
import {
    PHONE_CONTROL_CAPABILITY_ID,
    PHONE_FILES_CAPABILITY_ID,
} from "./device-capability";
import { checkCapability } from "@/lib/capability-permission/engine";
import { CAPABILITY_LABELS, type CapabilityKey } from "@/lib/capability-permission/types";
import { runLocalJavaScript, stringifyValue } from "@/lib/local-code-engine";

// ── 原生桥 ───────────────────────────────────────────

type ShellBridge = {
    deviceReady(): boolean;
    deviceOpenSettings(): void;
    deviceSnapshot(limit: number): string;
    deviceClickText(text: string, occurrence: number): string;
    deviceTap(x: number, y: number): string;
    deviceLongPress(x: number, y: number, durationMs: number): string;
    deviceSwipe(x1: number, y1: number, x2: number, y2: number, durationMs: number): string;
    deviceSetText(text: string): string;
    deviceGlobalAction(action: string): string;
    deviceOpenApp(target: string): string;
    deviceScreenshot(): string;
    deviceCurrentPackage(): string;
    fileInfo(): string;
    fileList(path: string): string;
    fileRead(path: string): string;
    fileWrite(path: string, content: string): string;
    fileDelete(path: string): string;
    fileExport(name: string, content: string): string;
    fileSharedReady(): string;
    fileRequestShared(): void;
    shellExec(command: string, timeoutMs: number): string;
    linuxExec(command: string, timeoutMs: number): string;
    linuxStatus(): string;
    linuxInstall(): void;
    shizukuStatus(): string;
    shizukuRequest(): string;
    shizukuExec(command: string, timeoutMs: number): string;
};

function getBridge(): Partial<ShellBridge> | null {
    if (typeof window === "undefined") return null;
    const shell = (window as unknown as { AndroidShell?: Partial<ShellBridge> }).AndroidShell;
    if (!shell || typeof shell.deviceTap !== "function") return null;
    return shell;
}

function hasDevice(): boolean {
    const shell = getBridge();
    return !!shell && typeof shell.deviceTap === "function";
}

function hasFiles(): boolean {
    const shell = getBridge();
    return !!shell && typeof shell.fileWrite === "function";
}

const NOT_IN_APP: ToolResult = {
    name: "手机控制",
    success: false,
    error: "这个能力只在手机 App 里可用（网页版没有原生桥）",
    userNotice: "需要在手机 App 里使用",
};

const NOT_READY_HINT = "手机控制没开：去 系统设置 → 无障碍 → 「小手机·手机控制」打开。可以先调「打开无障碍设置」。";
// ── 硬门槛：挂在「角色能力授权」上 ─────────────────────
// 支付 / 文件 / 外部App 三个开关在【设置 → 角色能力授权】里按角色单独设。
// 默认是「询问」，也就是没批准就一律拦下——角色改不了这个开关，只能请你开。

const AUTH_STEPS: Partial<Record<CapabilityKey, string>> = {
    payment: "设置 → 角色能力授权 → 这个角色 → 支付 → 允许",
    file_access: "设置 → 角色能力授权 → 这个角色 → 文件 → 允许",
    external_app: "设置 → 角色能力授权 → 这个角色 → 外部App → 允许",
};

function requireCapability(
    characterId: string | undefined,
    capability: CapabilityKey,
    actionName: string,
): ToolResult | null {
    const result = checkCapability(characterId, capability);
    if (result.allowed) return null;
    const label = CAPABILITY_LABELS[capability];
    return {
        name: actionName,
        success: false,
        error: `这一步需要你先授权「${label}」才能做。步骤：${AUTH_STEPS[capability] || "设置 → 角色能力授权"}。没授权之前我不会动手。`,
        userNotice: `需要你授权「${label}」，已在设置里等你`,
    };
}

// 屏幕上出现这些字，就当成会花钱的界面，先要「支付」授权
const PAYMENT_WORDS = [
    "支付", "付款", "转账", "红包", "打赏", "充值", "下单", "结算", "免密",
    "收银台", "确认购买", "立即购买", "提交订单", "开通会员", "续费", "购买",
];

function looksLikePayment(parsed: Parsed): boolean {
    const nodes = Array.isArray(parsed.nodes) ? (parsed.nodes as Node[]) : [];
    for (const node of nodes) {
        const haystack = `${node.text || ""}${node.desc || ""}`;
        if (!haystack) continue;
        if (PAYMENT_WORDS.some(word => haystack.includes(word))) return true;
    }
    return false;
}

function paymentGate(
    bridge: Partial<ShellBridge>,
    characterId: string | undefined,
    actionName: string,
): ToolResult | null {
    if (checkCapability(characterId, "payment").allowed) return null;
    const parsed = parse(bridge.deviceSnapshot?.(200) ?? "");
    if (!parsed.ok) return null;
    if (!looksLikePayment(parsed)) return null;
    return requireCapability(characterId, "payment", actionName);
}

// ── 小工具 ───────────────────────────────────────────

type Parsed = { ok: boolean; error?: string } & Record<string, unknown>;

function parse(raw: string): Parsed {
    try {
        const value = JSON.parse(raw || "{}") as Record<string, unknown>;
        return { ok: value.ok === true, ...value } as Parsed;
    } catch {
        return { ok: false, error: "原生返回看不懂" };
    }
}

function str(value: unknown, fallback = ""): string {
    if (typeof value === "string") return value;
    if (value === null || value === undefined) return fallback;
    return String(value);
}

function num(value: unknown, fallback: number): number {
    const parsed = typeof value === "number" ? value : Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
}

function failure(name: string, message: string, notice?: string): ToolResult {
    return { name, success: false, error: message, userNotice: notice };
}

function shellQuote(value: string): string {
    return "'" + value.replace(/'/g, "'\\''") + "'";
}

type ShizukuState = {
    supported: boolean;
    running: boolean;
    granted: boolean;
    ready: boolean;
    old: boolean;
    version: number;
};

function readShizuku(bridge: Partial<ShellBridge>): ShizukuState {
    const base: ShizukuState = {
        supported: typeof bridge.shizukuStatus === "function",
        running: false,
        granted: false,
        ready: false,
        old: false,
        version: 0,
    };
    if (!base.supported) return base;
    const parsed = parse(bridge.shizukuStatus?.() ?? "");
    if (!parsed.ok) return base;
    return {
        supported: true,
        running: parsed.running === true,
        granted: parsed.granted === true,
        ready: parsed.ready === true,
        old: parsed.preV11 === true,
        version: num(parsed.version, 0),
    };
}

function resolveProgramLanguage(rawName: string, rawLanguage: unknown): "sh" | "js" | "py" {
    const language = str(rawLanguage).trim().toLowerCase();
    if (language === "js" || language === "javascript") return "js";
    if (language === "py" || language === "python" || language === "python3") return "py";
    if (language === "sh" || language === "shell" || language === "bash") return "sh";
    const lower = rawName.trim().toLowerCase();
    if (lower.endsWith(".py")) return "py";
    return lower.endsWith(".js") ? "js" : "sh";
}

function normalizeProgramPath(rawName: string, language: "sh" | "js" | "py"): string {
    let name = rawName.trim().replace(/\\/g, "/").replace(/^\.\/+/, "");
    if (!name) name = language === "js" ? "脚本.js" : language === "py" ? "脚本.py" : "脚本.sh";
    if (name.startsWith("/") || name.split("/").includes("..")) {
        throw new Error("程序文件名只能用「程序/xxx」这样的相对路径");
    }
    if (!name.startsWith("程序/")) name = "程序/" + name;
    const extension = language === "js" ? ".js" : language === "py" ? ".py" : ".sh";
    if (!/\.[a-z0-9]+$/i.test(name)) name += extension;
    return name;
}

// 把「查看屏幕」的节点数组整理成紧凑文本，省 token 又好读
type Node = {
    text?: string;
    desc?: string;
    id?: string;
    cls?: string;
    clickable?: boolean;
    editable?: boolean;
    bounds?: string;
};

function renderNodes(payload: Parsed): string {
    const nodes = Array.isArray(payload.nodes) ? (payload.nodes as Node[]) : [];
    const pkg = str(payload.package);
    const lines: string[] = [`当前应用：${pkg || "未知"}　共 ${nodes.length} 个元素`];
    nodes.forEach((node, index) => {
        const label = (node.text && node.text.trim()) || (node.desc && node.desc.trim()) || `(${node.cls || "元素"})`;
        const marks: string[] = [];
        if (node.clickable) marks.push("可点");
        if (node.editable) marks.push("可输入");
        const suffix = marks.length > 0 ? ` [${marks.join("/")}]` : "";
        const bounds = node.bounds ? ` bounds=${node.bounds}` : "";
        lines.push(`[${index}] ${label}${suffix}${bounds}`);
    });
    if (nodes.length === 0) lines.push("（这个界面读不到可识别元素，可能是游戏或受保护界面）");
    return lines.join("\n");
}

// ── 手机控制 ─────────────────────────────────────────

async function runControl(call: ToolCall, bridge: Partial<ShellBridge>, characterId?: string): Promise<ToolResult> {
    if (call.name === "打开无障碍设置") {
        bridge.deviceOpenSettings?.();
        return {
            name: call.name,
            success: true,
            data: "已经跳到系统无障碍设置页。让对方找到「小手机·手机控制」打开，然后回来。",
            userNotice: "请在系统设置里打开「小手机·手机控制」",
        };
    }

    const ready = bridge.deviceReady?.() === true;
    if (!ready) {
        return failure(call.name, NOT_READY_HINT, "手机控制没开，需要先打开无障碍");
    }

    if (call.name === "查看屏幕") {
        const limit = Math.max(5, Math.min(200, Math.round(num(call.args["数量"] ?? call.args.limit, 120))));
        const parsed = parse(bridge.deviceSnapshot?.(limit) ?? "");
        if (!parsed.ok) return failure(call.name, str(parsed.error, "读不到屏幕"));
        return { name: call.name, success: true, data: renderNodes(parsed) };
    }

    if (call.name === "当前应用") {
        const parsed = parse(bridge.deviceCurrentPackage?.() ?? "");
        if (!parsed.ok) return failure(call.name, str(parsed.error, "读不到当前应用"));
        return { name: call.name, success: true, data: `当前应用：${str(parsed.package)}` };
    }

    if (call.name === "按文字点击") {
        const text = str(call.args["文字"] ?? call.args.text).trim();
        if (!text) return failure(call.name, "要点的文字是空的");
        const gate = paymentGate(bridge, characterId, call.name);
        if (gate) return gate;
        const index = Math.round(num(call.args["第几个"] ?? call.args.index, 0));
        const parsed = parse(bridge.deviceClickText?.(text, Math.max(0, index)) ?? "");
        if (!parsed.ok) return failure(call.name, str(parsed.error, "没点成"));
        return { name: call.name, success: true, data: `已点击「${text}」` };
    }

    if (call.name === "按坐标点击") {
        const x = num(call.args.x, NaN);
        const y = num(call.args.y, NaN);
        if (!Number.isFinite(x) || !Number.isFinite(y)) return failure(call.name, "坐标不对");
        const gate = paymentGate(bridge, characterId, call.name);
        if (gate) return gate;
        const parsed = parse(bridge.deviceTap?.(x, y) ?? "");
        if (!parsed.ok) return failure(call.name, str(parsed.error, "没点成"));
        return { name: call.name, success: true, data: `已点击 (${x}, ${y})` };
    }

    if (call.name === "长按") {
        const x = num(call.args.x, NaN);
        const y = num(call.args.y, NaN);
        if (!Number.isFinite(x) || !Number.isFinite(y)) return failure(call.name, "坐标不对");
        const ms = Math.max(100, Math.min(10_000, Math.round(num(call.args["时长"] ?? call.args.duration, 800))));
        const gate = paymentGate(bridge, characterId, call.name);
        if (gate) return gate;
        const parsed = parse(bridge.deviceLongPress?.(x, y, ms) ?? "");
        if (!parsed.ok) return failure(call.name, str(parsed.error, "长按没成"));
        return { name: call.name, success: true, data: `已长按 (${x}, ${y}) ${ms}ms` };
    }

    if (call.name === "滑动") {
        const x1 = num(call.args["起点x"] ?? call.args.x1, NaN);
        const y1 = num(call.args["起点y"] ?? call.args.y1, NaN);
        const x2 = num(call.args["终点x"] ?? call.args.x2, NaN);
        const y2 = num(call.args["终点y"] ?? call.args.y2, NaN);
        if (![x1, y1, x2, y2].every(Number.isFinite)) return failure(call.name, "坐标不对");
        const ms = Math.max(50, Math.min(10_000, Math.round(num(call.args["时长"] ?? call.args.duration, 300))));
        const parsed = parse(bridge.deviceSwipe?.(x1, y1, x2, y2, ms) ?? "");
        if (!parsed.ok) return failure(call.name, str(parsed.error, "滑动没成"));
        return { name: call.name, success: true, data: `已滑动 (${x1},${y1}) → (${x2},${y2}) ${ms}ms` };
    }

    if (call.name === "输入文字") {
        const text = str(call.args["内容"] ?? call.args.text);
        if (!text) return failure(call.name, "要写的内容是空的");
        const parsed = parse(bridge.deviceSetText?.(text) ?? "");
        if (!parsed.ok) return failure(call.name, str(parsed.error, "输入失败"));
        return { name: call.name, success: true, data: `已输入 ${text.length} 个字` };
    }

    if (call.name === "系统按键") {
        const action = str(call.args["按键"] ?? call.args.action).trim();
        if (!action) return failure(call.name, "没说按哪个键");
        const parsed = parse(bridge.deviceGlobalAction?.(action) ?? "");
        if (!parsed.ok) return failure(call.name, str(parsed.error, "按键没成"));
        return { name: call.name, success: true, data: `已按「${action}」` };
    }

    if (call.name === "打开应用") {
        const target = str(call.args["应用"] ?? call.args.app).trim();
        if (!target) return failure(call.name, "要打开哪个应用？");
        const parsed = parse(bridge.deviceOpenApp?.(target) ?? "");
        if (!parsed.ok) return failure(call.name, str(parsed.error, `打不开「${target}」`));
        return { name: call.name, success: true, data: `已打开 ${str(parsed.label, target)}（${str(parsed.package)}）` };
    }

    if (call.name === "截图") {
        const parsed = parse(bridge.deviceScreenshot?.() ?? "");
        if (!parsed.ok) return failure(call.name, str(parsed.error, "截图失败"));
        return { name: call.name, success: true, data: `已截图：${str(parsed.path)}` };
    }

    return failure(call.name, `未知的手机控制动作：${call.name}`);
}

// ── 文件与终端 ───────────────────────────────────────

function cleanPath(raw: unknown): string {
    return str(raw).trim();
}

async function runFiles(call: ToolCall, bridge: Partial<ShellBridge>, characterId?: string): Promise<ToolResult> {
    if (call.name === "存储权限状态") {
        const parsed = parse(bridge.fileSharedReady?.() ?? "");
        if (!parsed.ok) return failure(call.name, str(parsed.error, "查不到权限状态"));
        return parsed.granted === true
            ? { name: call.name, success: true, data: "已有「所有文件访问」权限，可以用 /sdcard/... 这样的绝对路径读写整台手机。" }
            : { name: call.name, success: true, data: "还没有「所有文件访问」权限。只能用相对路径存在小手机自己的目录；需要碰手机其它地方就先调「申请存储权限」。" };
    }

    if (call.name === "申请存储权限") {
        bridge.fileRequestShared?.();
        return {
            name: call.name,
            success: true,
            data: "已经跳到「所有文件访问」授权页。让对方找到「小手机」打开开关，然后回来。",
            userNotice: "请在系统设置里允许「小手机」访问所有文件",
        };
    }
    if (call.name === "文件位置") {
        const parsed = parse(bridge.fileInfo?.() ?? "");
        if (!parsed.ok) return failure(call.name, str(parsed.error, "读不到位置"));
        return { name: call.name, success: true, data: `根目录：${str(parsed.root)}` };
    }

    if (call.name === "列出文件") {
        const path = cleanPath(call.args["路径"] ?? call.args.path);
        if (path.startsWith("/")) {
            const gate = requireCapability(characterId, "file_access", call.name);
            if (gate) return gate;
        }
        const parsed = parse(bridge.fileList?.(path) ?? "");
        if (!parsed.ok) return failure(call.name, str(parsed.error, "列不出来"));
        const items = Array.isArray(parsed.items) ? (parsed.items as Array<{ name: string; dir: boolean; size: number }>) : [];
        if (items.length === 0) return { name: call.name, success: true, data: `${str(parsed.path)}（空目录）` };
        const lines = items.map(item =>
            item.dir ? `📁 ${item.name}/` : `📄 ${item.name}　${item.size} 字节`,
        );
        return { name: call.name, success: true, data: `${str(parsed.path)}\n${lines.join("\n")}` };
    }

    if (call.name === "读取文件") {
        const path = cleanPath(call.args["路径"] ?? call.args.path);
        if (!path) return failure(call.name, "没说读哪个文件");
        if (path.startsWith("/")) {
            const gate = requireCapability(characterId, "file_access", call.name);
            if (gate) return gate;
        }
        const parsed = parse(bridge.fileRead?.(path) ?? "");
        if (!parsed.ok) return failure(call.name, str(parsed.error, "读不出来"));
        return { name: call.name, success: true, data: str(parsed.content) };
    }

    if (call.name === "写入文件") {
        const path = cleanPath(call.args["路径"] ?? call.args.path);
        const content = str(call.args["内容"] ?? call.args.content);
        if (!path) return failure(call.name, "没说写到哪个文件");
        if (path.startsWith("/")) {
            const gate = requireCapability(characterId, "file_access", call.name);
            if (gate) return gate;
        }
        const parsed = parse(bridge.fileWrite?.(path, content) ?? "");
        if (!parsed.ok) return failure(call.name, str(parsed.error, "写不进去"));
        return { name: call.name, success: true, data: `已写入 ${path}（${str(parsed.size)} 字节）` };
    }

    if (call.name === "删除文件") {
        const path = cleanPath(call.args["路径"] ?? call.args.path);
        if (!path) return failure(call.name, "没说删哪个");
        const gate = requireCapability(characterId, "file_access", call.name);
        if (gate) return gate;
        const parsed = parse(bridge.fileDelete?.(path) ?? "");
        if (!parsed.ok) return failure(call.name, str(parsed.error, "删不掉"));
        return { name: call.name, success: true, data: `已删除 ${path}` };
    }

    if (call.name === "导出文件") {
        const name = str(call.args["文件名"] ?? call.args.name).trim();
        const content = str(call.args["内容"] ?? call.args.content);
        if (!name) return failure(call.name, "没说导出成什么名字");
        const gate = requireCapability(characterId, "file_access", call.name);
        if (gate) return gate;
        const parsed = parse(bridge.fileExport?.(name, content) ?? "");
        if (!parsed.ok) return failure(call.name, str(parsed.error, "导出失败"));
        return { name: call.name, success: true, data: `已导出到「下载/小手机/${name}」` };
    }

    if (call.name === "Linux 终端") {
        const command = str(call.args["命令"] ?? call.args.command).trim();
        if (!command) return failure(call.name, "命令是空的");
        if (typeof bridge.linuxExec !== "function") {
            return failure(call.name, "当前安装的小手机还没有内置 Linux，请安装最新版 APK。", "需要更新小手机");
        }
        const gate = requireCapability(characterId, "external_app", call.name);
        if (gate) return gate;
        const timeout = Math.max(1000, Math.min(300_000, Math.round(num(call.args["超时"] ?? call.args.timeout, 60_000))));
        const parsed = parse(bridge.linuxExec(command, timeout) ?? "");
        if (!parsed.ok) return failure(call.name, str(parsed.error, "Linux 命令没跑起来"));
        if (parsed.ready === false) {
            return failure(
                call.name,
                str(parsed.message, "Ubuntu 正在首次安装（约 2-3 分钟），装好后再执行这条命令。"),
                "Ubuntu 首次安装中",
            );
        }
        const code = num(parsed.code, -1);
        const stdout = str(parsed.stdout).trim();
        const stderr = str(parsed.stderr).trim();
        const parts = [`退出码 ${code}`];
        if (stdout) parts.push(`输出：\n${stdout.slice(0, 8000)}`);
        if (stderr) parts.push(`错误输出：\n${stderr.slice(0, 3000)}`);
        if (!stdout && !stderr) parts.push("（没有任何输出）");
        return { name: call.name, success: code === 0, data: parts.join("\n"), error: code === 0 ? undefined : `命令返回 ${code}` };
    }

    if (call.name === "执行命令") {
        const command = str(call.args["命令"] ?? call.args.command).trim();
        if (!command) return failure(call.name, "命令是空的");
        const gate = requireCapability(characterId, "external_app", call.name);
        if (gate) return gate;
        const timeout = Math.max(1000, Math.min(300_000, Math.round(num(call.args["超时"] ?? call.args.timeout, 30_000))));
        const shizuku = readShizuku(bridge);
        let parsed: Parsed;
        let channel: string;
        if (shizuku.ready && typeof bridge.shizukuExec === "function") {
            parsed = parse(bridge.shizukuExec(command, timeout) ?? "");
            channel = "Shizuku（系统权限）";
        } else if (typeof bridge.shellExec === "function") {
            parsed = parse(bridge.shellExec(command, timeout) ?? "");
            channel = "App 权限";
        } else {
            return failure(
                call.name,
                "当前安装的小手机版本只有文件读写，没有终端命令通道，所以只能读文件、不能跑命令。请安装最新版小手机 APK；也可以先改用「写程序并运行」里的 JavaScript 模式。",
                "需要更新小手机才能跑终端命令",
            );
        }
        if (!parsed.ok) {
            let message = str(parsed.error, "命令没跑起来");
            if (/\/data\/(data|user\/0)\//.test(command)) {
                message += "\n\n（说明：安卓的应用私有目录 /data/data、/data/user/0 连 Shizuku 的 shell 用户都读不到，只有 root 可以；这条命令换什么写法都不会通，直接告诉对方拿不到。）";
            }
            if (shizuku.running && !shizuku.granted && /(^|[^a-z])(am|pm|input|settings|wm|cpm|screencap)(\s|$)/i.test(command)) {
                return failure(
                    call.name,
                    message + "\n\n这条是系统级命令，需要先在 设置 → 角色能力授权 → 连接 Shizuku 点一次允许。",
                    "需要授权 Shizuku",
                );
            }
            return failure(call.name, message);
        }
        const code = num(parsed.code, -1);
        const stdout = str(parsed.stdout).trim();
        const stderr = str(parsed.stderr).trim();
        const parts = [`通道：${channel}`, `退出码 ${code}`];
        if (stdout) parts.push(`输出：\n${stdout.slice(0, 6000)}`);
        if (stderr) parts.push(`错误输出：\n${stderr.slice(0, 2000)}`);
        if (!stdout && !stderr) parts.push("（没有任何输出）");
        return { name: call.name, success: code === 0, data: parts.join("\n"), error: code === 0 ? undefined : `命令返回 ${code}` };
    }

    if (call.name === "写程序并运行") {
        const code = str(call.args["代码"] ?? call.args.code);
        if (!code.trim()) return failure(call.name, "程序代码是空的");
        const rawName = str(call.args["文件名"] ?? call.args.name).trim();
        const language = resolveProgramLanguage(rawName, call.args["语言"] ?? call.args.language);
        let relativePath: string;
        try {
            relativePath = normalizeProgramPath(rawName, language);
        } catch (error) {
            return failure(call.name, error instanceof Error ? error.message : String(error));
        }
        const timeout = Math.max(1000, Math.min(120_000, Math.round(num(call.args["超时"] ?? call.args.timeout, 15_000))));
        if (language === "sh") {
            const gate = requireCapability(characterId, "external_app", call.name);
            if (gate) return gate;
        }
        const writeParsed = parse(bridge.fileWrite?.(relativePath, code) ?? "");
        if (!writeParsed.ok) return failure(call.name, str(writeParsed.error, "程序保存失败"));
        const savedPath = str(writeParsed.path, relativePath);

        if (language === "js") {
            const result = await runLocalJavaScript(code, {
                timeoutMs: timeout,
                input: call.args["输入"] ?? call.args.input,
            });
            if (!result.ok) {
                return failure(
                    call.name,
                    `程序已保存：${savedPath}\n运行失败：${result.error || "未知错误"}`,
                    result.timedOut ? "程序已保存，但运行超时" : "程序已保存，但运行失败",
                );
            }
            const text = result.resultText || stringifyValue(result.value, 20_000);
            const logs = result.logs.length > 0 ? "\n\n脚本日志：\n" + result.logs.join("\n") : "";
            return {
                name: call.name,
                success: true,
                data: `已保存并运行：${savedPath}\n结果：\n${text}${logs}`,
            };
        }

        if (language === "py") {
            if (typeof bridge.linuxExec !== "function") {
                return failure(
                    call.name,
                    `程序已保存：${savedPath}\n但当前小手机还没有内置 Linux，不能跑 Python。请安装最新版小手机。`,
                    "需要更新小手机",
                );
            }
            const gate = requireCapability(characterId, "external_app", call.name);
            if (gate) return gate;
            const argsText = str(call.args["参数"] ?? call.args.args).trim();
            const baseName = relativePath.split("/").pop() || "脚本.py";
            const marker = `__PY_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}__`;
            const body = code.replace(/\r\n/g, "\n").replace(/\r/g, "\n").replace(/\n$/, "");
            const command = [
                "mkdir -p /root/程序",
                `cat > ${shellQuote("/root/程序/" + baseName)} <<'${marker}'`,
                body,
                marker,
                "cd /sdcard 2>/dev/null || cd /root",
                `python3 ${shellQuote("/root/程序/" + baseName)}${argsText ? " " + argsText : ""}`,
            ].join("\n");
            const parsed = parse(bridge.linuxExec(command, timeout) ?? "");
            if (!parsed.ok) {
                return failure(call.name, `程序已保存：${savedPath}\n运行失败：${str(parsed.error, "命令没跑起来")}`);
            }
            if (parsed.ready === false) {
                return failure(
                    call.name,
                    `程序已保存：${savedPath}\n${str(parsed.message, "Ubuntu 正在首次安装（约 2-3 分钟），装好后再试。")}`,
                    "Ubuntu 首次安装中",
                );
            }
            const exitCode = num(parsed.code, -1);
            const stdout = str(parsed.stdout).trim();
            const stderr = str(parsed.stderr).trim();
            const parts = [`已保存并运行：${savedPath}（Ubuntu / python3）`, `退出码 ${exitCode}`];
            if (stdout) parts.push(`输出：\n${stdout.slice(0, 6000)}`);
            if (stderr) parts.push(`错误输出：\n${stderr.slice(0, 2000)}`);
            if (!stdout && !stderr) parts.push("（没有任何输出）");
            return {
                name: call.name,
                success: exitCode === 0,
                data: parts.join("\n"),
                error: exitCode === 0 ? undefined : `程序返回 ${exitCode}`,
            };
        }

        if (typeof bridge.shellExec !== "function") {
            return failure(
                call.name,
                `程序已保存：${savedPath}\n但当前安装的小手机没有终端通道，不能运行 sh。请安装最新版小手机；也可以把「语言」改成 js 运行。`,
                "程序已保存，但需要更新小手机才能运行 sh",
            );
        }
        const argsText = str(call.args["参数"] ?? call.args.args).trim();
        const command = `sh ${shellQuote(savedPath)}${argsText ? " " + argsText : ""}`;
        const parsed = parse(bridge.shellExec(command, timeout) ?? "");
        if (!parsed.ok) {
            return failure(call.name, `程序已保存：${savedPath}\n运行失败：${str(parsed.error, "命令没跑起来")}`);
        }
        const exitCode = num(parsed.code, -1);
        const stdout = str(parsed.stdout).trim();
        const stderr = str(parsed.stderr).trim();
        const parts = [`已保存并运行：${savedPath}`, `退出码 ${exitCode}`];
        if (stdout) parts.push(`输出：\n${stdout.slice(0, 6000)}`);
        if (stderr) parts.push(`错误输出：\n${stderr.slice(0, 2000)}`);
        if (!stdout && !stderr) parts.push("（没有任何输出）");
        return {
            name: call.name,
            success: exitCode === 0,
            data: parts.join("\n"),
            error: exitCode === 0 ? undefined : `程序返回 ${exitCode}`,
        };
    }

    return failure(call.name, `未知的文件动作：${call.name}`);
}

// ── 入口 ─────────────────────────────────────────────

export async function executeExtPhoneControlTool(call: ToolCall, context?: ToolExecutionContext): Promise<ToolResult> {
    const capability = getInternalCapability(PHONE_CONTROL_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") {
        return failure(call.name, "手机控制能力未启用", "手机控制能力未启用");
    }
    if (!hasDevice()) return { ...NOT_IN_APP, name: call.name };
    return runControl(call, getBridge()!, context?.characterId);
}

export async function executeExtPhoneFilesTool(call: ToolCall, context?: ToolExecutionContext): Promise<ToolResult> {
    const capability = getInternalCapability(PHONE_FILES_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") {
        return failure(call.name, "文件与终端能力未启用", "文件与终端能力未启用");
    }
    if (!hasFiles()) return { ...NOT_IN_APP, name: call.name };
    return runFiles(call, getBridge()!, context?.characterId);
}

export function isExtPhoneControlToolName(name: string): boolean {
    return name === "查看屏幕"
        || name === "按文字点击"
        || name === "按坐标点击"
        || name === "长按"
        || name === "滑动"
        || name === "输入文字"
        || name === "系统按键"
        || name === "打开应用"
        || name === "截图"
        || name === "当前应用"
        || name === "打开无障碍设置";
}

export function isExtPhoneFilesToolName(name: string): boolean {
    return name === "文件位置"
        || name === "列出文件"
        || name === "读取文件"
        || name === "写入文件"
        || name === "删除文件"
        || name === "导出文件"
        || name === "执行命令"
        || name === "Linux 终端"
        || name === "写程序并运行"
        || name === "存储权限状态"
        || name === "申请存储权限";
}