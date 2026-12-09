"use client";

import { useMemo, useState } from "react";
import { loadCharacters } from "@/lib/character-storage";
import { Toggle } from "@/components/ui/form";
import {
    getCharacterPermissions,
    setCharacterPermissions,
    resetCharacterPermissions,
    requestPermission,
    checkPermission,
    loadPermissionLogs,
} from "@/lib/permission-storage";
import { hasNativeRecorder, startNativeRecording } from "@/lib/native-recorder";
import {
    createDefaultPermissionState,
    type CharacterPermissionState,
    type PermissionLogEntry,
    type PermissionValue,
} from "@/lib/permission-types";

type Props = {
    onClose: () => void;
    /** 初始角色（进入时传入；空 = 用户模式） */
    characterId?: string;
};

const PERMISSION_LABELS: Record<string, { label: string; hint: string; details: Record<string, string> }> = {
    camera: {
        label: "摄像头",
        hint: "允许角色调用摄像头（仅权限管理，不真实调用）",
        details: {
            allow: "允许：未来可用于角色的视觉能力。",
            deny: "拒绝：角色不能访问摄像头。",
            once: "仅本次：仅在本次会话允许使用。",
        },
    },
    microphone: {
        label: "麦克风",
        hint: "允许角色使用麦克风（仅权限管理，不真实调用）",
        details: {
            allow: "允许：角色可以进行语音输入和通话。",
            deny: "拒绝：角色不能访问麦克风。",
            once: "仅本次：仅在本次会话允许录音。",
        },
    },
    photos: { label: "相册", hint: "允许角色访问相册", details: { on: "开启：角色可以读取相册中的照片。", off: "关闭：角色不能访问相册。" } },
    files: { label: "文件", hint: "允许角色访问本地文件", details: { on: "开启：角色可以读取本地文件。", off: "关闭：角色不能访问文件。" } },
    location: { label: "定位", hint: "允许角色获取位置信息", details: { on: "开启：角色可以获取当前位置。", off: "关闭：角色不能获取位置。" } },
    music: { label: "音乐", hint: "允许角色使用音乐数据", details: { on: "开启：角色可以使用音乐歌单与收藏。", off: "关闭：角色不能访问音乐数据。" } },
    reading: { label: "阅读", hint: "允许角色访问阅读数据", details: { on: "开启：角色可以访问书架与阅读进度。", off: "关闭：角色不能访问阅读数据。" } },
    diary: { label: "日记", hint: "允许角色读取日记", details: { on: "开启：角色可以读取日记内容。", off: "关闭：角色不能读取日记。" } },
};

const TRIPLE_OPTIONS: { value: PermissionValue; label: string }[] = [
    { value: "allow", label: "允许" },
    { value: "deny", label: "拒绝" },
    { value: "once", label: "仅一次" },
];

/** 根据当前选择返回权限说明文案 */
function permissionDetail(key: string, state: CharacterPermissionState): string {
    const entry = PERMISSION_LABELS[key];
    if (!entry?.details) return "";
    if (key === "camera" || key === "microphone") {
        return entry.details[state[key]] ?? "";
    }
    if (key === "photos") {
        return entry.details[state.photos.enabled ? "on" : "off"] ?? "";
    }
    const booleanKey = key as "files" | "location" | "music" | "reading" | "diary";
    return entry.details[state[booleanKey] ? "on" : "off"] ?? "";
}

export function PermissionPanel({ onClose, characterId }: Props) {
    const allCharacters = useMemo(() => loadCharacters(), []);
    // 空字符串 = 用户模式
    const [ownerId, setOwnerId] = useState<string>(characterId ?? "");
    const [draft, setDraft] = useState<CharacterPermissionState>(() => getCharacterPermissions(characterId || undefined));
    const [logs, setLogs] = useState<PermissionLogEntry[]>(() => loadPermissionLogs(characterId || undefined, 20));
    const [savedAt, setSavedAt] = useState<string | null>(null);
    const [pickerOpen, setPickerOpen] = useState(false);

    const ownerLabel = ownerId
        ? (allCharacters.find((c) => c.id === ownerId)?.name || ownerId)
        : "我（用户）";

    const loadOwner = (nextOwner: string) => {
        setOwnerId(nextOwner);
        const owner = nextOwner || undefined;
        setDraft(getCharacterPermissions(owner));
        setLogs(loadPermissionLogs(owner, 20));
        setSavedAt(null);
    };

    const updateTriple = (key: "camera" | "microphone", value: PermissionValue) => {
        setDraft((prev) => ({ ...prev, [key]: value }));
    };
    const updateBoolean = (key: "files" | "location" | "music" | "reading" | "diary", next: boolean) => {
        setDraft((prev) => ({ ...prev, [key]: next }));
    };
    const updatePhotos = (next: boolean) => {
        setDraft((prev) => ({ ...prev, photos: { ...prev.photos, enabled: next } }));
    };

    const handleSave = () => {
        setCharacterPermissions(ownerId || undefined, draft);
        setSavedAt(new Date().toLocaleTimeString());
        setLogs(loadPermissionLogs(ownerId || undefined, 20));
    };

    const handleReset = () => {
        if (!confirm("确认将当前身份的所有权限恢复为默认（全部拒绝）？")) return;
        setDraft(resetCharacterPermissions(ownerId || undefined));
        setLogs(loadPermissionLogs(ownerId || undefined, 20));
        setSavedAt("已恢复默认");
    };

    const handleTestRequest = (type: "camera" | "microphone") => {
        requestPermission(ownerId || undefined, type);
        setLogs(loadPermissionLogs(ownerId || undefined, 20));
    };

    const handleRealMicTest = async () => {
        try {
            if (hasNativeRecorder()) {
                const recording = await startNativeRecording();
                await new Promise(resolve => setTimeout(resolve, 1200));
                const blob = await recording.stop();
                alert(blob && blob.size > 0 ? "麦克风可用（原生录音，已录到声音）" : "原生麦克风打开了，但没有录到声音");
                return;
            }
            if (!navigator.mediaDevices?.getUserMedia) {
                alert("这个网页环境不支持麦克风（navigator.mediaDevices 不存在）");
                return;
            }
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            stream.getTracks().forEach(track => track.stop());
            alert("麦克风可用（网页录音）");
        } catch (error) {
            const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
            alert(`麦克风打不开：${detail}`);
        }
    };

    const handleTestCheck = (type: "camera" | "microphone") => {
        const allowed = checkPermission(ownerId || undefined, type);
        setLogs(loadPermissionLogs(ownerId || undefined, 20));
        alert(type === "camera" ? "摄像头：" : "麦克风：" + (allowed ? "已授权" : "未授权"));
    };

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
                    <div style={{ fontSize: 16, fontWeight: 800 }}>角色权限中心</div>
                    <div style={{ fontSize: 11, opacity: 0.65 }}>每个角色独立授权，互不影响</div>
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
                    <div style={{ padding: "6px 10px 4px", fontSize: 11, color: "#888", fontWeight: 700 }}>权限身份</div>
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
                {/* 隐私提示 */}
                <div style={{ fontSize: 12, lineHeight: 1.6, padding: "10px 12px", borderRadius: 10, background: "rgba(80,110,180,0.10)", border: "1px solid rgba(80,110,180,0.25)", opacity: 0.9 }}>
                    🔒 所有权限按角色独立保存，角色之间不会共享权限。切换身份后修改只影响当前身份。
                </div>

                {/* 摄像头 / 麦克风：三段式 */}
                {(["camera", "microphone"] as const).map((key) => (
                    <div key={key} style={rowStyle}>
                        <div>
                            <div style={{ fontSize: 14, fontWeight: 700 }}>{PERMISSION_LABELS[key].label}</div>
                            <div style={{ fontSize: 11, opacity: 0.6 }}>{PERMISSION_LABELS[key].hint}</div>
                            <div style={{ fontSize: 11, opacity: 0.55, marginTop: 2 }}>{permissionDetail(key, draft)}</div>
                        </div>
                        <div style={{ display: "flex", gap: 6 }}>
                            {TRIPLE_OPTIONS.map((opt) => (
                                <button
                                    key={opt.value}
                                    type="button"
                                    onClick={() => updateTriple(key, opt.value)}
                                    style={{ padding: "6px 10px", borderRadius: 8, border: "1px solid rgba(127,127,127,0.3)", background: draft[key] === opt.value ? "rgba(80,110,180,0.9)" : "transparent", color: draft[key] === opt.value ? "#fff" : "inherit", fontSize: 12, fontWeight: 700, cursor: "pointer" }}
                                >
                                    {opt.label}
                                </button>
                            ))}
                        </div>
                    </div>
                ))}

                {/* 相册 */}
                <div style={rowStyle}>
                    <div>
                        <div style={{ fontSize: 14, fontWeight: 700 }}>{PERMISSION_LABELS.photos.label}</div>
                        <div style={{ fontSize: 11, opacity: 0.6 }}>{PERMISSION_LABELS.photos.hint}</div>
                        <div style={{ fontSize: 11, opacity: 0.55, marginTop: 2 }}>{permissionDetail("photos", draft)}</div>
                    </div>
                    <Toggle checked={draft.photos.enabled} onChange={updatePhotos} />
                </div>

                {/* 布尔权限 */}
                {(["files", "location", "music", "reading", "diary"] as const).map((key) => (
                    <div key={key} style={rowStyle}>
                        <div>
                            <div style={{ fontSize: 14, fontWeight: 700 }}>{PERMISSION_LABELS[key].label}</div>
                            <div style={{ fontSize: 11, opacity: 0.6 }}>{PERMISSION_LABELS[key].hint}</div>
                            <div style={{ fontSize: 11, opacity: 0.55, marginTop: 2 }}>{permissionDetail(key, draft)}</div>
                        </div>
                        <Toggle checked={draft[key]} onChange={(next) => updateBoolean(key, next)} />
                    </div>
                ))}

                {/* 操作按钮 */}
                <div style={{ display: "flex", gap: 10, marginTop: 6 }}>
                    <button type="button" onClick={handleSave} style={{ flex: 1, padding: "12px 0", borderRadius: 12, border: "none", background: "rgba(80,110,180,0.9)", color: "#fff", fontSize: 14, fontWeight: 800, cursor: "pointer" }}>
                        保存权限
                    </button>
                    <button type="button" onClick={handleReset} style={{ padding: "12px 18px", borderRadius: 12, border: "1px solid rgba(200,90,70,0.4)", background: "transparent", color: "#c85a46", fontSize: 13, fontWeight: 700, cursor: "pointer" }}>
                        恢复全局默认
                    </button>
                </div>
                {savedAt && (
                    <div style={{ fontSize: 12, opacity: 0.6, textAlign: "center" }}>{savedAt === "已恢复默认" ? "已恢复默认（全部拒绝）" : `已保存 · ${savedAt}`}</div>
                )}

                {/* 权限模拟测试（仅日志，不真实调用） */}
                <div style={{ display: "flex", gap: 8, marginTop: 4 }}>
                    <button type="button" onClick={() => handleTestRequest("camera")} style={{ padding: "8px 12px", borderRadius: 10, border: "1px solid rgba(127,127,127,0.3)", background: "transparent", fontSize: 12, cursor: "pointer", color: "inherit" }}>模拟请求摄像头</button>
                    <button type="button" onClick={handleRealMicTest} style={{ padding: "8px 12px", borderRadius: 10, border: "1px solid rgba(127,127,127,0.3)", background: "transparent", fontSize: 12, cursor: "pointer", color: "inherit" }}>实测麦克风</button>
                    <button type="button" onClick={() => handleTestCheck("camera")} style={{ padding: "8px 12px", borderRadius: 10, border: "1px solid rgba(127,127,127,0.3)", background: "transparent", fontSize: 12, cursor: "pointer", color: "inherit" }}>检查摄像头</button>
                </div>

                {/* 权限日志 */}
                <div style={{ marginTop: 10 }}>
                    <div style={{ fontSize: 13, fontWeight: 800, marginBottom: 8 }}>权限日志（{ownerLabel}）</div>
                    {logs.length === 0 ? (
                        <div style={{ fontSize: 12, opacity: 0.55 }}>暂无日志</div>
                    ) : (
                        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                            {logs.slice(0, 15).map((log) => (
                                <div key={log.id} style={{ fontSize: 11, padding: "8px 10px", borderRadius: 10, background: "rgba(127,127,127,0.07)", display: "flex", justifyContent: "space-between", gap: 8 }}>
                                    <span style={{ opacity: 0.9 }}>{log.permissionType} · {log.action} → {log.result}</span>
                                    <span style={{ opacity: 0.5, whiteSpace: "nowrap" }}>{new Date(log.timestamp).toLocaleTimeString()}</span>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}

export default PermissionPanel;
