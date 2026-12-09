"use client";

import { useEffect, useMemo, useState } from "react";
import { loadCharacters } from "@/lib/character-storage";
import {
    loadAutonomousConfig,
    saveAutonomousConfig,
    resetAutonomousConfig,
    loadAutonomousEvents,
    clearAutonomousEvents,
} from "@/lib/autonomous-engine/autonomous-storage";
import {
    AUTONOMOUS_BEHAVIOR_TYPES,
    AUTONOMOUS_BEHAVIOR_LABELS,
    AUTONOMOUS_BEHAVIOR_DESCRIPTIONS,
    AUTONOMOUS_LEVEL_LABELS,
    AUTONOMOUS_LEVEL_DESCRIPTIONS,
    createDefaultAutonomousConfig,
    type AutonomyLevel,
    type AutonomousBehaviorType,
    type AutonomousEvent,
} from "@/lib/autonomous-engine/types";
import { isCloudAutonomyEnabled, setCloudAutonomyEnabled } from "@/lib/cloud-autonomy/client";
import { isCloudBackupConfigured, loadCloudBackupConfig } from "@/lib/cloud-backup/config";
import {
    createSelfWakeJob,
    countSelfWakesToday,
    DEFAULT_SELF_WAKE_SETTINGS,
    formatWakeTime,
    listPendingSelfWakeJobs,
    loadSelfWakeSettings,
    loadSelfWakePrompt,
    saveSelfWakePrompt,
    parseMinutesOfDay,
    removeSelfWakeJob,
    runSelfWakeJob,
    saveSelfWakeSettings,
    type SelfWakeJob,
    type SelfWakeMode,
    type SelfWakeSettings,
} from "@/lib/autonomous-engine/timed-wake";

type Props = {
    onClose: () => void;
    characterId?: string;
};

const HIGH_RISK_TYPES: AutonomousBehaviorType[] = ["shopping", "food_delivery", "black_market", "tool", "mcp"];

const RESULT_LABELS: Record<AutonomousEvent["result"], string> = {
    success: "成功",
    blocked: "未授权",
    skipped: "跳过",
    failed: "失败",
};

const RESULT_COLORS: Record<AutonomousEvent["result"], string> = {
    success: "#2f9e44",
    blocked: "#e8590c",
    skipped: "#868e96",
    failed: "#e03131",
};

export function AutonomousPanel({ onClose, characterId }: Props) {
    const allCharacters = useMemo(() => loadCharacters(), []);
    const [ownerId, setOwnerId] = useState<string>(characterId ?? "");
    const [config, setConfig] = useState(() => loadAutonomousConfig(ownerId || undefined));
    const [events, setEvents] = useState<AutonomousEvent[]>(() => loadAutonomousEvents(ownerId || "user", 20));
    // ── 定时醒来（外挂层） ─────────────────────────
    const [wakeJobs, setWakeJobs] = useState<SelfWakeJob[]>([]);
    const [wakeTime, setWakeTime] = useState("07:30");
    const [wakeIntent, setWakeIntent] = useState("");
    const [wakeMode, setWakeMode] = useState<SelfWakeMode>("work");
    const [wakeDaily, setWakeDaily] = useState(false);
    const [wakeBusy, setWakeBusy] = useState(false);
    const [wakeSettings, setWakeSettings] = useState<SelfWakeSettings>(() => DEFAULT_SELF_WAKE_SETTINGS);
    const [wakeSystemPrompt, setWakeSystemPrompt] = useState("");
    const [wakeUsed, setWakeUsed] = useState(0);

    const refreshWakes = (id: string) => {
        setWakeJobs(listPendingSelfWakeJobs(id || undefined));
        setWakeUsed(id ? countSelfWakesToday(id) : 0);
    };

    useEffect(() => {
        setWakeSettings(loadSelfWakeSettings());
        setWakeSystemPrompt(ownerId ? loadSelfWakePrompt(ownerId) : "");
        refreshWakes(ownerId);
    }, [ownerId]);

    const handleAddWake = () => {
        if (!ownerId) return;
        const minutes = parseMinutesOfDay(wakeTime);
        if (minutes === null) {
            alert("时间格式不对，写成 07:30 这样");
            return;
        }
        const now = new Date();
        const fire = new Date(now.getFullYear(), now.getMonth(), now.getDate(), Math.floor(minutes / 60), minutes % 60, 0, 0);
        if (fire.getTime() <= Date.now() + 60_000) fire.setDate(fire.getDate() + 1);
        createSelfWakeJob({
            characterId: ownerId,
            fireAt: fire.getTime(),
            mode: wakeMode,
            repeat: wakeDaily ? "daily" : "once",
            intent: wakeIntent.trim(),
            source: "user",
        });
        setWakeIntent("");
        refreshWakes(ownerId);
    };

    const handleRemoveWake = (id: string) => {
        removeSelfWakeJob(id);
        refreshWakes(ownerId);
    };

    const handleWakeNow = () => {
        if (!ownerId || wakeBusy) return;
        setWakeBusy(true);
        void runSelfWakeJob({
            id: "wake_test_" + Date.now(),
            characterId: ownerId,
            createdAt: Date.now(),
            fireAt: Date.now(),
            mode: "work",
            repeat: "once",
            intent: "这是一次测试，你自己决定要不要做点什么。",
            source: "user",
            status: "pending",
            runCount: 0,
        }).then(result => {
            alert(result.detail || "已执行");
        }).catch(error => {
            alert("执行失败：" + (error instanceof Error ? error.message : String(error)));
        }).finally(() => {
            setWakeBusy(false);
            refreshWakes(ownerId);
        });
    };

    const handleSaveWakePrompt = () => {
        if (!ownerId) return;
        saveSelfWakePrompt(ownerId, wakeSystemPrompt);
        alert("已保存。之后每次自主醒来都会带上这段提示。");
    };

    const toggleQuiet = () => {
        const next = { ...wakeSettings, quietEnabled: !wakeSettings.quietEnabled };
        setWakeSettings(next);
        saveSelfWakeSettings(next);
    };

    const ownerLabel = ownerId
        ? (allCharacters.find(c => c.id === ownerId)?.name || ownerId)
        : "我（用户）";

    const reload = (nextOwner: string) => {
        setOwnerId(nextOwner);
        setConfig(loadAutonomousConfig(nextOwner || undefined));
        setEvents(loadAutonomousEvents(nextOwner || "user", 20));
    };

    const handleSwitchOwner = (nextOwner: string) => {
        if (nextOwner === ownerId) return;
        reload(nextOwner);
    };

    const save = (next: typeof config) => {
        if (!next) return;
        saveAutonomousConfig(next);
        setConfig(loadAutonomousConfig(next.characterId));
        // 自主配置变化后重排 APK 系统通知（网页端为 no-op）
        void import("@/lib/push-notifications").then(({ scheduleNextAutonomousNotifications }) => {
            void scheduleNextAutonomousNotifications();
        });
    };

    const toggleEnabled = () => {
        if (!ownerId) return;
        const base = config ?? createDefaultAutonomousConfig(ownerId);
        save({ ...base, enabled: !base.enabled });
    };

    const setLevel = (level: AutonomyLevel) => {
        if (!config) return;
        save({ ...config, level });
    };

    const toggleBehavior = (type: AutonomousBehaviorType) => {
        if (!config) return;
        save({ ...config, behaviors: { ...config.behaviors, [type]: !config.behaviors[type] } });
    };

    const toggleHighRisk = () => {
        if (!config) return;
        save({ ...config, highRiskAuthorized: !config.highRiskAuthorized });
    };

    const handleReset = () => {
        if (!ownerId) return;
        if (!confirm(`确定恢复「${ownerLabel}」的自主行为默认配置吗？`)) return;
        resetAutonomousConfig(ownerId);
        setConfig(loadAutonomousConfig(ownerId));
    };

    const handleClearEvents = () => {
        if (!ownerId) return;
        if (!confirm("确定清空该角色的自主行为记录吗？")) return;
        clearAutonomousEvents(ownerId);
        setEvents([]);
    };

    const handleEnableLife = () => {
        if (!ownerId) return;
        const base = config ?? createDefaultAutonomousConfig(ownerId);
        if (!confirm(
            "开启「" + ownerLabel + "」的完整生活？\n\n将开启：主动聊天、自动日记、音乐、点外卖、逛超市、商城购物、黑市采购、休息睡觉。\n\n均为虚拟消费，扣角色自己的钱包；真实支付仍需单独授权，不会扣真实钱。"
        )) return;
        save({
            ...base,
            enabled: true,
            level: "high",
            highRiskAuthorized: true,
            behaviors: {
                message: true,
                diary: true,
                music: true,
                shopping: true,
                food_delivery: true,
                black_market: true,
                memory: true,
                tool: false,
                mcp: false,
                social: true,
                rest: true,
            },
        });
    };

    const [cloudAutonomy, setCloudAutonomy] = useState<boolean>(() => {
        try { return isCloudAutonomyEnabled(); } catch { return false; }
    });
    const cloudBackupReady = (() => {
        try { return isCloudBackupConfigured(loadCloudBackupConfig()); } catch { return false; }
    })();
    const toggleCloudAutonomy = () => {
        const next = !cloudAutonomy;
        setCloudAutonomy(next);
        setCloudAutonomyEnabled(next);
        if (next) {
            void import("@/lib/cloud-autonomy/client").then(({ syncCloudAutonomySnapshot, runCloudAutonomyTick }) => {
                void syncCloudAutonomySnapshot();
                void runCloudAutonomyTick();
            });
        }
        void import("@/lib/push-notifications").then(({ scheduleNextAutonomousNotifications }) => {
            void scheduleNextAutonomousNotifications();
        });
    };

    const sectionTitleStyle: React.CSSProperties = {
        fontSize: 13, fontWeight: 700, color: "var(--c-page-text, #2f2a24)", opacity: 0.75,
        margin: "18px 0 8px",
    };
    const rowStyle: React.CSSProperties = {
        display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12,
        padding: "12px 14px", borderRadius: 12, border: "1px solid rgba(127,127,127,0.18)",
        background: "rgba(127,127,127,0.06)",
    };

    return (
        <div className="absolute inset-0 z-[100] flex flex-col" style={{ background: "var(--c-page-bg, #f7f5f0)", color: "var(--c-page-text, #2f2a24)" }}>
            <header style={{ display: "flex", alignItems: "center", gap: 10, padding: "12px 14px", borderBottom: "1px solid rgba(127,127,127,0.18)", paddingTop: "calc(var(--page-header-safe-top, 48px) + 6px)" }}>
                <button onClick={onClose} aria-label="返回" className="panel-back-btn">‹</button>
                <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 800, fontSize: 17 }}>角色自主行为</div>
                    <div style={{ fontSize: 12, opacity: 0.65 }}>角色根据时间、情绪、记忆与兴趣自主行动</div>
                </div>
            </header>

            <div style={{ flex: 1, overflowY: "auto", padding: "0 14px 24px" }}>
                {/* 身份切换 */}
                <div style={{ ...sectionTitleStyle, marginTop: 14 }}>身份</div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                    <button
                        onClick={() => handleSwitchOwner("")}
                        style={{ padding: "8px 12px", borderRadius: 10, border: `1px solid ${ownerId === "" ? "#4dabf7" : "rgba(127,127,127,0.25)"}`, background: ownerId === "" ? "rgba(77,171,247,0.15)" : "rgba(127,127,127,0.06)", cursor: "pointer", fontSize: 13, color: "inherit" }}
                    >
                        我（用户）
                    </button>
                    {allCharacters.map(character => (
                        <button
                            key={character.id}
                            onClick={() => handleSwitchOwner(character.id)}
                            style={{ padding: "8px 12px", borderRadius: 10, border: `1px solid ${ownerId === character.id ? "#4dabf7" : "rgba(127,127,127,0.25)"}`, background: ownerId === character.id ? "rgba(77,171,247,0.15)" : "rgba(127,127,127,0.06)", cursor: "pointer", fontSize: 13, color: "inherit" }}
                        >
                            {character.name || character.id}
                        </button>
                    ))}
                </div>

                {!ownerId ? (
                    <div style={{ marginTop: 16, padding: 16, borderRadius: 12, border: "1px solid rgba(127,127,127,0.18)", background: "rgba(127,127,127,0.05)", fontSize: 13, lineHeight: 1.7, opacity: 0.85 }}>
                        自主行为只对「角色」生效。请选择一个角色后配置它的自主行为：开启自主运行、选择自主程度、控制主动聊天 / 自动日记 / 音乐 / 购物 / 点外卖 / 工具 / MCP 等行为。
                    </div>
                ) : (
                    <>
                        {/* 一键开启角色生活 */}
                        <div style={{ marginTop: 4, padding: 16, borderRadius: 14, border: "1px solid rgba(77,171,247,0.4)", background: "linear-gradient(135deg, rgba(77,171,247,0.16), rgba(123,108,240,0.12))" }}>
                            <div style={{ fontWeight: 800, fontSize: 15 }}>✨ 一键开启角色生活</div>
                            <div style={{ fontSize: 12, opacity: 0.82, lineHeight: 1.8, marginTop: 6, whiteSpace: "pre-line" }}>
                                {`开启后，「${ownerLabel}」会像真人一样生活：
· 主动找你聊天、按时写日记、按心情听歌
· 饿了会自己点外卖、逛超市买菜
· 会去商城购物（虚拟商品，扣角色自己的钱包）
· 晚上回家休息、精力低时睡觉
· 也会去黑市采购（虚拟内容）
· 真实支付仍需你单独授权，不会扣真实钱`}
                            </div>
                            <button onClick={handleEnableLife} style={{ marginTop: 12, width: "100%", padding: "12px 14px", borderRadius: 12, border: "none", cursor: "pointer", fontWeight: 800, fontSize: 14, color: "#fff", background: "linear-gradient(135deg, #4dabf7, #7b6cf0)" }}>
                                开启「{ownerLabel}」的完整生活
                            </button>
                        </div>
{/* 总开关 */}
                        <div style={{ ...sectionTitleStyle }}>自主运行</div>
                        <div style={rowStyle}>
                            <div>
                                <div style={{ fontWeight: 700, fontSize: 14 }}>开启「{ownerLabel}」的自主行为</div>
                                <div style={{ fontSize: 12, opacity: 0.6, marginTop: 2 }}>角色可以在后台根据情况主动行动（需保持页面打开）</div>
                            </div>
                            <button
                                onClick={toggleEnabled}
                                style={{ width: 46, height: 26, borderRadius: 13, border: "none", cursor: "pointer", background: config?.enabled ? "#2f9e44" : "rgba(127,127,127,0.3)", position: "relative", flexShrink: 0 }}
                                aria-label={config?.enabled ? "关闭自主行为" : "开启自主行为"}
                            >
                                <span style={{ position: "absolute", top: 3, left: config?.enabled ? 23 : 3, width: 20, height: 20, borderRadius: 10, background: "#fff", transition: "left 0.15s" }} />
                            </button>
                        </div>

                        {config?.enabled && (
                            <>
                                {/* 自主程度 */}
                                <div style={{ ...sectionTitleStyle }}>自主程度</div>
                                <div style={{ display: "flex", gap: 8 }}>
                                    {(Object.keys(AUTONOMOUS_LEVEL_LABELS) as AutonomyLevel[]).map(level => (
                                        <button
                                            key={level}
                                            onClick={() => setLevel(level)}
                                            style={{ flex: 1, padding: "10px 8px", borderRadius: 12, border: `1px solid ${config.level === level ? "#4dabf7" : "rgba(127,127,127,0.25)"}`, background: config.level === level ? "rgba(77,171,247,0.15)" : "rgba(127,127,127,0.06)", cursor: "pointer", color: "inherit" }}
                                        >
                                            <div style={{ fontWeight: 800, fontSize: 15 }}>{AUTONOMOUS_LEVEL_LABELS[level]}</div>
                                            <div style={{ fontSize: 11, opacity: 0.65, marginTop: 3, lineHeight: 1.4 }}>{AUTONOMOUS_LEVEL_DESCRIPTIONS[level]}</div>
                                        </button>
                                    ))}
                                </div>

                                {/* 行为开关 */}
                                <div style={{ ...sectionTitleStyle }}>行为开关</div>
                                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                                    {AUTONOMOUS_BEHAVIOR_TYPES.map(type => {
                                        const highRisk = HIGH_RISK_TYPES.includes(type);
                                        const on = config.behaviors[type];
                                        return (
                                            <div key={type} style={{ ...rowStyle, opacity: highRisk && !config.highRiskAuthorized ? 0.6 : 1 }}>
                                                <div>
                                                    <div style={{ fontWeight: 700, fontSize: 14 }}>
                                                        {AUTONOMOUS_BEHAVIOR_LABELS[type]}
                                                        {highRisk && <span style={{ marginLeft: 6, fontSize: 11, color: "#e8590c", border: "1px solid rgba(232,89,12,0.5)", borderRadius: 6, padding: "1px 6px" }}>高风险</span>}
                                                    </div>
                                                    <div style={{ fontSize: 12, opacity: 0.6, marginTop: 2 }}>{AUTONOMOUS_BEHAVIOR_DESCRIPTIONS[type]}</div>
                                                </div>
                                                <button
                                                    onClick={() => toggleBehavior(type)}
                                                    style={{ width: 46, height: 26, borderRadius: 13, border: "none", cursor: "pointer", background: on ? "#2f9e44" : "rgba(127,127,127,0.3)", position: "relative", flexShrink: 0 }}
                                                    aria-label={`${AUTONOMOUS_BEHAVIOR_LABELS[type]}: ${on ? "开" : "关"}`}
                                                >
                                                    <span style={{ position: "absolute", top: 3, left: on ? 23 : 3, width: 20, height: 20, borderRadius: 10, background: "#fff", transition: "left 0.15s" }} />
                                                </button>
                                            </div>
                                        );
                                    })}
                                </div>

                                {/* 高风险授权 */}
                                <div style={{ ...sectionTitleStyle }}>高风险行为授权</div>
                                <div style={rowStyle}>
                                    <div>
                                        <div style={{ fontWeight: 700, fontSize: 14 }}>允许购物 / 点外卖 / 黑市采购 / 工具 / MCP 行为</div>
                                        <div style={{ fontSize: 12, opacity: 0.6, marginTop: 2, lineHeight: 1.5 }}>
                                            仅「高」自主程度下生效。购物与外卖可对虚拟商品/菜品真实下单，自动扣角色钱包；含真实支付的商品需另行授权 payment 能力。
                                        </div>
                                    </div>
                                    <button
                                        onClick={toggleHighRisk}
                                        style={{ width: 46, height: 26, borderRadius: 13, border: "none", cursor: "pointer", background: config.highRiskAuthorized ? "#e8590c" : "rgba(127,127,127,0.3)", position: "relative", flexShrink: 0 }}
                                        aria-label={config.highRiskAuthorized ? "关闭高风险授权" : "开启高风险授权"}
                                    >
                                        <span style={{ position: "absolute", top: 3, left: config.highRiskAuthorized ? 23 : 3, width: 20, height: 20, borderRadius: 10, background: "#fff", transition: "left 0.15s" }} />
                                    </button>
                                </div>

                                {/* 恢复默认 */}
                                <div style={{ marginTop: 12 }}>
                                    <button
                                        onClick={handleReset}
                                        style={{ padding: "10px 14px", borderRadius: 10, border: "1px solid rgba(127,127,127,0.3)", background: "rgba(127,127,127,0.06)", cursor: "pointer", fontSize: 13, color: "inherit" }}
                                    >
                                        恢复默认配置
                                    </button>
                                </div>
                            </>
                        )}
                    </>
                )}

                {/* 定时醒来（外挂层） */}
                <div style={{ ...sectionTitleStyle, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span>定时醒来</span>
                    {ownerId ? (
                        <span style={{ fontSize: 11, fontWeight: 400, opacity: 0.55 }}>今天已醒 {wakeUsed} 次</span>
                    ) : null}
                </div>
                {!ownerId ? (
                    <div style={{ padding: 14, borderRadius: 12, border: "1px dashed rgba(127,127,127,0.3)", fontSize: 13, opacity: 0.65 }}>
                        先选一个角色，再给它排「几点醒」。
                    </div>
                ) : (
                    <>
                        <div style={{ padding: 14, borderRadius: 12, border: "1px solid rgba(127,127,127,0.18)", background: "rgba(127,127,127,0.06)", display: "flex", flexDirection: "column", gap: 10 }}>
                            <div style={{ fontSize: 12, opacity: 0.72, lineHeight: 1.7 }}>
                                到点它自己醒，醒来自己决定干什么：可能动手做事（写东西、逛网页、跑自己写的工作流），也可能只想跟你说句话，也可能什么都不做。
                            </div>
                            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                                <input
                                    type="time"
                                    value={wakeTime}
                                    onChange={event => setWakeTime(event.target.value)}
                                    style={{ padding: "8px 10px", borderRadius: 10, border: "1px solid rgba(127,127,127,0.3)", background: "rgba(127,127,127,0.05)", color: "inherit", fontSize: 14 }}
                                />
                                <button
                                    onClick={() => setWakeDaily(!wakeDaily)}
                                    style={{ padding: "8px 12px", borderRadius: 10, border: "1px solid " + (wakeDaily ? "#4dabf7" : "rgba(127,127,127,0.3)"), background: wakeDaily ? "rgba(77,171,247,0.15)" : "rgba(127,127,127,0.05)", cursor: "pointer", fontSize: 13, color: "inherit" }}
                                >
                                    {wakeDaily ? "每天" : "只这一次"}
                                </button>
                                {(["work", "message"] as SelfWakeMode[]).map(mode => (
                                    <button
                                        key={mode}
                                        onClick={() => setWakeMode(mode)}
                                        style={{ padding: "8px 12px", borderRadius: 10, border: "1px solid " + (wakeMode === mode ? "#4dabf7" : "rgba(127,127,127,0.3)"), background: wakeMode === mode ? "rgba(77,171,247,0.15)" : "rgba(127,127,127,0.05)", cursor: "pointer", fontSize: 13, color: "inherit" }}
                                    >
                                        {mode === "work" ? "可以动手" : "只想说话"}
                                    </button>
                                ))}
                            </div>
                            <input
                                value={wakeIntent}
                                onChange={event => setWakeIntent(event.target.value)}
                                placeholder="留句便条（可以不写）：醒来想干嘛"
                                style={{ padding: "9px 12px", borderRadius: 10, border: "1px solid rgba(127,127,127,0.3)", background: "rgba(127,127,127,0.05)", color: "inherit", fontSize: 13, width: "100%", boxSizing: "border-box" }}
                            />
                            <div style={{ display: "flex", gap: 8 }}>
                                <button
                                    onClick={handleAddWake}
                                    style={{ flex: 1, padding: "10px 14px", borderRadius: 10, border: "none", cursor: "pointer", fontWeight: 700, fontSize: 14, color: "#fff", background: "linear-gradient(135deg, #4dabf7, #7b6cf0)" }}
                                >
                                    排一个
                                </button>
                                <button
                                    onClick={handleWakeNow}
                                    disabled={wakeBusy}
                                    style={{ padding: "10px 14px", borderRadius: 10, border: "1px solid rgba(127,127,127,0.3)", background: "rgba(127,127,127,0.06)", cursor: wakeBusy ? "default" : "pointer", fontSize: 13, color: "inherit", opacity: wakeBusy ? 0.6 : 1 }}
                                >
                                    {wakeBusy ? "跑着呢…" : "现在试一次"}
                                </button>
                            </div>
                            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                                <div style={{ fontSize: 12, opacity: 0.7 }}>安静时段（23:30–07:00 不醒）</div>
                                <button
                                    onClick={toggleQuiet}
                                    aria-label="安静时段"
                                    style={{ width: 46, height: 26, borderRadius: 13, border: "none", cursor: "pointer", background: wakeSettings.quietEnabled ? "#2f9e44" : "rgba(127,127,127,0.3)", position: "relative", flexShrink: 0 }}
                                >
                                    <span style={{ position: "absolute", top: 3, left: wakeSettings.quietEnabled ? 23 : 3, width: 20, height: 20, borderRadius: 10, background: "#fff", transition: "left 0.15s" }} />
                                </button>
                            </div>
                            <div style={{ borderTop: "1px dashed rgba(127,127,127,0.25)", paddingTop: 10, display: "flex", flexDirection: "column", gap: 8 }}>
                                <div style={{ fontSize: 12, fontWeight: 700, opacity: 0.75 }}>醒来时的系统提示（可选）</div>
                                <div style={{ fontSize: 11, opacity: 0.55, lineHeight: 1.6 }}>
                                    每次自主醒来都会带上这段话，只管这个角色。比如：先想想最近发生过什么再决定要不要说话；别每次都主动找我。
                                </div>
                                <textarea
                                    value={wakeSystemPrompt}
                                    onChange={event => setWakeSystemPrompt(event.target.value)}
                                    placeholder="在这里写每次醒来都要遵守的固定提示，可以不写。"
                                    rows={3}
                                    style={{ padding: "9px 12px", borderRadius: 10, border: "1px solid rgba(127,127,127,0.3)", background: "rgba(127,127,127,0.05)", color: "inherit", fontSize: 13, width: "100%", boxSizing: "border-box", resize: "vertical", lineHeight: 1.6 }}
                                />
                                <button
                                    onClick={handleSaveWakePrompt}
                                    style={{ alignSelf: "flex-start", padding: "8px 14px", borderRadius: 10, border: "1px solid rgba(77,171,247,0.5)", background: "rgba(77,171,247,0.12)", color: "inherit", fontSize: 13, fontWeight: 700, cursor: "pointer" }}
                                >
                                    保存提示
                                </button>
                            </div>
                            <div style={{ fontSize: 11, opacity: 0.5, lineHeight: 1.7 }}>
                                App 开着才会真的醒；关着就等下次打开补跑（12 小时内），超过算错过。
                            </div>
                        </div>

                        {wakeJobs.length > 0 ? (
                            <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 8 }}>
                                {wakeJobs.map(job => (
                                    <div key={job.id} style={{ padding: "10px 12px", borderRadius: 10, border: "1px solid rgba(127,127,127,0.15)", background: "rgba(127,127,127,0.04)", display: "flex", alignItems: "center", gap: 10 }}>
                                        <div style={{ flex: 1, minWidth: 0 }}>
                                            <div style={{ fontSize: 13, fontWeight: 700 }}>
                                                {formatWakeTime(job.fireAt)}
                                                {job.repeat === "daily" ? " · 每天" : ""}
                                                {job.mode === "work" ? " · 可以动手" : " · 只想说话"}
                                            </div>
                                            <div style={{ fontSize: 12, opacity: 0.65, marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                                {job.intent || "没留话，到点自己决定"}
                                            </div>
                                        </div>
                                        <button onClick={() => handleRemoveWake(job.id)} style={{ background: "none", border: "none", cursor: "pointer", fontSize: 12, color: "#e03131", flexShrink: 0 }}>
                                            删掉
                                        </button>
                                    </div>
                                ))}
                            </div>
                        ) : (
                            <div style={{ marginTop: 10, padding: 12, borderRadius: 10, border: "1px dashed rgba(127,127,127,0.25)", fontSize: 12, opacity: 0.55, textAlign: "center" }}>
                                还没有排任何到点醒来的时间
                            </div>
                        )}
                    </>
                )}
                {/* 云端定时（全局） */}
                <div style={{ ...sectionTitleStyle }}>云端定时</div>
                <div style={rowStyle}>
                    <div>
                        <div style={{ fontWeight: 700, fontSize: 14 }}>App 关闭时也继续主动发消息</div>
                        <div style={{ fontSize: 12, opacity: 0.65, marginTop: 3, lineHeight: 1.5 }}>
                            {cloudBackupReady
                                ? "云端每 15 分钟检查一次，角色在你不打开 App 时也会把消息准备好，打开后立即收到。"
                                : "需要先配置云备份（Supabase），角色才能在 App 关闭时云端生成消息。"}
                        </div>
                    </div>
                    <button
                        onClick={toggleCloudAutonomy}
                        aria-pressed={cloudAutonomy}
                        style={{ flexShrink: 0, width: 46, height: 26, borderRadius: 13, border: "none", cursor: "pointer", background: cloudAutonomy ? "linear-gradient(135deg, #4dabf7, #7b6cf0)" : "rgba(127,127,127,0.25)", position: "relative", transition: "background 0.2s" }}
                    >
                        <span style={{ position: "absolute", top: 3, left: cloudAutonomy ? 23 : 3, width: 20, height: 20, borderRadius: 10, background: "#fff", transition: "left 0.2s" }} />
                    </button>
                </div>

                {/* 事件记录 */}
                <div style={{ ...sectionTitleStyle, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span>最近自主行为记录</span>
                    {events.length > 0 && (
                        <button onClick={handleClearEvents} style={{ background: "none", border: "none", cursor: "pointer", fontSize: 12, color: "var(--c-accent, #4dabf7)", padding: 0 }}>清空</button>
                    )}
                </div>
                {events.length === 0 ? (
                    <div style={{ padding: 14, borderRadius: 12, border: "1px dashed rgba(127,127,127,0.3)", fontSize: 13, opacity: 0.6, textAlign: "center" }}>
                        暂无自主行为记录
                    </div>
                ) : (
                    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                        {events.map(event => (
                            <div key={event.id} style={{ padding: "10px 12px", borderRadius: 10, border: "1px solid rgba(127,127,127,0.15)", background: "rgba(127,127,127,0.04)" }}>
                                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                                    <span style={{ fontWeight: 700, fontSize: 13 }}>{AUTONOMOUS_BEHAVIOR_LABELS[event.type]}</span>
                                    <span style={{ fontSize: 11, padding: "1px 7px", borderRadius: 6, background: "rgba(127,127,127,0.1)", color: RESULT_COLORS[event.result] }}>{RESULT_LABELS[event.result]}</span>
                                    <span style={{ fontSize: 11, opacity: 0.55, marginLeft: "auto" }}>{formatTime(event.createdAt)}</span>
                                </div>
                                <div style={{ fontSize: 12, opacity: 0.75, marginTop: 4, lineHeight: 1.5 }}>{event.detail || event.reason}</div>
                            </div>
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
}

function formatTime(iso: string): string {
    try {
        const date = new Date(iso);
        const pad = (n: number) => String(n).padStart(2, "0");
        return `${date.getMonth() + 1}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
    } catch {
        return "";
    }
}
