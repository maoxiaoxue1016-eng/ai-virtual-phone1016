"use client";

import { useMemo, useState } from "react";
import { loadCharacters } from "@/lib/character-storage";
import { getVoiceEmotion, setVoiceEmotion, clearVoiceEmotion } from "@/lib/voice-emotion-storage";
import { VOICE_EMOTIONS, VOICE_EMOTION_PARAMS, type VoiceEmotion, type VoiceEmotionState } from "@/lib/voice-emotion-types";

type Props = {
    onClose: () => void;
    /** 初始身份（进入时传入；空 = 用户模式） */
    characterId?: string;
};

const EMOTION_OPTIONS: { value: VoiceEmotion; label: string; hint: string }[] = [
    { value: "neutral", label: "正常", hint: "不调整声音参数" },
    { value: "happy", label: "开心", hint: "语速稍快、音调上扬" },
    { value: "sad", label: "难过", hint: "语速放慢、音调低沉" },
    { value: "angry", label: "生气", hint: "语速加快、严肃风格" },
    { value: "shy", label: "害羞", hint: "语速稍慢、音调略高" },
    { value: "tired", label: "疲惫", hint: "语速明显放慢、平静风格" },
    { value: "excited", label: "兴奋", hint: "语速快、音调高" },
];

const EMOTION_LABELS: Record<VoiceEmotion, string> = {
    neutral: "正常",
    happy: "开心",
    sad: "难过",
    angry: "生气",
    shy: "害羞",
    tired: "疲惫",
    excited: "兴奋",
};

/** 读取现有映射，展示情绪对声音的影响（含 intensity 缩放） */
function describeImpact(state: VoiceEmotionState | null): { lines: string[]; scaledSpeed: string; scaledPitch: string } {
    if (!state || state.emotion === "neutral" || state.enabled === false) {
        return { lines: ["不调整语速与音调，使用当前声音配置"], scaledSpeed: "0%", scaledPitch: "0%" };
    }
    const params = VOICE_EMOTION_PARAMS[state.emotion];
    const intensity = state.intensity ?? 1;
    const speedPct = Math.round(((params?.speedDelta ?? 0) * intensity) * 100);
    const pitchPct = Math.round(((params?.pitchDelta ?? 0) * intensity) * 100);
    const lines: string[] = [];
    lines.push(`语速 ${speedPct > 0 ? "+" : ""}${speedPct}%`);
    lines.push(`音调 ${pitchPct > 0 ? "+" : ""}${pitchPct}%`);
    if (params?.style) lines.push(`风格 ${params.style}`);
    if (params?.emotion) lines.push(`情绪 ${params.emotion}`);
    return { lines, scaledSpeed: `${speedPct}%`, scaledPitch: `${pitchPct}%` };
}

export function VoiceEmotionPanel({ onClose, characterId }: Props) {
    const allCharacters = useMemo(() => loadCharacters(), []);
    // 空字符串 = 用户模式（不读写角色情绪）
    const [ownerId, setOwnerId] = useState<string>(characterId ?? "");
    const [state, setState] = useState<VoiceEmotionState | null>(() => getVoiceEmotion(characterId || undefined));
    const [savedAt, setSavedAt] = useState<string | null>(null);
    const [pickerOpen, setPickerOpen] = useState(false);

    const isUserMode = !ownerId;
    const ownerLabel = ownerId
        ? (allCharacters.find((c) => c.id === ownerId)?.name || ownerId)
        : "我（用户）";

    const loadOwner = (nextOwner: string) => {
        setOwnerId(nextOwner);
        setState(getVoiceEmotion(nextOwner || undefined));
        setSavedAt(null);
    };

    const persist = (next: VoiceEmotionState | null) => {
        if (isUserMode) return;
        setState(next);
        setSavedAt(new Date().toLocaleTimeString());
    };

    const applyEmotion = (emotion: VoiceEmotion) => {
        if (isUserMode) return;
        const next = setVoiceEmotion(ownerId, {
            emotion,
            intensity: state?.intensity ?? 1,
            enabled: true,
        });
        persist(next);
    };

    const updateIntensity = (percent: number) => {
        if (isUserMode) return;
        const clamped = Math.min(100, Math.max(0, percent)) / 100;
        const next = setVoiceEmotion(ownerId, {
            emotion: state?.emotion ?? "neutral",
            intensity: clamped,
            enabled: state?.enabled ?? true,
        });
        persist(next);
    };

    const handleDisable = () => {
        if (isUserMode) return;
        const next = setVoiceEmotion(ownerId, { emotion: state?.emotion ?? "neutral", intensity: state?.intensity ?? 1, enabled: false });
        persist(next);
    };

    const handleEnable = () => {
        if (isUserMode) return;
        const next = setVoiceEmotion(ownerId, { emotion: state?.emotion ?? "neutral", intensity: state?.intensity ?? 1, enabled: true });
        persist(next);
    };

    const handleReset = () => {
        if (isUserMode) return;
        clearVoiceEmotion(ownerId);
        setState(getVoiceEmotion(ownerId));
        setSavedAt("已恢复默认");
    };

    const impact = describeImpact(state);
    const currentEmotion = state && state.emotion !== "neutral" && state.enabled !== false ? state.emotion : null;

    const rowStyle: React.CSSProperties = {
        display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12,
        padding: "12px 14px", borderRadius: 12, border: "1px solid rgba(127,127,127,0.18)",
        background: "rgba(127,127,127,0.06)",
    };

    return (
        <div className="absolute inset-0 z-[100] flex flex-col" style={{ background: "var(--c-page-bg, #f7f5f0)", color: "var(--c-page-text, #2f2a24)" }}>
            <header style={{ display: "flex", alignItems: "center", gap: 12, padding: "14px 16px", borderBottom: "1px solid rgba(127,127,127,0.18)", paddingTop: "calc(var(--page-header-safe-top, 48px) + 6px)" }}>
                <button type="button" onClick={onClose} className="panel-back-btn" aria-label="返回">‹</button>
                <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 16, fontWeight: 800 }}>角色声音状态</div>
                    <div style={{ fontSize: 11, opacity: 0.65 }}>按角色控制语音情绪，自动影响语速与音调</div>
                </div>
                <button
                    type="button"
                    onClick={() => setPickerOpen((open) => !open)}
                    style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "8px 12px", borderRadius: 999, border: "1px solid rgba(127,127,127,0.35)", background: ownerId ? "rgba(80,110,180,0.16)" : "transparent", fontSize: 13, fontWeight: 700, cursor: "pointer", color: "inherit" }}
                >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="8" r="4" /><path d="M4 21c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5" /></svg>
                    <span>{ownerLabel}</span>
                </button>
            </header>

            {pickerOpen && (
                <div style={{ position: "absolute", top: "calc(var(--page-header-safe-top, 48px) + 56px)", right: 16, zIndex: 90, background: "#fff", borderRadius: 14, border: "1px solid rgba(127,127,127,0.25)", boxShadow: "0 14px 34px rgba(0,0,0,0.22)", padding: 8, display: "flex", flexDirection: "column", gap: 4, minWidth: 176 }}>
                    <div style={{ padding: "6px 10px 4px", fontSize: 11, color: "#888", fontWeight: 700 }}>声音身份</div>
                    <button type="button" onClick={() => { loadOwner(""); setPickerOpen(false); }} style={{ width: "100%", textAlign: "left", padding: "8px 10px", borderRadius: 10, border: "none", background: !ownerId ? "rgba(80,110,180,0.14)" : "transparent", fontSize: 13, fontWeight: 700, cursor: "pointer", color: "inherit" }}>
                        我（用户）{!ownerId ? " ✓" : ""}
                    </button>
                    {allCharacters.map((char) => (
                        <button key={char.id} type="button" onClick={() => { loadOwner(char.id); setPickerOpen(false); }} style={{ width: "100%", textAlign: "left", padding: "8px 10px", borderRadius: 10, border: "none", background: ownerId === char.id ? "rgba(80,110,180,0.14)" : "transparent", fontSize: 13, fontWeight: 700, cursor: "pointer", color: "inherit" }}>
                            {char.name}{ownerId === char.id ? " ✓" : ""}
                        </button>
                    ))}
                </div>
            )}

            <div style={{ flex: 1, overflowY: "auto", padding: "14px 16px 24px", display: "flex", flexDirection: "column", gap: 10 }}>
                {isUserMode && (
                    <div style={{ fontSize: 12, lineHeight: 1.6, padding: "10px 12px", borderRadius: 10, background: "rgba(80,110,180,0.10)", border: "1px solid rgba(80,110,180,0.25)", opacity: 0.9 }}>
                        用户模式使用默认声音状态（无情绪叠加）。请选择角色后设置声音情绪；每个角色的情绪独立保存，互不影响。
                    </div>
                )}

                {/* 当前状态 */}
                <div style={rowStyle}>
                    <div>
                        <div style={{ fontSize: 14, fontWeight: 700 }}>当前情绪</div>
                        <div style={{ fontSize: 11, opacity: 0.6 }}>
                            {state ? `${EMOTION_LABELS[state.emotion] ?? state.emotion} · 强度 ${Math.round((state.intensity ?? 1) * 100)}% · ${state.enabled === false ? "已关闭" : "已开启"}` : "默认（无情绪）"}
                        </div>
                    </div>
                    <div style={{ fontSize: 20 }}>{currentEmotion ? EMOTION_LABELS[currentEmotion] : "–"}</div>
                </div>

                {/* 情绪选择 */}
                <div>
                    <div style={{ fontSize: 13, fontWeight: 800, marginBottom: 8 }}>选择情绪</div>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 8 }}>
                        {EMOTION_OPTIONS.map((opt) => (
                            <button
                                key={opt.value}
                                type="button"
                                disabled={isUserMode}
                                onClick={() => applyEmotion(opt.value)}
                                style={{ padding: "10px 4px", borderRadius: 10, border: "1px solid rgba(127,127,127,0.3)", background: !isUserMode && currentEmotion === opt.value ? "rgba(80,110,180,0.9)" : "transparent", color: !isUserMode && currentEmotion === opt.value ? "#fff" : "inherit", fontSize: 13, fontWeight: 700, cursor: isUserMode ? "not-allowed" : "pointer", opacity: isUserMode ? 0.5 : 1 }}
                            >
                                {opt.label}
                            </button>
                        ))}
                    </div>
                    <div style={{ fontSize: 11, opacity: 0.55, marginTop: 6 }}>
                        {currentEmotion ? EMOTION_OPTIONS.find((o) => o.value === currentEmotion)?.hint ?? "" : "点击上方按钮即可为当前角色设置情绪。"}
                    </div>
                </div>

                {/* 强度 */}
                <div style={rowStyle}>
                    <div>
                        <div style={{ fontSize: 14, fontWeight: 700 }}>情绪强度</div>
                        <div style={{ fontSize: 11, opacity: 0.6 }}>影响语速/音调调整幅度（按比例缩放）</div>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                        <input
                            type="range"
                            min={0}
                            max={100}
                            step={5}
                            disabled={isUserMode || !state || state.enabled === false}
                            value={Math.round((state?.intensity ?? 1) * 100)}
                            onChange={(e) => updateIntensity(Number(e.target.value))}
                            style={{ width: 120 }}
                        />
                        <span style={{ fontSize: 13, fontWeight: 700, minWidth: 40, textAlign: "right" }}>{Math.round((state?.intensity ?? 1) * 100)}%</span>
                    </div>
                </div>

                {/* 声音影响预览 */}
                <div style={{ padding: "12px 14px", borderRadius: 12, border: "1px solid rgba(127,127,127,0.18)", background: "rgba(127,127,127,0.06)" }}>
                    <div style={{ fontSize: 13, fontWeight: 800, marginBottom: 6 }}>声音影响预览</div>
                    <div style={{ fontSize: 12, display: "flex", flexWrap: "wrap", gap: "6px 14px", opacity: 0.9 }}>
                        {impact.lines.map((line) => (
                            <span key={line} style={{ padding: "3px 8px", borderRadius: 8, background: "rgba(80,110,180,0.12)", fontWeight: 700 }}>{line}</span>
                        ))}
                    </div>
                    {state && state.emotion !== "neutral" && state.enabled !== false && (
                        <div style={{ fontSize: 11, opacity: 0.55, marginTop: 6 }}>以上为当前强度 {Math.round((state.intensity ?? 1) * 100)}% 下的实际调整幅度。</div>
                    )}
                </div>

                {/* 操作按钮 */}
                <div style={{ display: "flex", gap: 10, marginTop: 6, flexWrap: "wrap" }}>
                    <button type="button" disabled={isUserMode || !state || state.enabled === false} onClick={handleDisable} style={{ flex: 1, minWidth: 120, padding: "11px 0", borderRadius: 12, border: "1px solid rgba(200,90,70,0.4)", background: "transparent", color: "#c85a46", fontSize: 13, fontWeight: 700, cursor: isUserMode ? "not-allowed" : "pointer", opacity: isUserMode ? 0.5 : 1 }}>
                        关闭情绪
                    </button>
                    <button type="button" disabled={isUserMode} onClick={handleEnable} style={{ flex: 1, minWidth: 120, padding: "11px 0", borderRadius: 12, border: "1px solid rgba(80,160,90,0.4)", background: "transparent", color: "#4a9b55", fontSize: 13, fontWeight: 700, cursor: isUserMode ? "not-allowed" : "pointer", opacity: isUserMode ? 0.5 : 1 }}>
                        恢复启用
                    </button>
                    <button type="button" disabled={isUserMode} onClick={handleReset} style={{ flex: 1, minWidth: 120, padding: "11px 0", borderRadius: 12, border: "1px solid rgba(127,127,127,0.3)", background: "transparent", fontSize: 13, fontWeight: 700, cursor: isUserMode ? "not-allowed" : "pointer", opacity: isUserMode ? 0.5 : 1, color: "inherit" }}>
                        恢复默认
                    </button>
                </div>
                {savedAt && (
                    <div style={{ fontSize: 12, opacity: 0.6, textAlign: "center" }}>{savedAt === "已恢复默认" ? "已恢复默认（无情绪叠加）" : `已保存 · ${savedAt}`}</div>
                )}

                {/* 隔离说明 */}
                <div style={{ fontSize: 11, lineHeight: 1.7, opacity: 0.6, padding: "4px 2px" }}>
                    情绪状态按角色独立保存在 ai_phone_voice_emotion_v1_{"{characterId}"}，切换角色后互不影响；无情绪或关闭时回退 Voice Profile / 默认声音。
                </div>
            </div>
        </div>
    );
}

export default VoiceEmotionPanel;