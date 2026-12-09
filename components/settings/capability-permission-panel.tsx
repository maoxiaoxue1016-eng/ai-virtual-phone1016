"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { loadCharacters } from "@/lib/character-storage";
import {
    getCapabilityStatus,
    setCapabilityStatus,
    resetCapabilityPermissions,
} from "@/lib/capability-permission/engine";
import { loadCapabilityLogs } from "@/lib/capability-permission/storage";
import {
    CAPABILITY_DESCRIPTIONS,
    CAPABILITY_KEYS,
    CAPABILITY_LABELS,
    CAPABILITY_STATUS_LABELS,
    type CapabilityKey,
    type CapabilityLogEntry,
    type CapabilityStatus,
} from "@/lib/capability-permission/types";

type Props = {
    onClose: () => void;
    characterId?: string;
};

function pad2(value: number): string {
    return String(value).padStart(2, "0");
}

function formatTime(iso: string): string {
    try {
        const date = new Date(iso);
        return `${date.getMonth() + 1}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
    } catch {
        return "";
    }
}

const STATUS_COLORS: Record<CapabilityStatus, string> = {
    allow: "#2f9e44",
    deny: "#e03131",
    ask: "#e8590c",
};

type ShizukuUiState = {
    supported: boolean;
    running: boolean;
    granted: boolean;
    ready: boolean;
    old: boolean;
};

function ShizukuCard() {
    const [state, setState] = useState<ShizukuUiState | null>(null);
    const [busy, setBusy] = useState(false);

    const read = useCallback(() => {
        const bridge = (window as unknown as { AndroidShell?: Record<string, unknown> }).AndroidShell;
        if (!bridge || typeof bridge.shizukuStatus !== "function") {
            setState({ supported: false, running: false, granted: false, ready: false, old: false });
            return;
        }
        try {
            const raw = JSON.parse(String((bridge.shizukuStatus as () => string)() || "{}"));
            setState({
                supported: true,
                running: raw.running === true,
                granted: raw.granted === true,
                ready: raw.ready === true,
                old: raw.preV11 === true,
            });
        } catch {
            setState({ supported: true, running: false, granted: false, ready: false, old: false });
        }
    }, []);

    useEffect(() => {
        read();
        const timer = setInterval(read, 3000);
        return () => clearInterval(timer);
    }, [read]);

    const connect = () => {
        const bridge = (window as unknown as { AndroidShell?: Record<string, unknown> }).AndroidShell;
        if (!bridge || typeof bridge.shizukuRequest !== "function") return;
        setBusy(true);
        try {
            const raw = JSON.parse(String((bridge.shizukuRequest as () => string)() || "{}"));
            if (raw.ok !== true && raw.error) alert(raw.error);
        } catch {
            alert("连接 Shizuku 失败，请稍后再试");
        }
        setTimeout(() => {
            setBusy(false);
            read();
        }, 1200);
    };

    if (!state) return null;

    const statusText = !state.supported
        ? "这版小手机还没有 Shizuku 通道，更新 App 后再来"
        : state.ready
            ? "已连接：am / pm / input / settings 这些系统命令可用"
            : state.old
                ? "Shizuku 版本太旧，请更新 Shizuku"
                : state.running
                    ? "Shizuku 在运行，但小手机还没拿到授权"
                    : "Shizuku 服务没在跑：先在手机上打开 Shizuku";

    const dotColor = !state.supported ? "#adb5bd" : state.ready ? "#2f9e44" : state.running ? "#e8590c" : "#e03131";

    return (
        <div style={{ marginTop: 14, padding: 14, borderRadius: 12, border: "1px solid rgba(127,127,127,0.18)", background: "rgba(127,127,127,0.05)" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ width: 8, height: 8, borderRadius: 999, background: dotColor, flex: "0 0 auto" }} />
                <div style={{ fontWeight: 700, fontSize: 14 }}>Shizuku 系统权限</div>
            </div>
            <div style={{ marginTop: 6, fontSize: 12.5, lineHeight: 1.65, opacity: 0.8 }}>{statusText}</div>
            {state.supported && !state.ready ? (
                <button
                    onClick={connect}
                    disabled={busy}
                    style={{ marginTop: 10, padding: "8px 14px", borderRadius: 10, border: "none", background: "#4dabf7", color: "#fff", fontSize: 13, fontWeight: 700, cursor: busy ? "default" : "pointer", opacity: busy ? 0.6 : 1 }}
                >
                    {busy ? "正在请求…" : state.running ? "连接 Shizuku" : "重试"}
                </button>
            ) : null}
        </div>
    );
}

type LinuxUiState = {
    supported: boolean;
    ready: boolean;
    installing: boolean;
    stage: string;
    error: string;
};

function LinuxTerminalCard() {
    const [state, setState] = useState<LinuxUiState | null>(null);
    const [busy, setBusy] = useState(false);
    const [tick, setTick] = useState(0);

    const read = useCallback(() => {
        const bridge = (window as unknown as { AndroidShell?: Record<string, unknown> }).AndroidShell;
        if (!bridge || typeof bridge.linuxStatus !== "function") {
            setState({ supported: false, ready: false, installing: false, stage: "", error: "" });
            return;
        }
        try {
            const raw = JSON.parse(String((bridge.linuxStatus as () => string)() || "{}"));
            setState({
                supported: true,
                ready: raw.ready === true,
                installing: raw.installing === true,
                stage: String(raw.stage || ""),
                error: String(raw.error || ""),
            });
        } catch {
            setState({ supported: true, ready: false, installing: false, stage: "", error: "" });
        }
    }, []);

    useEffect(() => {
        read();
        const timer = setInterval(read, 2000);
        return () => clearInterval(timer);
    }, [read]);

    useEffect(() => {
        if (!state?.installing) return;
        const timer = setInterval(() => setTick(value => value + 1), 1000);
        return () => clearInterval(timer);
    }, [state?.installing]);

    const install = () => {
        const bridge = (window as unknown as { AndroidShell?: Record<string, unknown> }).AndroidShell;
        if (!bridge || typeof bridge.linuxInstall !== "function") return;
        setBusy(true);
        try {
            (bridge.linuxInstall as () => void)();
        } catch {
            alert("启动安装失败，请重试");
        }
        setTimeout(() => {
            setBusy(false);
            read();
        }, 1500);
    };

    if (!state) return null;

    const statusText = !state.supported
        ? "这版小手机没有内置终端，更新 App 后再来"
        : state.ready
            ? "已就绪：python3 / apt / node / ffmpeg / git 都能在本机跑，不经过云端"
            : state.installing
                ? (state.stage || "正在安装 Ubuntu") + "（约 2-3 分钟，先别退出小手机）"
                : state.error
                    ? "上次安装失败：" + state.error
                    : "还没安装。角色第一次用「Linux 终端」会自动装，也可以现在手动装";

    const dotColor = !state.supported ? "#adb5bd" : state.ready ? "#2f9e44" : (state.installing || state.error) ? "#e8590c" : "#adb5bd";

    return (
        <div style={{ marginTop: 10, padding: 14, borderRadius: 12, border: "1px solid rgba(127,127,127,0.18)", background: "rgba(127,127,127,0.05)" }}>
            <style>{"@keyframes fp-linux-slide{0%{transform:translateX(-100%)}100%{transform:translateX(340%)}}"}</style>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ width: 8, height: 8, borderRadius: 999, background: dotColor, flex: "0 0 auto" }} />
                <div style={{ fontWeight: 700, fontSize: 14 }}>Linux 终端（本机 Ubuntu）</div>
                {state.ready ? <span style={{ marginLeft: "auto", fontSize: 11, color: "#2f9e44", fontWeight: 700 }}>就绪</span> : null}
            </div>
            <div style={{ marginTop: 6, fontSize: 12.5, lineHeight: 1.65, opacity: 0.8 }}>{statusText}</div>
            {state.installing ? (
                <div style={{ marginTop: 10 }}>
                    <div style={{ height: 4, borderRadius: 999, background: "rgba(127,127,127,0.18)", overflow: "hidden" }}>
                        <div style={{ width: "30%", height: "100%", borderRadius: 999, background: "#4dabf7", animation: "fp-linux-slide 1.2s ease-in-out infinite" }} />
                    </div>
                    <div style={{ marginTop: 6, fontSize: 11, opacity: 0.55 }}>已等待 {tick} 秒</div>
                </div>
            ) : null}
            {state.supported && !state.ready && !state.installing ? (
                <button
                    onClick={install}
                    disabled={busy}
                    style={{ marginTop: 10, padding: "8px 14px", borderRadius: 10, border: "none", background: "#4dabf7", color: "#fff", fontSize: 13, fontWeight: 700, cursor: busy ? "default" : "pointer", opacity: busy ? 0.6 : 1 }}
                >
                    {busy ? "正在启动…" : state.error ? "重新安装" : "现在安装"}
                </button>
            ) : null}
        </div>
    );
}

export function CapabilityPermissionPanel({ onClose, characterId }: Props) {
    const allCharacters = useMemo(() => loadCharacters(), []);
    const [ownerId, setOwnerId] = useState<string>(characterId ?? "");
    const [statuses, setStatuses] = useState<Partial<Record<CapabilityKey, CapabilityStatus>>>({});
    const [logs, setLogs] = useState<CapabilityLogEntry[]>([]);

    const ownerLabel = ownerId
        ? (allCharacters.find(character => character.id === ownerId)?.name || ownerId)
        : "我（用户）";

    const refresh = useCallback((nextOwner: string) => {
        if (!nextOwner) {
            setStatuses({});
            setLogs([]);
            return;
        }
        const next: Partial<Record<CapabilityKey, CapabilityStatus>> = {};
        for (const key of CAPABILITY_KEYS) {
            next[key] = getCapabilityStatus(nextOwner, key);
        }
        setStatuses(next);
        setLogs(loadCapabilityLogs(nextOwner, 30));
    }, []);

    useEffect(() => {
        refresh(ownerId);
    }, [ownerId, refresh]);

    const switchOwner = (next: string) => {
        setOwnerId(next);
        refresh(next);
    };

    const handleSetStatus = (capability: CapabilityKey, status: CapabilityStatus) => {
        if (!ownerId) return;
        setCapabilityStatus(ownerId, capability, status);
        refresh(ownerId);
    };

    const handleReset = () => {
        if (!ownerId) return;
        if (!confirm(`确定重置「${ownerLabel}」的全部能力授权吗？（恢复为默认「询问」并清空日志）`)) return;
        resetCapabilityPermissions(ownerId);
        refresh(ownerId);
    };

    const handleAllowAllForOwner = () => {
        if (!ownerId) return;
        for (const key of CAPABILITY_KEYS) {
            setCapabilityStatus(ownerId, key, "allow");
        }
        refresh(ownerId);
    };

    const handleAllowAllCharacters = () => {
        if (allCharacters.length === 0) return;
        if (!confirm(`确定将所有角色（${allCharacters.length} 个）的全部能力授权设为「允许」吗？每个角色互相独立，均可随时单独改回。`)) return;
        for (const character of allCharacters) {
            for (const key of CAPABILITY_KEYS) {
                setCapabilityStatus(character.id, key, "allow");
            }
        }
        refresh(ownerId);
    };

    const sectionTitleStyle: React.CSSProperties = {
        fontSize: 13, fontWeight: 700, color: "var(--c-page-text, #2f2a24)", opacity: 0.75,
        margin: "18px 0 8px",
    };

    const LOG_ACTION_LABELS: Record<string, string> = {
        request: "请求",
        grant: "授权",
        deny: "拒绝",
        ask: "设为询问",
        check: "检查",
        reset: "重置",
    };
    const LOG_RESULT_LABELS: Record<string, string> = {
        allow: "允许",
        deny: "拒绝",
        ask: "询问",
        pending: "待授权",
        granted: "已授权",
        denied: "已拒绝",
        reset: "已重置",
    };

    return (
        <div className="absolute inset-0 z-[100] flex flex-col" style={{ background: "var(--c-page-bg, #f7f5f0)", color: "var(--c-page-text, #2f2a24)" }}>
            <header style={{ display: "flex", alignItems: "center", gap: 10, padding: "12px 14px", borderBottom: "1px solid rgba(127,127,127,0.18)", paddingTop: "calc(var(--page-header-safe-top, 48px) + 6px)" }}>
                <button onClick={onClose} aria-label="返回" className="panel-back-btn">‹</button>
                <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 800, fontSize: 17 }}>角色能力授权</div>
                    <div style={{ fontSize: 12, opacity: 0.65 }}>角色连接外部能力的统一授权层</div>
                </div>
            </header>

            <div style={{ flex: 1, overflowY: "auto", padding: "0 14px 24px" }}>
                <ShizukuCard />
                <LinuxTerminalCard />
                <div style={{ ...sectionTitleStyle, marginTop: 14 }}>身份</div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                    <button
                        onClick={() => switchOwner("")}
                        style={{ padding: "8px 12px", borderRadius: 10, border: `1px solid ${ownerId === "" ? "#4dabf7" : "rgba(127,127,127,0.25)"}`, background: ownerId === "" ? "rgba(77,171,247,0.15)" : "rgba(127,127,127,0.06)", cursor: "pointer", fontSize: 13, color: "inherit" }}
                    >
                        我（用户）
                    </button>
                    {allCharacters.map(character => (
                        <button
                            key={character.id}
                            onClick={() => switchOwner(character.id)}
                            style={{ padding: "8px 12px", borderRadius: 10, border: `1px solid ${ownerId === character.id ? "#4dabf7" : "rgba(127,127,127,0.25)"}`, background: ownerId === character.id ? "rgba(77,171,247,0.15)" : "rgba(127,127,127,0.06)", cursor: "pointer", fontSize: 13, color: "inherit" }}
                        >
                            {character.name || character.id}
                        </button>
                    ))}
                </div>

                {!ownerId ? (
                    <div style={{ marginTop: 16, padding: 16, borderRadius: 12, border: "1px solid rgba(127,127,127,0.18)", background: "rgba(127,127,127,0.05)", fontSize: 13, lineHeight: 1.7, opacity: 0.85 }}>
                        能力授权只对「角色」生效。请选择一个角色，为它配置购物、MCP 工具、外部 App、网络、支付等外部能力的授权状态。未授权的角色使用外部能力时会返回「等待用户授权」并被拦截；每个角色的授权完全隔离。
                    </div>
                ) : (
                    <>
                        <div style={{ ...sectionTitleStyle }}>{ownerLabel} 的能力授权</div>
                        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                            {CAPABILITY_KEYS.map(key => {
                                const status = statuses[key] || "ask";
                                return (
                                    <div key={key} style={{ padding: "10px 12px", borderRadius: 10, border: "1px solid rgba(127,127,127,0.15)", background: "rgba(127,127,127,0.04)" }}>
                                        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                                            <span style={{ fontWeight: 700, fontSize: 13 }}>{CAPABILITY_LABELS[key]}</span>
                                            <span style={{ fontSize: 11, padding: "2px 8px", borderRadius: 999, color: STATUS_COLORS[status], background: `${STATUS_COLORS[status]}1f` }}>
                                                {CAPABILITY_STATUS_LABELS[status]}
                                            </span>
                                        </div>
                                        <div style={{ fontSize: 12, opacity: 0.65, marginTop: 3, lineHeight: 1.5 }}>{CAPABILITY_DESCRIPTIONS[key]}</div>
                                        <div style={{ display: "flex", gap: 6, marginTop: 8 }}>
                                            {(Object.keys(CAPABILITY_STATUS_LABELS) as CapabilityStatus[]).map(option => (
                                                <button
                                                    key={option}
                                                    onClick={() => handleSetStatus(key, option)}
                                                    style={{
                                                        padding: "6px 12px", borderRadius: 8, fontSize: 12, cursor: "pointer", color: "inherit",
                                                        border: `1px solid ${status === option ? STATUS_COLORS[option] : "rgba(127,127,127,0.25)"}`,
                                                        background: status === option ? `${STATUS_COLORS[option]}22` : "rgba(127,127,127,0.06)",
                                                        fontWeight: status === option ? 700 : 400,
                                                    }}
                                                >
                                                    {CAPABILITY_STATUS_LABELS[option]}
                                                </button>
                                            ))}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>

                        <div style={{ ...sectionTitleStyle }}>授权日志</div>
                        {logs.length === 0 ? (
                            <div style={{ padding: 14, borderRadius: 12, border: "1px dashed rgba(127,127,127,0.3)", fontSize: 13, opacity: 0.6, textAlign: "center" }}>
                                暂无授权日志
                            </div>
                        ) : (
                            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                                {logs.slice(0, 30).map(entry => (
                                    <div key={entry.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 10px", borderRadius: 10, border: "1px solid rgba(127,127,127,0.15)", background: "rgba(127,127,127,0.04)" }}>
                                        <span style={{ fontSize: 11, padding: "1px 7px", borderRadius: 6, background: "rgba(127,127,127,0.1)" }}>
                                            {CAPABILITY_LABELS[entry.capability]}
                                        </span>
                                        <span style={{ fontSize: 12, fontWeight: 600 }}>{LOG_ACTION_LABELS[entry.action] || entry.action}</span>
                                        <span style={{ fontSize: 11, opacity: 0.7 }}>{LOG_RESULT_LABELS[entry.result] || entry.result}</span>
                                        <span style={{ fontSize: 11, opacity: 0.55, marginLeft: "auto" }}>{formatTime(entry.timestamp)}</span>
                                    </div>
                                ))}
                            </div>
                        )}

                        <div style={{ ...sectionTitleStyle }}>操作</div>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 8 }}>
                            <button
                                onClick={handleAllowAllForOwner}
                                style={{ padding: "10px 14px", borderRadius: 10, border: "1px solid #2f9e44", background: "rgba(47,167,68,0.12)", cursor: "pointer", fontSize: 13, fontWeight: 700, color: "inherit" }}
                            >
                                {ownerLabel} 全部允许
                            </button>
                            <button
                                onClick={handleAllowAllCharacters}
                                style={{ padding: "10px 14px", borderRadius: 10, border: "1px solid #2f9e44", background: "rgba(47,167,68,0.12)", cursor: "pointer", fontSize: 13, fontWeight: 700, color: "inherit" }}
                            >
                                全部角色全部允许（{allCharacters.length}）
                            </button>
                        </div>
                        <button
                            onClick={handleReset}
                            style={{ padding: "10px 14px", borderRadius: 10, border: "1px solid rgba(127,127,127,0.3)", background: "rgba(127,127,127,0.06)", cursor: "pointer", fontSize: 13, color: "inherit" }}
                        >
                            重置全部能力授权
                        </button>
                    </>
                )}
            </div>
        </div>
    );
}