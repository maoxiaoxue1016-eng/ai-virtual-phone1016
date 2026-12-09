"use client";

import { useEffect, useMemo, useState } from "react";
import { loadCharacters } from "@/lib/character-storage";
import { loadCharacterMedia, deleteCharacterMedia, toggleCharacterMediaFavorite, type CharacterMedia, type CharacterMediaType } from "@/lib/media-storage";
import { isMediaStoreRef, loadMediaObjectUrl } from "@/lib/media-cache-storage";

type Props = {
    onClose: () => void;
    /** 初始身份（进入时传入；空 = 用户模式） */
    characterId?: string;
};

type CategoryId = "all" | "chat" | "character" | "favorite";

const CATEGORY_TABS: { id: CategoryId; label: string }[] = [
    { id: "all", label: "全部" },
    { id: "chat", label: "聊天图片" },
    { id: "character", label: "角色图片" },
    { id: "favorite", label: "收藏图片" },
];

const TYPE_LABELS: Record<CharacterMediaType, string> = {
    chat_image: "聊天图片",
    character_image: "角色图片",
    generated_image: "生成图片",
    saved_image: "收藏图片",
};

function filterByCategory(items: CharacterMedia[], category: CategoryId): CharacterMedia[] {
    switch (category) {
        case "chat":
            return items.filter((m) => m.type === "chat_image");
        case "character":
            return items.filter((m) => m.type === "character_image" || m.type === "generated_image");
        case "favorite":
            return items.filter((m) => m.favorite === true);
        default:
            return items;
    }
}

function MediaThumb({ media }: { media: CharacterMedia }) {
    const [url, setUrl] = useState<string>(isMediaStoreRef(media.url) ? "" : media.url);

    useEffect(() => {
        let cancelled = false;
        if (!isMediaStoreRef(media.url)) {
            setUrl(media.url);
            return;
        }
        let revokeUrl = "";
        loadMediaObjectUrl(media.url)
            .then((objUrl) => {
                if (cancelled || !objUrl) return;
                setUrl(objUrl);
                revokeUrl = objUrl;
            })
            .catch(() => {});
        return () => {
            cancelled = true;
            if (revokeUrl) URL.revokeObjectURL(revokeUrl);
        };
    }, [media.url]);

    if (!url) {
        return <div style={{ width: "100%", aspectRatio: "1 / 1", background: "rgba(127,127,127,0.12)", borderRadius: 10 }} />;
    }
    return (
        <img
            src={url}
            alt={media.description || TYPE_LABELS[media.type]}
            loading="lazy"
            style={{ width: "100%", aspectRatio: "1 / 1", objectFit: "cover", borderRadius: 10, background: "rgba(127,127,127,0.08)", display: "block" }}
        />
    );
}

export function MediaAlbumPanel({ onClose, characterId }: Props) {
    const allCharacters = useMemo(() => loadCharacters(), []);
    // 空字符串 = 用户模式
    const [ownerId, setOwnerId] = useState<string>(characterId ?? "");
    const [items, setItems] = useState<CharacterMedia[]>(() => loadCharacterMedia(characterId || undefined));
    const [category, setCategory] = useState<CategoryId>("all");
    const [preview, setPreview] = useState<CharacterMedia | null>(null);
    const [pickerOpen, setPickerOpen] = useState(false);

    const ownerLabel = ownerId
        ? (allCharacters.find((c) => c.id === ownerId)?.name || ownerId)
        : "我（用户）";

    const loadOwner = (nextOwner: string) => {
        setOwnerId(nextOwner);
        setItems(loadCharacterMedia(nextOwner || undefined));
        setCategory("all");
        setPreview(null);
    };

    const visibleItems = useMemo(() => filterByCategory(items, category), [items, category]);

    const handleDelete = (media: CharacterMedia) => {
        if (!confirm(`确定删除这张图片吗？`)) return;
        if (deleteCharacterMedia(ownerId || undefined, media.id)) {
            setItems(loadCharacterMedia(ownerId || undefined));
            if (preview?.id === media.id) setPreview(null);
        }
    };

    const handleToggleFavorite = (media: CharacterMedia) => {
        toggleCharacterMediaFavorite(ownerId || undefined, media.id);
        setItems(loadCharacterMedia(ownerId || undefined));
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
                    <div style={{ fontSize: 16, fontWeight: 800 }}>角色相册</div>
                    <div style={{ fontSize: 11, opacity: 0.65 }}>每个角色独立的照片与图片空间</div>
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
                    <div style={{ padding: "6px 10px 4px", fontSize: 11, color: "#888", fontWeight: 700 }}>相册身份</div>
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
                {/* 分类标签 */}
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    {CATEGORY_TABS.map((tab) => {
                        const count = filterByCategory(items, tab.id).length;
                        const active = category === tab.id;
                        return (
                            <button
                                key={tab.id}
                                type="button"
                                onClick={() => setCategory(tab.id)}
                                style={{ padding: "7px 12px", borderRadius: 999, border: "1px solid rgba(127,127,127,0.3)", background: active ? "rgba(80,110,180,0.9)" : "transparent", color: active ? "#fff" : "inherit", fontSize: 12, fontWeight: 700, cursor: "pointer" }}
                            >
                                {tab.label}（{count}）
                            </button>
                        );
                    })}
                </div>

                {/* 统计与隐私提示 */}
                <div style={rowStyle}>
                    <div>
                        <div style={{ fontSize: 14, fontWeight: 700 }}>共 {items.length} 张图片</div>
                        <div style={{ fontSize: 11, opacity: 0.6 }}>相册按角色独立保存，角色之间互不可见</div>
                    </div>
                    <div style={{ fontSize: 12, opacity: 0.7 }}>{ownerLabel}</div>
                </div>

                {/* 图片网格 */}
                {visibleItems.length === 0 ? (
                    <div style={{ fontSize: 12, opacity: 0.55, textAlign: "center", padding: "40px 0" }}>
                        {ownerId ? "该分类暂无图片。聊天中的图片会自动保存到这里。" : "用户模式相册独立，与角色数据完全隔离。"}
                    </div>
                ) : (
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8 }}>
                        {visibleItems.map((media) => (
                            <div key={media.id} style={{ position: "relative", cursor: "pointer" }} onClick={() => setPreview(media)}>
                                <MediaThumb media={media} />
                                <div style={{ position: "absolute", left: 6, top: 6, fontSize: 10, fontWeight: 700, padding: "2px 6px", borderRadius: 999, background: "rgba(0,0,0,0.45)", color: "#fff" }}>
                                    {TYPE_LABELS[media.type]}
                                </div>
                                <button
                                    type="button"
                                    onClick={(e) => { e.stopPropagation(); handleToggleFavorite(media); }}
                                    style={{ position: "absolute", right: 6, top: 6, border: "none", background: "rgba(0,0,0,0.45)", color: media.favorite ? "#ffd54a" : "#fff", width: 26, height: 26, borderRadius: 999, cursor: "pointer", fontSize: 13, lineHeight: 1 }}
                                    aria-label={media.favorite ? "取消收藏" : "收藏"}
                                >
                                    {media.favorite ? "★" : "☆"}
                                </button>
                                <button
                                    type="button"
                                    onClick={(e) => { e.stopPropagation(); handleDelete(media); }}
                                    style={{ position: "absolute", right: 6, bottom: 6, border: "none", background: "rgba(200,60,40,0.75)", color: "#fff", width: 26, height: 26, borderRadius: 999, cursor: "pointer", fontSize: 13, lineHeight: 1 }}
                                    aria-label="删除"
                                >
                                    ✕
                                </button>
                            </div>
                        ))}
                    </div>
                )}
            </div>

            {/* 图片预览 */}
            {preview && (
                <div onClick={() => setPreview(null)} style={{ position: "absolute", inset: 0, zIndex: 120, background: "rgba(0,0,0,0.85)", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 12, padding: 24 }}>
                    <div style={{ maxWidth: "92%", maxHeight: "70%", display: "flex", justifyContent: "center" }}>
                        <MediaThumb media={preview} />
                    </div>
                    <div style={{ color: "#fff", fontSize: 13, textAlign: "center", maxWidth: "90%" }}>
                        {preview.description || TYPE_LABELS[preview.type]}
                    </div>
                    <div style={{ color: "rgba(255,255,255,0.55)", fontSize: 11 }}>
                        {TYPE_LABELS[preview.type]} · {new Date(preview.createdAt).toLocaleString()} · 发送者：{preview.senderId || "未知"}
                    </div>
                    <button type="button" onClick={() => setPreview(null)} style={{ padding: "8px 18px", borderRadius: 999, border: "1px solid rgba(255,255,255,0.4)", background: "transparent", color: "#fff", fontSize: 13, cursor: "pointer" }}>
                        关闭
                    </button>
                </div>
            )}
        </div>
    );
}

export default MediaAlbumPanel;