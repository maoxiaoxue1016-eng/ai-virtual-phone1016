"use client";

import { useMemo, useState } from "react";
import { loadCharacters } from "@/lib/character-storage";
import { Toggle } from "@/components/ui/form";
import {
    getVoiceProfile,
    setVoiceProfile,
    deleteVoiceProfile,
} from "@/lib/voice-profile-storage";
import {
    createDefaultVoiceProfile,
    VOICE_PROFILE_EMOTIONS,
    VOICE_PROFILE_SPEED_MIN,
    VOICE_PROFILE_SPEED_MAX,
    VOICE_PROFILE_PITCH_MIN,
    VOICE_PROFILE_PITCH_MAX,
    type VoiceProfile,
} from "@/lib/voice-profile-types";

type Props = {
    onClose: () => void;
    /** 初始角色（进入时传入；空 = 用户模式） */
    characterId?: string;
};

const PROVIDER_OPTIONS: { value: string; label: string }[] = [
    { value: "", label: "跟随绑定配置" },
    { value: "Minimax", label: "Minimax" },
    { value: "OpenAI", label: "OpenAI" },
];

const EMOTION_OPTIONS: { value: string; label: string }[] = [
    { value: "", label: "无（默认）" },
    ...VOICE_PROFILE_EMOTIONS.map((emotion) => ({ value: emotion, label: emotion })),
];

export function VoiceProfilePanel({ onClose, characterId }: Props) {
    const allCharacters = useMemo(() => loadCharacters(), []);
    // 空字符串 = 用户模式（继续用户默认声音，不配置角色声音）
    const [ownerId, setOwnerId] = useState<string>(characterId ?? "");
    const [draft, setDraft] = useState<VoiceProfile | null>(() => {
        if (!characterId) return null;
        return getVoiceProfile(characterId) ?? createDefaultVoiceProfile(characterId);
    });
    const [savedAt, setSavedAt] = useState<string | null>(null);
    const [pickerOpen, setPickerOpen] = useState(false);

    const ownerLabel = ownerId
        ? (allCharacters.find((c) => c.id === ownerId)?.name || ownerId)
        : "我（用户）";
    const isUserMode = !ownerId;

    const loadOwner = (nextOwner: string) => {
        setOwnerId(nextOwner);
        setDraft(nextOwner ? (getVoiceProfile(nextOwner) ?? createDefaultVoiceProfile(nextOwner)) : null);
        setSavedAt(null);
    };

    const update = (patch: Partial<VoiceProfile>) => {
        setDraft((prev) => {
            if (!prev) return prev;
            return { ...prev, ...patch };
        });
    };

    const handleSave = () => {
        if (!ownerId || !draft) return;
        setVoiceProfile(ownerId, draft);
        setSavedAt(new Date().toLocaleTimeString());
    };

    const handleReset = () => {
        if (!ownerId) return;
        if (!confirm("确认删除该角色的声音配置，恢复为全局默认声音？")) return;
        deleteVoiceProfile(ownerId);
        setDraft(createDefaultVoiceProfile(ownerId));
        setSavedAt("已恢复全局默认");
    };

    const rowStyle: React.CSSProperties = {
        display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12,
        padding: "12px 14px", borderRadius: 12, border: "1px solid rgba(127,127,127,0.18)",
        background: "rgba(127,127,127,0.06)",
    };

    return (
        <div className="absolute inset-0 z-[100] flex flex-col" style={{ background: "var(--c-page-bg, #f7f5f0)", color: "var(--c-page-text, #2f2a24)" }}>
            <header style={{ display: "flex", alignItems: "center", gap: 10, padding: "14px 16px", borderBottom: "1px solid rgba(127,127,127,0.15)" }}>
                <button type="button" onClick={onClose} style={{ padding: "8px 10px", borderRadius: 10, border: "1px solid rgba(127,127,127,0.3)", background: "transparent", fontSize: 13, cursor: "pointer", color: "inherit" }}>‹ 返回</button>
                <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 16, fontWeight: 800 }}>角色声音</div>
                    <div style={{ fontSize: 11, opacity: 0.6 }}>每个角色独立的声音输出配置（TTS Voice Profile）</div>
                </div>
            </header>

            <div style={{ flex: 1, overflowY: "auto", padding: "14px 16px", display: "flex", flexDirection: "column", gap: 12 }}>
                {/* 身份切换 */}
                <div style={rowStyle}>
                    <div>
                        <div style={{ fontSize: 14, fontWeight: 700 }}>当前身份</div>
                        <div style={{ fontSize: 11, opacity: 0.6 }}>{ownerLabel}</div>
                    </div>
                    <div style={{ position: "relative" }}>
                        <button type="button" onClick={() => setPickerOpen(v => !v)} style={{ padding: "8px 14px", borderRadius: 10, border: "1px solid rgba(80,110,180,0.4)", background: "rgba(80,110,180,0.12)", fontSize: 13, fontWeight: 700, cursor: "pointer", color: "inherit" }}>
                            {ownerLabel} ▾
                        </button>
                        {pickerOpen && (
                            <div style={{ position: "absolute", right: 0, top: "calc(100% + 6px)", minWidth: 180, maxHeight: 280, overflowY: "auto", borderRadius: 12, border: "1px solid rgba(127,127,127,0.25)", background: "var(--c-card-bg, #fff)", boxShadow: "0 8px 24px rgba(0,0,0,0.18)", zIndex: 20, padding: 6 }}>
                                <div
                                    role="button"
                                    onClick={() => { loadOwner(""); setPickerOpen(false); }}
                                    style={{ padding: "9px 12px", borderRadius: 8, fontSize: 13, cursor: "pointer", fontWeight: ownerId === "" ? 800 : 500, opacity: ownerId === "" ? 1 : 0.75 }}
                                >
                                    我（用户）
                                </div>
                                {allCharacters.map((c) => (
                                    <div
                                        key={c.id}
                                        role="button"
                                        onClick={() => { loadOwner(c.id); setPickerOpen(false); }}
                                        style={{ padding: "9px 12px", borderRadius: 8, fontSize: 13, cursor: "pointer", fontWeight: ownerId === c.id ? 800 : 500, opacity: ownerId === c.id ? 1 : 0.75 }}
                                    >
                                        {c.name}
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                </div>

                {isUserMode ? (
                    <div style={{ padding: "18px 16px", borderRadius: 12, border: "1px solid rgba(127,127,127,0.18)", background: "rgba(127,127,127,0.06)", fontSize: 13, lineHeight: 1.7, opacity: 0.85 }}>
                        当前为用户模式：继续使用全局默认声音（旧逻辑不变）。<br />
                        请选择上方角色，为角色配置独立的声音 ID、语速、音调、情绪与风格。
                    </div>
                ) : draft ? (
                    <>
                        {/* 启用开关 */}
                        <div style={rowStyle}>
                            <div>
                                <div style={{ fontSize: 14, fontWeight: 700 }}>启用角色声音</div>
                                <div style={{ fontSize: 11, opacity: 0.6 }}>关闭时该角色使用全局默认声音</div>
                            </div>
                            <Toggle checked={draft.enabled} onChange={(next) => update({ enabled: next })} />
                        </div>

                        {/* Provider */}
                        <div style={rowStyle}>
                            <div>
                                <div style={{ fontSize: 14, fontWeight: 700 }}>语音提供方</div>
                                <div style={{ fontSize: 11, opacity: 0.6 }}>角色指定 provider；留空跟随绑定配置</div>
                            </div>
                            <select
                                value={draft.provider ?? ""}
                                onChange={(e) => update({ provider: e.target.value || undefined })}
                                style={{ padding: "8px 10px", borderRadius: 10, border: "1px solid rgba(127,127,127,0.3)", background: "transparent", fontSize: 13, color: "inherit", maxWidth: 160 }}
                            >
                                {PROVIDER_OPTIONS.map((opt) => (
                                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                                ))}
                            </select>
                        </div>

                        {/* 声音 ID */}
                        <div style={rowStyle}>
                            <div>
                                <div style={{ fontSize: 14, fontWeight: 700 }}>声音 ID</div>
                                <div style={{ fontSize: 11, opacity: 0.6 }}>覆盖 API 配置的默认音色（voiceId）</div>
                            </div>
                            <input
                                value={draft.voiceId ?? ""}
                                onChange={(e) => update({ voiceId: e.target.value || undefined })}
                                placeholder="留空使用默认音色"
                                style={{ padding: "8px 10px", borderRadius: 10, border: "1px solid rgba(127,127,127,0.3)", background: "transparent", fontSize: 13, color: "inherit", width: 170, textAlign: "right" }}
                            />
                        </div>

                        {/* 语速 */}
                        <div style={{ ...rowStyle, flexDirection: "column", alignItems: "stretch", gap: 8 }}>
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                                <div>
                                    <div style={{ fontSize: 14, fontWeight: 700 }}>语速</div>
                                    <div style={{ fontSize: 11, opacity: 0.6 }}>0.5（慢）~ 2.0（快），默认 1.0</div>
                                </div>
                                <span style={{ fontSize: 13, fontWeight: 800 }}>{Number(draft.speed ?? 1).toFixed(2)}x</span>
                            </div>
                            <input
                                type="range"
                                min={VOICE_PROFILE_SPEED_MIN}
                                max={VOICE_PROFILE_SPEED_MAX}
                                step={0.05}
                                value={draft.speed ?? 1}
                                onChange={(e) => update({ speed: Number(e.target.value) })}
                                style={{ width: "100%" }}
                            />
                        </div>

                        {/* 音调 */}
                        <div style={{ ...rowStyle, flexDirection: "column", alignItems: "stretch", gap: 8 }}>
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                                <div>
                                    <div style={{ fontSize: 14, fontWeight: 700 }}>音调</div>
                                    <div style={{ fontSize: 11, opacity: 0.6 }}>Minimax 生效：-12 ~ 12，默认 0</div>
                                </div>
                                <span style={{ fontSize: 13, fontWeight: 800 }}>{Math.round(draft.pitch ?? 0)}</span>
                            </div>
                            <input
                                type="range"
                                min={VOICE_PROFILE_PITCH_MIN}
                                max={VOICE_PROFILE_PITCH_MAX}
                                step={1}
                                value={draft.pitch ?? 0}
                                onChange={(e) => update({ pitch: Number(e.target.value) })}
                                style={{ width: "100%" }}
                            />
                        </div>

                        {/* 情绪 */}
                        <div style={rowStyle}>
                            <div>
                                <div style={{ fontSize: 14, fontWeight: 700 }}>情绪</div>
                                <div style={{ fontSize: 11, opacity: 0.6 }}>Minimax 生效：happy / sad / calm ...</div>
                            </div>
                            <select
                                value={draft.emotion ?? ""}
                                onChange={(e) => update({ emotion: e.target.value || undefined })}
                                style={{ padding: "8px 10px", borderRadius: 10, border: "1px solid rgba(127,127,127,0.3)", background: "transparent", fontSize: 13, color: "inherit", maxWidth: 180 }}
                            >
                                {EMOTION_OPTIONS.map((opt) => (
                                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                                ))}
                            </select>
                        </div>

                        {/* 风格 */}
                        <div style={rowStyle}>
                            <div>
                                <div style={{ fontSize: 14, fontWeight: 700 }}>语音风格</div>
                                <div style={{ fontSize: 11, opacity: 0.6 }}>Minimax style 参数（可选）</div>
                            </div>
                            <input
                                value={draft.style ?? ""}
                                onChange={(e) => update({ style: e.target.value || undefined })}
                                placeholder="留空不设置"
                                style={{ padding: "8px 10px", borderRadius: 10, border: "1px solid rgba(127,127,127,0.3)", background: "transparent", fontSize: 13, color: "inherit", width: 150, textAlign: "right" }}
                            />
                        </div>

                        {/* 操作按钮 */}
                        <div style={{ display: "flex", gap: 10, marginTop: 6 }}>
                            <button type="button" onClick={handleSave} style={{ flex: 1, padding: "12px 0", borderRadius: 12, border: "none", background: "rgba(80,110,180,0.9)", color: "#fff", fontSize: 14, fontWeight: 800, cursor: "pointer" }}>
                                保存声音配置
                            </button>
                            <button type="button" onClick={handleReset} style={{ padding: "12px 18px", borderRadius: 12, border: "1px solid rgba(200,90,70,0.4)", background: "transparent", color: "#c85a46", fontSize: 13, fontWeight: 700, cursor: "pointer" }}>
                                恢复全局默认
                            </button>
                        </div>
                        {savedAt && (
                            <div style={{ fontSize: 12, opacity: 0.6, textAlign: "center" }}>
                                {savedAt === "已恢复全局默认" ? "已恢复全局默认（删除该角色声音配置）" : `已保存 · ${savedAt}`}
                            </div>
                        )}
                    </>
                ) : null}
            </div>
        </div>
    );
}

export default VoiceProfilePanel;
