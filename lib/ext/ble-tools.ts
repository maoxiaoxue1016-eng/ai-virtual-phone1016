// 外挂层：含羞抱春（蓝牙直连）的工具执行。
//
// 壳里只有三个笨能力（连 / 写字节 / 按时间表播放）；这一层负责把
// 「预设」「编排」翻译成字节时间表，并把「必须真连上」这条校验钉死在代码里，
// 免得出现「发了指令但其实没连上还在汇报在动」这种事。

import type { ToolCall, ToolExecutionContext, ToolResult } from "@/lib/tool-executor";
import { getInternalCapability } from "@/lib/internal-capability-storage";
import { BLE_CAPABILITY_ID } from "./ble-capability";

// ── 协议常量（来自 BleCtl.java）────────────────────────

const STOP_VIBRATE = "A098020000";
const SUCK_OFF = "A0880101";
const POWER_OFF = "A280";

/** 强度字节：1..100 的十进制值直接当字节值（100 = 0x64）。 */
function hex2(value: number): string {
    const clamped = Math.max(1, Math.min(100, Math.round(value)));
    const byte = clamped.toString(16).padStart(2, "0");
    return `A09802${byte}${byte}`;
}

type BleStep = { h: string; ms: number };

const PRESET_NAMES: Record<number, string> = {
    1: "一心撩拨", 2: "二弦追悦", 3: "三连暴击", 4: "五指生花", 5: "欣喜涌动",
    6: "心跳如擂", 7: "反复横跳", 8: "摇滚万岁", 9: "蛮牛冲撞", 10: "悸动纷呈",
};

function pulse(times: number, onMs: number, offMs: number): BleStep[] {
    const steps: BleStep[] = [];
    for (let index = 0; index < times; index += 1) {
        steps.push({ h: hex2(100), ms: onMs });
        steps.push({ h: STOP_VIBRATE, ms: offMs });
    }
    return steps;
}

function triWave(lo: number, hi: number, step: number, rounds: number, msPer: number): BleStep[] {
    const steps: BleStep[] = [];
    for (let round = 0; round < rounds; round += 1) {
        for (let value = lo; value <= hi; value += step) steps.push({ h: hex2(value), ms: msPer });
        for (let value = hi - step; value >= lo; value -= step) steps.push({ h: hex2(value), ms: msPer });
    }
    return steps;
}

function sawWave(rounds: number, msPer: number): BleStep[] {
    const steps: BleStep[] = [];
    for (let round = 0; round < rounds; round += 1) {
        let value = 1;
        while (value < 64) {
            steps.push({ h: hex2(value), ms: msPer });
            value += 1 + Math.floor(value / 16);
        }
        steps.push({ h: hex2(100), ms: msPer });
        for (let down = 60; down >= 1; down -= 5) steps.push({ h: hex2(down), ms: msPer });
    }
    return steps;
}

function withTail(steps: BleStep[], tailMs: number): BleStep[] {
    if (steps.length === 0) return steps;
    const copy = steps.slice();
    copy[copy.length - 1] = { ...copy[copy.length - 1], ms: copy[copy.length - 1].ms + tailMs };
    return copy;
}

function buildPreset(id: number): BleStep[] {
    switch (id) {
        case 1: return withTail([{ h: hex2(33), ms: 400 }], 0);
        case 2: return withTail([{ h: hex2(66), ms: 400 }], 0);
        case 3: return withTail([{ h: hex2(100), ms: 400 }], 0);
        case 4: return withTail(pulse(4, 1300, 150), 400);
        case 5: return withTail(triWave(32, 63, 2, 3, 100), 400);
        case 6: return withTail(pulse(20, 150, 450), 400);
        case 7: return withTail(pulse(30, 100, 110), 400);
        case 8: return withTail(pulse(20, 100, 100), 400);
        case 9: return withTail(triWave(10, 63, 2, 2, 80), 400);
        case 10: return withTail(sawWave(2, 90), 400);
        default: return [];
    }
}

/** 把一串步骤撑／压到指定秒数。 */
function fitTo(steps: BleStep[], seconds: number): BleStep[] {
    if (steps.length === 0) return [];
    const target = Math.max(1, Math.round(seconds)) * 1000;
    const out: BleStep[] = [];
    let total = 0;
    while (total < target) {
        for (const step of steps) {
            if (total >= target) break;
            const remain = target - total;
            if (step.ms <= remain) {
                out.push(step);
                total += step.ms;
            } else {
                out.push({ h: step.h, ms: remain });
                total = target;
            }
        }
    }
    return out;
}

// ── 原生桥 ───────────────────────────────────────────

type BleBridge = {
    bleStatus(): string;
    bleConnect(address: string): boolean;
    bleDisconnect(): void;
    bleSend(hex: string): boolean;
    blePlay(stepsJson: string, loopCount: number): boolean;
    bleStopPlay(): void;
    bleHasPermission(): boolean;
};

function getBridge(): BleBridge | null {
    if (typeof window === "undefined") return null;
    const shell = (window as unknown as { AndroidShell?: Partial<BleBridge> }).AndroidShell;
    if (!shell || typeof shell.bleSend !== "function" || typeof shell.bleStatus !== "function") return null;
    return shell as BleBridge;
}

function sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
}

type BleStatus = { connected: boolean; hasCh: boolean; perm: boolean; playing: boolean; address: string; error: string };

function readStatus(bridge: BleBridge): BleStatus {
    try {
        const parsed = JSON.parse(bridge.bleStatus() || "{}") as Partial<BleStatus>;
        return {
            connected: parsed.connected === true,
            hasCh: parsed.hasCh === true,
            perm: parsed.perm === true,
            playing: parsed.playing === true,
            address: String(parsed.address ?? ""),
            error: String(parsed.error ?? ""),
        };
    } catch {
        return { connected: false, hasCh: false, perm: false, playing: false, address: "", error: "状态读取失败" };
    }
}

function statusText(status: BleStatus): string {
    return [
        `connected=${status.connected}`,
        `控制通道=${status.hasCh ? "就绪" : "缺失"}`,
        `播放中=${status.playing}`,
        status.address ? `设备=${status.address}` : "",
        status.error ? `最近错误=${status.error}` : "",
    ].filter(Boolean).join("　");
}

const NOT_IN_APP: ToolResult = {
    name: "含羞抱春",
    success: false,
    error: "这个能力只在手机 App 里可用（网页版没有蓝牙桥）",
    userNotice: "需要在手机 App 里使用",
};

// ── 工具执行 ─────────────────────────────────────────

function numberArg(value: unknown, min: number, max: number, fallback: number): number {
    const parsed = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.max(min, Math.min(max, Math.round(parsed)));
}

function presetFromArgs(args: Record<string, unknown>): number {
    const raw = args["编号"] ?? args.id ?? args.preset;
    const value = typeof raw === "number" ? raw : Number(raw);
    if (!Number.isFinite(value)) return 1;
    return Math.max(1, Math.min(10, Math.round(value)));
}

function parseWaveform(raw: unknown): Array<{ preset: number; seconds: number }> {
    const text = String(raw ?? "").trim();
    if (!text) return [];
    const out: Array<{ preset: number; seconds: number }> = [];
    for (const chunk of text.split(/[,，;；\n]+/)) {
        const match = /^\s*(\d{1,2})\s*[:：]\s*(\d{1,4})\s*$/.exec(chunk);
        if (!match) continue;
        const preset = Math.max(1, Math.min(10, Number(match[1])));
        const seconds = Math.max(1, Math.min(600, Number(match[2])));
        out.push({ preset, seconds });
    }
    return out;
}

export async function executeExtBleTool(call: ToolCall, _context?: ToolExecutionContext): Promise<ToolResult> {
    const capability = getInternalCapability(BLE_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") {
        return { name: call.name, success: false, error: "含羞抱春能力未启用", userNotice: "含羞抱春能力未启用" };
    }

    const bridge = getBridge();
    if (!bridge) return { ...NOT_IN_APP, name: call.name };

    if (call.name === "连接设备") {
        const address = String(call.args["地址"] ?? call.args.address ?? "").trim();
        if (!bridge.bleHasPermission()) {
            bridge.bleConnect(address);
            return {
                name: call.name,
                success: false,
                error: "手机上弹出了蓝牙授权，点允许之后再调一次「连接设备」",
                userNotice: "请在手机上允许蓝牙权限",
            };
        }
        bridge.bleConnect(address);
        for (let attempt = 0; attempt < 20; attempt += 1) {
            await sleep(500);
            const status = readStatus(bridge);
            if (status.connected && status.hasCh) {
                return { name: call.name, success: true, data: `已连上。${statusText(status)}`, userNotice: "已连上设备" };
            }
            if (status.error && !status.connected) break;
        }
        const status = readStatus(bridge);
        return {
            name: call.name,
            success: false,
            error: `没连上。${statusText(status)}`,
            userNotice: "设备没连上",
        };
    }

    if (call.name === "设备状态") {
        const status = readStatus(bridge);
        return {
            name: call.name,
            success: true,
            data: statusText(status),
        };
    }

    // 除连接/状态外，所有动作都要求「真连上」，否则直接失败，不给它自欺的机会
    const current = readStatus(bridge);
    if (!current.connected || !current.hasCh) {
        return {
            name: call.name,
            success: false,
            error: `还没连上，这条指令没有发出去。${statusText(current)}。先调「连接设备」。`,
            userNotice: "设备没连上，指令没发出去",
        };
    }

    if (call.name === "震动强度") {
        const level = numberArg(call.args["强度"] ?? call.args.level, 0, 100, 50);
        if (level <= 0) {
            bridge.bleStopPlay();
            const ok = bridge.bleSend(STOP_VIBRATE);
            return { name: call.name, success: ok, data: ok ? "已停震动" : "停止指令被拒", error: ok ? undefined : "停止失败" };
        }
        const ok = bridge.bleSend(hex2(level));
        return {
            name: call.name,
            success: ok,
            data: ok ? `震动强度 ${level}` : "指令写入失败",
            error: ok ? undefined : "指令写入失败",
        };
    }

    if (call.name === "吮吸") {
        const level = numberArg(call.args["强度"] ?? call.args.level, 0, 100, 50);
        if (level <= 0) {
            bridge.bleStopPlay();
            bridge.bleSend(SUCK_OFF);
            return { name: call.name, success: true, data: "已停止吮吸" };
        }
        const high = Math.max(4, Math.min(64, Math.round((level * 64) / 100)));
        const low = Math.max(1, Math.floor(high / 2));
        const steps: BleStep[] = [
            { h: hex2(high), ms: 90 },
            { h: hex2(low), ms: 90 },
        ];
        const ok = bridge.blePlay(JSON.stringify(steps), 0);
        return {
            name: call.name,
            success: ok,
            data: ok ? `吮吸 ${level}（持续循环，说停才停）` : "启动失败",
            error: ok ? undefined : "启动失败",
        };
    }

    if (call.name === "播放预设") {
        const id = presetFromArgs(call.args);
        const loops = numberArg(call.args["循环次数"] ?? call.args.loop, 0, 999, 0);
        const steps = buildPreset(id);
        if (steps.length === 0) {
            return { name: call.name, success: false, error: `没有第 ${id} 号预设` };
        }
        const ok = bridge.blePlay(JSON.stringify(steps), loops);
        const name = PRESET_NAMES[id] ?? `预设 ${id}`;
        return {
            name: call.name,
            success: ok,
            data: ok ? `正在跑「${name}」${loops > 0 ? `共 ${loops} 遍` : "（一直循环）"}` : "启动失败",
            error: ok ? undefined : "启动失败",
        };
    }

    if (call.name === "播放编排") {
        const entries = parseWaveform(call.args["步骤"] ?? call.args.steps ?? call.args.waveform);
        if (entries.length === 0) {
            return { name: call.name, success: false, error: "步骤格式不对，应形如 2:15,4:20,3:15" };
        }
        const loops = numberArg(call.args["循环次数"] ?? call.args.loop, 0, 999, 0);
        const steps: BleStep[] = [];
        for (const entry of entries) {
            steps.push(...fitTo(buildPreset(entry.preset), entry.seconds));
        }
        const ok = bridge.blePlay(JSON.stringify(steps), loops);
        const total = entries.reduce((sum, entry) => sum + entry.seconds, 0);
        const label = entries.map(entry => `${PRESET_NAMES[entry.preset] ?? entry.preset} ${entry.seconds}s`).join(" → ");
        return {
            name: call.name,
            success: ok,
            data: ok
                ? `编排跑起来了（一轮 ${total} 秒，${loops > 0 ? `共 ${loops} 轮` : "一直循环"}）：${label}`
                : "启动失败",
            error: ok ? undefined : "启动失败",
        };
    }

    if (call.name === "全部停止") {
        bridge.bleStopPlay();
        const stopped = bridge.bleSend(STOP_VIBRATE);
        bridge.bleSend(SUCK_OFF);
        return {
            name: call.name,
            success: true,
            data: stopped ? "全部停止：震动已停、吮吸已关" : "已停播放，但停止指令被拒（可能已断开）",
        };
    }

    if (call.name === "关机") {
        bridge.bleStopPlay();
        bridge.bleSend(POWER_OFF);
        bridge.bleDisconnect();
        return { name: call.name, success: true, data: "已关机并断开连接" };
    }

    if (call.name === "断开设备") {
        bridge.bleDisconnect();
        return { name: call.name, success: true, data: "已断开蓝牙连接（电源没关）" };
    }

    return { name: call.name, success: false, error: `未知的含羞抱春动作：${call.name}` };
}

export function isExtBleToolName(name: string): boolean {
    return name === "连接设备"
        || name === "设备状态"
        || name === "震动强度"
        || name === "吮吸"
        || name === "播放预设"
        || name === "播放编排"
        || name === "全部停止"
        || name === "关机"
        || name === "断开设备";
}