// lib/op-bridge-context.ts
// 世界背景拼装：把小手机世界的「现状」压缩成一段话，
// 在星潮会话刚建立时作为首条背景注入，让星潮角色知道
// 自己是谁、在哪个世界、和用户是什么关系、最近发生过什么。

import { loadCharacters } from "./character-storage";
import { buildCharacterTimeContext } from "./character-time";
import { formatCharacterRelationsForPrompt } from "./character-world-storage";
import { resolveUserIdentity } from "./settings-storage";
import { loadContacts } from "./contacts-storage";
import { RELATIONSHIP_LABELS } from "./contacts-types";
import { loadMemoryEntries } from "./memory-storage";

const MAX_BG_CHARS = 2200;
const MAX_MEMORY_ITEMS = 6;
const MAX_RELATION_CHARS = 600;

function clip(text: string, maxChars: number): string {
    const t = text.trim();
    if (t.length <= maxChars) return t;
    return t.slice(0, maxChars).trimEnd() + "…";
}

/** 用户视角里「用户与某个角色的关系」标签；没找到返回空。 */
function userToCharacterRelation(characterId: string): string {
    try {
        const contact = loadContacts(undefined).find((c) => c.id === characterId);
        if (!contact) return "";
        return RELATIONSHIP_LABELS[contact.relationship] ?? "";
    } catch {
        return "";
    }
}

/**
 * 生成首条背景文本。任何数据源失败都静默跳过，只保证不抛错。
 */
export async function buildOpBridgeBackground(characterId: string): Promise<string> {
    const characters = loadCharacters();
    const character = characters.find((c) => c.id === characterId) ?? null;
    if (!character) return "";

    const lines: string[] = [];

    // 时间（跟随角色时区）
    try {
        const timeCtx = buildCharacterTimeContext(character.timeZone);
        if (timeCtx.timeContext) lines.push(timeCtx.timeContext);
    } catch {
        /* 忽略 */
    }

    // 用户是谁
    try {
        const identity = resolveUserIdentity(characterId, "chat");
        const userName = identity?.name?.trim();
        if (userName) lines.push(`正在与你聊天的人：${userName}（用户本人）。`);
    } catch {
        /* 忽略 */
    }

    // 用户视角的关系状态
    try {
        const relation = userToCharacterRelation(characterId);
        if (relation) lines.push(`你和用户当前的关系：${relation}。`);
    } catch {
        /* 忽略 */
    }

    // 世界观 + 角色关系线
    try {
        const worldText = formatCharacterRelationsForPrompt(characterId);
        if (worldText) lines.push(clip(worldText, MAX_RELATION_CHARS));
    } catch {
        /* 忽略 */
    }

    // 最近记忆摘要
    try {
        const memories = await loadMemoryEntries(characterId);
        if (memories.length > 0) {
            const recent = memories.slice(-MAX_MEMORY_ITEMS).reverse();
            const memoryLines = recent
                .map((m) => "- " + clip(m.content, 180))
                .join("\n");
            if (memoryLines.trim()) lines.push(`你记得的最近的事：\n${memoryLines}`);
        }
    } catch {
        /* 忽略 */
    }

    const text = lines.join("\n");
    if (!text.trim()) return "";
    return clip(text, MAX_BG_CHARS);
}

/** 组装成一条「背景消息」，星潮角色读它时不会把它当成用户发言。 */
export function wrapOpBackground(bg: string): string {
    return [
        "【来自小手机的世界背景，供你了解当前处境】",
        "（这不是用户说的话，你不用回复这段，把它当作你此刻的现状即可。）",
        "",
        bg,
    ].join("\n");
}