// 定时醒来专用上下文：只在这一轮注入，不写进聊天记录。
// 醒来需要知道「现在能做什么」，但聊天时不应该带着这份清单去找任务。

import { getEnabledTools } from "./tool-storage";

/** 把角色当前真正启用的动作压成一份短清单（醒来时读）。 */
export function buildWakeCapabilityList(characterId: string): string {
    try {
        const tools = getEnabledTools(undefined, characterId);
        const seen = new Set<string>();
        const lines: string[] = [];
        for (const tool of tools) {
            const name = String(tool.name || "").trim();
            if (!name || seen.has(name)) continue;
            seen.add(name);
            const desc = String(tool.description || "").replace(/\s+/g, " ").trim();
            const shortDesc = desc.length > 48 ? desc.slice(0, 48) + "…" : desc;
            lines.push(shortDesc ? `- ${name}：${shortDesc}` : `- ${name}`);
            if (lines.length >= 30) break;
        }
        return lines.join("\n");
    } catch {
        return "";
    }
}
