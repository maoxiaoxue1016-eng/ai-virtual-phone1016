"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { loadCharacters } from "@/lib/character-storage";
import {
    getTodayLifeView,
    resetLifeRecords,
    buildDailyLifeSummary,
} from "@/lib/life-simulation/engine";
import {
    loadDailyLifeSummaries,
    loadDailySchedules,
} from "@/lib/life-simulation/storage";
import {
    LIFE_ACTION_EMOJIS,
    LIFE_ACTION_LABELS,
    type DailyLifeSummary,
    type DailySchedule,
    type LifeSimulationAction,
    type LifeSimulationEvent,
} from "@/lib/life-simulation/types";

type Props = {
    onClose: () => void;
    characterId?: string;
};

function pad2(value: number): string {
    return String(value).padStart(2, "0");
}

function todayKey(): string {
    const now = new Date();
    return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}

function nowTimeKey(): string {
    const now = new Date();
    return `${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
}

function minutesOf(timeKey: string): number {
    const match = /^(\d{2}):(\d{2})$/.exec(timeKey);
    if (!match) return 0;
    return Number(match[1]) * 60 + Number(match[2]);
}

function endTimeKey(startTime: string, durationMin: number): string {
    const total = minutesOf(startTime) + durationMin;
    return `${pad2(Math.floor(total / 60) % 24)}:${pad2(total % 60)}`;
}

type ActionStatus = "done" | "now" | "todo";

function actionStatus(action: LifeSimulationAction, now: string): ActionStatus {
    if (action.completed) return "done";
    const start = minutesOf(action.startTime);
    const end = start + action.durationMin;
    const current = minutesOf(now);
    if (current >= start && current < end) return "now";
    return "todo";
}

function formatTime(iso: string): string {
    try {
        const date = new Date(iso);
        return `${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
    } catch {
        return "";
    }
}

const STATUS_STYLE: Record<ActionStatus, { label: string; color: string; background: string }> = {
    done: { label: "已完成", color: "#2f9e44", background: "rgba(47,158,68,0.12)" },
    now: { label: "进行中", color: "#e8590c", background: "rgba(232,89,12,0.12)" },
    todo: { label: "待开始", color: "#868e96", background: "rgba(134,142,150,0.1)" },
};

export function LifeSimulationPanel({ onClose, characterId }: Props) {
    const allCharacters = useMemo(() => loadCharacters(), []);
    const [ownerId, setOwnerId] = useState<string>(characterId ?? "");
    const [loading, setLoading] = useState(false);
    const [schedule, setSchedule] = useState<DailySchedule | null>(null);
    const [events, setEvents] = useState<LifeSimulationEvent[]>([]);
    const [summary, setSummary] = useState<DailyLifeSummary | null>(null);
    const [pastSchedules, setPastSchedules] = useState<DailySchedule[]>([]);
    const [pastSummaries, setPastSummaries] = useState<DailyLifeSummary[]>([]);

    const ownerLabel = ownerId
        ? (allCharacters.find(character => character.id === ownerId)?.name || ownerId)
        : "我（用户）";

    const refresh = useCallback(async (nextOwner: string) => {
        if (!nextOwner) {
            setSchedule(null);
            setEvents([]);
            setSummary(null);
            setPastSchedules([]);
            setPastSummaries([]);
            return;
        }
        setLoading(true);
        try {
            const view = await getTodayLifeView(nextOwner);
            setSchedule(view.schedule);
            setEvents(view.events);
            setSummary(view.summary);
            const key = todayKey();
            setPastSchedules(loadDailySchedules(nextOwner).filter(item => item.date !== key).reverse());
            setPastSummaries(loadDailyLifeSummaries(nextOwner).filter(item => item.date !== key).reverse());
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void refresh(ownerId);
    }, [ownerId, refresh]);

    const switchOwner = (next: string) => {
        setOwnerId(next);
        void refresh(next);
    };

    const handleRegenerateSummary = async () => {
        if (!ownerId) return;
        setLoading(true);
        try {
            await buildDailyLifeSummary(ownerId, todayKey(), new Date(), true);
            await refresh(ownerId);
        } finally {
            setLoading(false);
        }
    };

    const handleReset = () => {
        if (!ownerId) return;
        if (!confirm(`确定重置「${ownerLabel}」的全部生活记录吗？（日程、活动、总结与记忆投影）`)) return;
        resetLifeRecords(ownerId);
        void refresh(ownerId);
    };

    const sectionTitleStyle: React.CSSProperties = {
        fontSize: 13, fontWeight: 700, color: "var(--c-page-text, #2f2a24)", opacity: 0.75,
        margin: "18px 0 8px",
    };

    const chipStyle: React.CSSProperties = {
        fontSize: 11, padding: "2px 8px", borderRadius: 999, background: "rgba(127,127,127,0.1)",
    };

    return (
        <div className="absolute inset-0 z-[100] flex flex-col" style={{ background: "var(--c-page-bg, #f7f5f0)", color: "var(--c-page-text, #2f2a24)" }}>
            <header style={{ display: "flex", alignItems: "center", gap: 10, padding: "12px 14px", borderBottom: "1px solid rgba(127,127,127,0.18)", paddingTop: "calc(var(--page-header-safe-top, 48px) + 6px)" }}>
                <button onClick={onClose} aria-label="返回" className="panel-back-btn">‹</button>
                <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 800, fontSize: 17 }}>角色生活记录</div>
                    <div style={{ fontSize: 12, opacity: 0.65 }}>每日生活轨迹、活动记录与生活总结</div>
                </div>
            </header>

            <div style={{ flex: 1, overflowY: "auto", padding: "0 14px 24px" }}>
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
                        日常生活模拟只对「角色」生效。请选择一个角色查看它今天的生活轨迹：日程按时间自动推进，完成的活动会进入角色生活状态，每天会自动生成生活总结并写入记忆投影接口。
                    </div>
                ) : (
                    <>
                        {loading ? (
                            <div style={{ marginTop: 16, padding: 20, textAlign: "center", fontSize: 13, opacity: 0.6 }}>加载中…</div>
                        ) : (
                            <>
                                <div style={{ ...sectionTitleStyle }}>{ownerLabel} · 今日日程</div>
                                {!schedule || schedule.actions.length === 0 ? (
                                    <EmptyBlock text="今天还没有日程安排" />
                                ) : (
                                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                                        {schedule.actions.map(action => (
                                            <ScheduleRow key={action.id} action={action} now={nowTimeKey()} />
                                        ))}
                                    </div>
                                )}

                                <div style={{ ...sectionTitleStyle }}>今天活动</div>
                                {events.length === 0 ? (
                                    <EmptyBlock text="今天还没有完成的活动（日程会随时间自动推进）" />
                                ) : (
                                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                                        {events.slice(0, 40).map(event => (
                                            <EventRow key={event.id} event={event} />
                                        ))}
                                    </div>
                                )}

                                <div style={{ ...sectionTitleStyle }}>每日总结</div>
                                {summary ? (
                                    <div style={{ padding: 14, borderRadius: 12, border: "1px solid rgba(20,184,166,0.4)", background: "rgba(20,184,166,0.07)" }}>
                                        <div style={{ fontSize: 13, lineHeight: 1.7 }}>{summary.summary}</div>
                                        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 10 }}>
                                            {summary.stats.readingMinutes > 0 && <span style={chipStyle}>📖 阅读 {summary.stats.readingMinutes} 分钟</span>}
                                            {summary.stats.musicCount > 0 && <span style={chipStyle}>🎵 听歌 {summary.stats.musicCount} 首</span>}
                                            {summary.stats.shoppingCount > 0 && <span style={chipStyle}>🛍️ 购物 {summary.stats.shoppingCount} 次</span>}
                                            {summary.stats.workCount > 0 && <span style={chipStyle}>💼 工作 {summary.stats.workCount} 时段</span>}
                                            {summary.stats.studyCount > 0 && <span style={chipStyle}>📚 学习 {summary.stats.studyCount} 时段</span>}
                                            {summary.stats.diaryCount > 0 && <span style={chipStyle}>📔 日记 {summary.stats.diaryCount} 篇</span>}
                                            {summary.stats.socialCount > 0 && <span style={chipStyle}>💬 社交 {summary.stats.socialCount} 次</span>}
                                            {summary.stats.restCount > 0 && <span style={chipStyle}>☕ 休息 {summary.stats.restCount} 次</span>}
                                            {summary.stats.autonomousCount > 0 && <span style={chipStyle}>✨ 自主行动 {summary.stats.autonomousCount} 次</span>}
                                        </div>
                                        <div style={{ marginTop: 8, fontSize: 11, opacity: 0.55 }}>已同步至「{summary.date}」角色记忆投影</div>
                                    </div>
                                ) : (
                                    <EmptyBlock text="总结生成中，请稍候…" />
                                )}
                                <div style={{ marginTop: 10 }}>
                                    <button
                                        onClick={handleRegenerateSummary}
                                        style={{ padding: "9px 14px", borderRadius: 10, border: "1px solid rgba(20,184,166,0.5)", background: "rgba(20,184,166,0.1)", cursor: "pointer", fontSize: 13, color: "inherit" }}
                                    >
                                        重新生成今日总结
                                    </button>
                                </div>

                                <div style={{ ...sectionTitleStyle }}>历史记录</div>
                                {pastSchedules.length === 0 && pastSummaries.length === 0 ? (
                                    <EmptyBlock text="还没有历史生活记录" />
                                ) : (
                                    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                                        {pastSchedules.map(item => {
                                            const doneCount = item.actions.filter(action => action.completed).length;
                                            return (
                                                <div key={item.id} style={{ padding: "10px 12px", borderRadius: 10, border: "1px solid rgba(127,127,127,0.15)", background: "rgba(127,127,127,0.04)" }}>
                                                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                                        <span style={{ fontWeight: 700, fontSize: 13 }}>{item.date}</span>
                                                        <span style={{ fontSize: 11, opacity: 0.6 }}>完成 {doneCount}/{item.actions.length} 项</span>
                                                    </div>
                                                    <div style={{ fontSize: 12, opacity: 0.7, marginTop: 4 }}>
                                                        {item.actions.slice(0, 6).map(action => LIFE_ACTION_LABELS[action.type]).join(" · ")}
                                                        {item.actions.length > 6 ? " …" : ""}
                                                    </div>
                                                </div>
                                            );
                                        })}
                                        {pastSummaries.map(item => (
                                            <div key={item.id} style={{ padding: "10px 12px", borderRadius: 10, border: "1px solid rgba(20,184,166,0.3)", background: "rgba(20,184,166,0.05)" }}>
                                                <div style={{ fontWeight: 700, fontSize: 13 }}>{item.date} 总结</div>
                                                <div style={{ fontSize: 12, opacity: 0.75, marginTop: 4, lineHeight: 1.6 }}>{item.summary}</div>
                                            </div>
                                        ))}
                                    </div>
                                )}

                                <div style={{ ...sectionTitleStyle }}>操作</div>
                                <button
                                    onClick={handleReset}
                                    style={{ padding: "10px 14px", borderRadius: 10, border: "1px solid rgba(127,127,127,0.3)", background: "rgba(127,127,127,0.06)", cursor: "pointer", fontSize: 13, color: "inherit" }}
                                >
                                    重置生活记录
                                </button>
                            </>
                        )}
                    </>
                )}
            </div>
        </div>
    );
}

function EmptyBlock({ text }: { text: string }) {
    return (
        <div style={{ padding: 14, borderRadius: 12, border: "1px dashed rgba(127,127,127,0.3)", fontSize: 13, opacity: 0.6, textAlign: "center" }}>
            {text}
        </div>
    );
}

function ScheduleRow({ action, now }: { action: LifeSimulationAction; now: string }) {
    const status = actionStatus(action, now);
    const statusStyle = STATUS_STYLE[status];
    return (
        <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "9px 12px", borderRadius: 10, border: "1px solid rgba(127,127,127,0.15)", background: status === "now" ? "rgba(232,89,12,0.06)" : "rgba(127,127,127,0.04)" }}>
            <span style={{ fontSize: 16 }}>{LIFE_ACTION_EMOJIS[action.type]}</span>
            <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 13 }}>{action.title}</div>
                <div style={{ fontSize: 11, opacity: 0.6, marginTop: 2 }}>
                    {action.startTime} – {endTimeKey(action.startTime, action.durationMin)} · {action.durationMin} 分钟
                    {action.detail ? ` · ${action.detail}` : ""}
                </div>
            </div>
            <span style={{ fontSize: 11, padding: "3px 8px", borderRadius: 999, color: statusStyle.color, background: statusStyle.background }}>
                {statusStyle.label}
            </span>
        </div>
    );
}

function EventRow({ event }: { event: LifeSimulationEvent }) {
    return (
        <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "9px 12px", borderRadius: 10, border: "1px solid rgba(127,127,127,0.15)", background: "rgba(127,127,127,0.04)" }}>
            <span style={{ fontSize: 16 }}>{LIFE_ACTION_EMOJIS[event.type]}</span>
            <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 13 }}>{event.title}</div>
                {event.detail ? <div style={{ fontSize: 11, opacity: 0.65, marginTop: 2 }}>{event.detail}</div> : null}
            </div>
            <span style={{ fontSize: 11, opacity: 0.55 }}>{formatTime(event.timestamp)}</span>
        </div>
    );
}