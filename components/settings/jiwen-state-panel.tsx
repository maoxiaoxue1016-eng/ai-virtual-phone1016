"use client";

import { useEffect, useMemo, useState } from "react";
import { loadCharacters } from "@/lib/character-storage";
import { getJiwenState, type JiwenState } from "@/lib/jiwen";
import { deriveJiwenEmotions } from "@/lib/jiwen/emotion-labels";

type Props = {
    onClose: () => void;
    characterId?: string;
};

type JiwenAxisKey = keyof Pick<JiwenState, "connection" | "pride" | "valence" | "arousal" | "immersion">;

const JIWEN_AXES: Array<{ key: JiwenAxisKey; label: string; min: number; max: number; hint: string }> = [
    { key: "connection", label: "想联系", min: 0, max: 1, hint: "越接近 100%，越容易主动找你" },
    { key: "pride", label: "自尊防御", min: -1, max: 1, hint: "正值偏端着/骄傲，负值偏松弛" },
    { key: "valence", label: "愉悦度", min: -1, max: 1, hint: "正值开心，负值低落" },
    { key: "arousal", label: "唤醒度", min: -1, max: 1, hint: "正值躁动/兴奋，负值平静" },
    { key: "immersion", label: "沉浸度", min: 0, max: 1, hint: "越接近 100%，越沉浸于当前活动" },
];

function jiwenAxisProgress(value: number, min: number, max: number): number {
    if (!Number.isFinite(value)) return 0;
    return Math.max(0, Math.min(1, (value - min) / (max - min)));
}

function jiwenAxisDisplay(value: number, min: number, max: number): string {
    if (!Number.isFinite(value)) return "—";
    return min < 0 ? `${value >= 0 ? "+" : ""}${value.toFixed(2)}` : `${Math.round(value * 100)}%`;
}

function deriveJiwenMood(state: JiwenState): string {
    const { valence, arousal } = state;
    if (valence >= 0.35 && arousal >= 0.25) return "兴奋";
    if (valence >= 0.25) return "开心";
    if (valence <= -0.35 && arousal >= 0.25) return "烦躁";
    if (valence <= -0.25) return "低落";
    if (arousal >= 0.35) return "躁动";
    if (arousal <= -0.35) return "平静";
    return "平静/中性";
}

function jiwenUserStatusLabel(status?: string): string {
    switch (status) {
        case "active": return "在线";
        case "busy": return "忙碌";
        case "away": return "离开";
        case "sleeping": return "睡眠中";
        default: return status || "未知";
    }
}

export function JiwenStatePanel({ onClose, characterId }: Props) {
    const allCharacters = useMemo(() => loadCharacters(), []);
    const [ownerId, setOwnerId] = useState<string>(characterId ?? "");
    const [state, setState] = useState<JiwenState | null>(null);
    const [loading, setLoading] = useState(false);

    const ownerLabel = ownerId
        ? (allCharacters.find(character => character.id === ownerId)?.name || ownerId)
        : "我（用户）";

    useEffect(() => {
        if (!ownerId) {
            setState(null);
            setLoading(false);
            return;
        }
        let cancelled = false;
        setLoading(true);
        getJiwenState(ownerId)
            .then(next => {
                if (!cancelled) setState(next);
            })
            .catch(() => {
                if (!cancelled) setState(null);
            })
            .finally(() => {
                if (!cancelled) setLoading(false);
            });
        return () => { cancelled = true; };
    }, [ownerId]);

    const switchOwner = (next: string) => {
        setOwnerId(next);
    };

    const refresh = () => {
        if (!ownerId) return;
        setLoading(true);
        getJiwenState(ownerId)
            .then(next => setState(next))
            .catch(() => setState(null))
            .finally(() => setLoading(false));
    };

    const sectionTitleStyle: React.CSSProperties = {
        fontSize: 13, fontWeight: 700, color: "var(--c-page-text, #2f2a24)", opacity: 0.75,
        margin: "18px 0 8px",
    };

    return (
        <div className="absolute inset-0 z-[100] flex flex-col" style={{ background: "var(--c-page-bg, #f7f5f0)", color: "var(--c-page-text, #2f2a24)" }}>
            <header style={{ display: "flex", alignItems: "center", gap: 10, padding: "12px 14px", borderBottom: "1px solid rgba(127,127,127,0.18)", paddingTop: "calc(var(--page-header-safe-top, 48px) + 6px)" }}>
                <button onClick={onClose} aria-label="返回" className="panel-back-btn">‹</button>
                <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 800, fontSize: 17 }}>积温情绪状态</div>
                    <div style={{ fontSize: 12, opacity: 0.65 }}>角色想联系、自尊、愉悦、唤醒与沉浸的实时变化</div>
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
                        积温状态只对「角色」生效。请选择一个角色，查看它此刻的想联系程度、自尊防御、愉悦度、唤醒度与沉浸度。
                    </div>
                ) : (
                    <>
                        <div style={{ ...sectionTitleStyle }}>{ownerLabel} 当前状态</div>
                        {loading ? (
                            <div style={{ padding: 14, borderRadius: 12, border: "1px dashed rgba(127,127,127,0.3)", fontSize: 13, opacity: 0.6, textAlign: "center" }}>
                                正在读取角色的积温状态…
                            </div>
                        ) : !state ? (
                            <div style={{ padding: 14, borderRadius: 12, border: "1px dashed rgba(127,127,127,0.3)", fontSize: 13, opacity: 0.6, textAlign: "center" }}>
                                暂无积温状态。角色还没有被积温引擎运行过，或当前身份没有可用数据。
                            </div>
                        ) : (
                            <div style={{ padding: "12px 14px", borderRadius: 12, border: "1px solid rgba(127,127,127,0.18)", background: "rgba(127,127,127,0.06)" }}>
                                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, marginBottom: 8 }}>
                                    <div style={{ fontWeight: 700, fontSize: 14 }}>当前最可能情绪：{deriveJiwenMood(state)}</div>
                                    <div style={{ fontSize: 11, opacity: 0.55 }}>{state.userStatus ? `状态 · ${jiwenUserStatusLabel(state.userStatus)}` : ""}</div>
                                </div>
                                <div style={{ fontSize: 12, fontWeight: 700, opacity: 0.7, margin: "2px 0 6px" }}>情绪底色（由五轴换算）</div>
                                <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 10 }}>
                                    {deriveJiwenEmotions(state).map(emotion => (
                                        <span key={emotion.key} style={{ padding: "4px 9px", borderRadius: 999, background: "rgba(123,108,240,0.12)", border: "1px solid rgba(123,108,240,0.28)", fontSize: 12 }}>
                                            {emotion.label} {Math.round(emotion.intensity * 100)}%
                                        </span>
                                    ))}
                                </div>
                                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                                    {JIWEN_AXES.map(axis => {
                                        const value = Number(state[axis.key]);
                                        const progress = jiwenAxisProgress(value, axis.min, axis.max);
                                        const isBipolar = axis.min < 0;
                                        return (
                                            <div key={axis.key}>
                                                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, opacity: 0.75, marginBottom: 3 }}>
                                                    <span>{axis.label}</span>
                                                    <span>{jiwenAxisDisplay(value, axis.min, axis.max)}</span>
                                                </div>
                                                <div style={{ position: "relative", height: 7, borderRadius: 4, background: "rgba(127,127,127,0.16)", overflow: "hidden" }}>
                                                    <div style={{ position: "absolute", top: 0, bottom: 0, width: `${Math.round(progress * 100)}%`, borderRadius: 4, background: "linear-gradient(90deg, #4dabf7, #7b6cf0)" }} />
                                                    {isBipolar && <div style={{ position: "absolute", top: 0, bottom: 0, left: "50%", width: 1, background: "rgba(127,127,127,0.35)" }} />}
                                                </div>
                                                <div style={{ fontSize: 11, opacity: 0.5, marginTop: 3 }}>{axis.hint}</div>
                                            </div>
                                        );
                                    })}
                                </div>
                                {state.lastTick && (
                                    <div style={{ fontSize: 11, opacity: 0.5, marginTop: 8 }}>最近更新：{formatJiwenTime(state.lastTick)}</div>
                                )}
                            </div>
                        )}

                        {ownerId && (
                            <div style={{ marginTop: 10 }}>
                                <button
                                    onClick={refresh}
                                    disabled={loading}
                                    style={{ padding: "10px 14px", borderRadius: 10, border: "1px solid rgba(127,127,127,0.3)", background: "rgba(127,127,127,0.06)", cursor: loading ? "not-allowed" : "pointer", fontSize: 13, color: "inherit", opacity: loading ? 0.6 : 1 }}
                                >
                                    刷新状态
                                </button>
                            </div>
                        )}
                    </>
                )}
            </div>
        </div>
    );
}

function formatJiwenTime(iso: string): string {
    try {
        const date = new Date(iso);
        const pad = (n: number) => String(n).padStart(2, "0");
        return `${date.getMonth() + 1}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
    } catch {
        return "";
    }
}

export default JiwenStatePanel;