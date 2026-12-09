// lib/media-storage.ts 角色媒体库系统
// 每个角色独立照片/图片空间：ai_phone_media_library_v1_{characterId}
// 用户模式：ai_phone_media_library_v1_user（与角色完全隔离）
// 另提供 recordMediaProjectionEvent() 供未来接入角色记忆，不强制接入长期总结。
import { kvGet, kvRemove, kvSet, registerDynamicPrefix } from "./kv-db";

export type CharacterMediaType = "chat_image" | "character_image" | "generated_image" | "saved_image";
export type CharacterMediaSource = "chat" | "ai_generated" | "upload" | "system";

export type CharacterMedia = {
    id: string;
    /** 归属角色；undefined = 用户模式 */
    characterId?: string;
    url: string;
    thumbnail?: string;
    type: CharacterMediaType;
    source: CharacterMediaSource;
    description?: string;
    createdAt: string;
    /** 图片发送者：角色ID 或 "user" */
    senderId?: string;
    /** 收藏标记（角色图片/生活照片） */
    favorite?: boolean;
    /** 来源聊天消息 ID（用于去重） */
    messageId?: string;
};

const MEDIA_PREFIX = "ai_phone_media_library_v1_";
const PROJECTION_PREFIX = "ai_phone_media_projection_events_";
const USER_MEDIA_ID = "user";
const MAX_MEDIA_ITEMS = 500;
const MAX_PROJECTION_EVENTS = 120;

registerDynamicPrefix(MEDIA_PREFIX);
registerDynamicPrefix(PROJECTION_PREFIX);

function cleanText(value: unknown, maxLength: number): string {
    return String(value ?? "").replace(/\u0000/g, "").trim().slice(0, maxLength);
}

function resolveOwnerId(characterId?: string): string {
    return cleanText(characterId, 160) || USER_MEDIA_ID;
}

function mediaStorageKey(characterId?: string): string {
    return `${MEDIA_PREFIX}${resolveOwnerId(characterId)}`;
}

function projectionStorageKey(characterId: string): string {
    return `${PROJECTION_PREFIX}${cleanText(characterId, 160)}`;
}

function normalizeMedia(value: unknown): CharacterMedia | null {
    if (!value || typeof value !== "object") return null;
    const record = value as Record<string, unknown>;
    const id = cleanText(record.id, 160);
    const url = cleanText(record.url, 4000);
    const createdAt = cleanText(record.createdAt, 80);
    if (!id || !url || !createdAt) return null;
    const type = cleanText(record.type, 40) as CharacterMediaType;
    return {
        id,
        characterId: cleanText(record.characterId, 160) || undefined,
        url,
        thumbnail: cleanText(record.thumbnail, 4000) || undefined,
        type: type === "chat_image" || type === "character_image" || type === "generated_image" || type === "saved_image" ? type : "chat_image",
        source: record.source === "chat" || record.source === "ai_generated" || record.source === "upload" || record.source === "system"
            ? (record.source as CharacterMediaSource)
            : "chat",
        description: cleanText(record.description, 1000) || undefined,
        createdAt,
        senderId: cleanText(record.senderId, 160) || undefined,
        favorite: record.favorite === true,
        messageId: cleanText(record.messageId, 160) || undefined,
    };
}

function loadMediaByKey(key: string): CharacterMedia[] {
    if (typeof window === "undefined") return [];
    try {
        const raw = kvGet(key);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed
            .map(normalizeMedia)
            .filter((media): media is CharacterMedia => Boolean(media))
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    } catch {
        return [];
    }
}

function saveMediaByKey(key: string, items: CharacterMedia[]): void {
    if (typeof window === "undefined") return;
    kvSet(key, JSON.stringify(items.slice(0, MAX_MEDIA_ITEMS)));
}

// ── 核心 API ──

export type SaveCharacterMediaInput = {
    characterId?: string;
    url: string;
    thumbnail?: string;
    type: CharacterMediaType;
    source: CharacterMediaSource;
    description?: string;
    senderId?: string;
    favorite?: boolean;
    messageId?: string;
    createdAt?: string;
    id?: string;
};

/** 保存媒体到角色媒体库；messageId 相同时去重（替换原记录） */
export function saveCharacterMedia(input: SaveCharacterMediaInput): CharacterMedia | null {
    const url = cleanText(input.url, 4000);
    if (!url) return null;
    const ownerId = resolveOwnerId(input.characterId);
    const media: CharacterMedia = {
        id: cleanText(input.id, 160) || `media_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        characterId: ownerId === USER_MEDIA_ID ? undefined : ownerId,
        url,
        thumbnail: cleanText(input.thumbnail, 4000) || undefined,
        type: input.type,
        source: input.source,
        description: cleanText(input.description, 1000) || undefined,
        createdAt: input.createdAt || new Date().toISOString(),
        senderId: cleanText(input.senderId, 160) || undefined,
        favorite: input.favorite === true,
        messageId: cleanText(input.messageId, 160) || undefined,
    };
    const key = mediaStorageKey(input.characterId);
    const current = loadMediaByKey(key);
    const deduped = media.messageId
        ? current.filter((item) => item.messageId !== media.messageId)
        : current.filter((item) => item.id !== media.id);
    saveMediaByKey(key, [media, ...deduped]);
    return media;
}

/** 读取角色媒体（无 characterId = 用户模式） */
export function loadCharacterMedia(characterId?: string): CharacterMedia[] {
    return loadMediaByKey(mediaStorageKey(characterId));
}

/** 删除单条媒体 */
export function deleteCharacterMedia(characterId: string | undefined, mediaId: string): boolean {
    const id = cleanText(mediaId, 160);
    if (!id) return false;
    const key = mediaStorageKey(characterId);
    const current = loadMediaByKey(key);
    const next = current.filter((item) => item.id !== id);
    if (next.length === current.length) return false;
    saveMediaByKey(key, next);
    return true;
}

/** 按类型过滤（type 可为单个或数组） */
export function getCharacterMediaByType(characterId: string | undefined, type: CharacterMediaType | CharacterMediaType[]): CharacterMedia[] {
    const types = new Set(Array.isArray(type) ? type : [type]);
    return loadCharacterMedia(characterId).filter((media) => types.has(media.type));
}

/** 收藏/取消收藏 */
export function toggleCharacterMediaFavorite(characterId: string | undefined, mediaId: string): CharacterMedia | null {
    const id = cleanText(mediaId, 160);
    if (!id) return null;
    const key = mediaStorageKey(characterId);
    const current = loadMediaByKey(key);
    const target = current.find((item) => item.id === id);
    if (!target) return null;
    const next = { ...target, favorite: !target.favorite };
    saveMediaByKey(key, current.map((item) => (item.id === id ? next : item)));
    return next;
}

/** 聊天图片接入：角色发送/收到图片时自动记录（按消息去重） */
export function recordCharacterMedia(input: {
    characterId?: string;
    senderId?: string;
    url: string;
    description?: string;
    messageId?: string;
    generated?: boolean;
}): CharacterMedia | null {
    return saveCharacterMedia({
        characterId: input.characterId,
        url: input.url,
        type: input.generated ? "generated_image" : "chat_image",
        source: input.generated ? "ai_generated" : "chat",
        description: input.description,
        senderId: input.senderId,
        messageId: input.messageId,
    });
}

/** 角色主动发送图片（预留：自拍/生活照片/场景照片） */
export function sendCharacterImage(characterId: string, image: string, description?: string): CharacterMedia | null {
    return saveCharacterMedia({
        characterId,
        url: image,
        type: "character_image",
        source: "system",
        description,
        senderId: characterId,
    });
}

// ── 媒体投影事件（供未来接入角色记忆，不强制接入长期总结） ──

export type MediaProjectionEntry = {
    id: string;
    characterId: string;
    characterName: string;
    eventType: string;
    title: string;
    content: string;
    mediaId?: string;
    timestamp: string;
};

function normalizeProjection(value: unknown): MediaProjectionEntry | null {
    if (!value || typeof value !== "object") return null;
    const record = value as Record<string, unknown>;
    const id = cleanText(record.id, 160);
    const characterId = cleanText(record.characterId, 160);
    const title = cleanText(record.title, 160);
    const content = cleanText(record.content, 2000);
    const timestamp = cleanText(record.timestamp, 80);
    if (!id || !characterId || !title || !content || !timestamp) return null;
    return {
        id,
        characterId,
        characterName: cleanText(record.characterName, 80) || characterId,
        eventType: cleanText(record.eventType, 40) || "media",
        title,
        content,
        mediaId: cleanText(record.mediaId, 160) || undefined,
        timestamp,
    };
}

function loadProjectionByKey(key: string): MediaProjectionEntry[] {
    if (typeof window === "undefined") return [];
    try {
        const raw = kvGet(key);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed
            .map(normalizeProjection)
            .filter((entry): entry is MediaProjectionEntry => Boolean(entry))
            .sort((a, b) => b.timestamp.localeCompare(a.timestamp));
    } catch {
        return [];
    }
}

/** 记录角色媒体行为（例如“角色A保存了一张聊天图片”），供记忆系统后续读取 */
export function recordMediaProjectionEvent(input: {
    characterId: string;
    characterName?: string;
    eventType?: string;
    title: string;
    content?: string;
    mediaId?: string;
    timestamp?: string;
}): MediaProjectionEntry | null {
    const characterId = cleanText(input.characterId, 160);
    if (!characterId) return null;
    const characterName = cleanText(input.characterName, 80) || characterId;
    const title = cleanText(input.title, 160);
    if (!title) return null;
    const entry: MediaProjectionEntry = {
        id: `media_event_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        characterId,
        characterName,
        eventType: cleanText(input.eventType, 40) || "media",
        title,
        content: cleanText(input.content, 2000) || `${characterName}产生了一条媒体记录。`,
        mediaId: cleanText(input.mediaId, 160) || undefined,
        timestamp: input.timestamp || new Date().toISOString(),
    };
    const key = projectionStorageKey(characterId);
    saveProjectionByKey(key, [entry, ...loadProjectionByKey(key)]);
    return entry;
}

export function loadMediaProjectionEntries(characterId: string, limit = 30): MediaProjectionEntry[] {
    const id = cleanText(characterId, 160);
    if (!id) return [];
    return loadProjectionByKey(projectionStorageKey(id)).slice(0, Math.max(1, Math.min(limit, MAX_PROJECTION_EVENTS)));
}

export function clearMediaProjectionEntries(characterId: string): void {
    const id = cleanText(characterId, 160);
    if (!id) return;
    kvRemove(projectionStorageKey(id));
}

function saveProjectionByKey(key: string, entries: MediaProjectionEntry[]): void {
    if (typeof window === "undefined") return;
    kvSet(key, JSON.stringify(entries.slice(0, MAX_PROJECTION_EVENTS)));
}