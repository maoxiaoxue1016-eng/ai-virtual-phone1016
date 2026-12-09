// lib/tool-action-index.ts
// 把每个动作类别里真实存在的动作名提取出来，压成一份短索引注入提示词。
// 角色此前只看到类别名（手机控制 / 文件与终端 …），不知道里面有哪些动作，
// 就会自己编"打开应用""搜索"之类的名字，然后反复失败。

import type { EnabledTool } from "./tool-storage";

const MAX_ACTIONS_PER_TOOL = 40;

export type ToolActionIndexEntry = {
    tool: string;
    actions: string[];
};

/** 从说明里抓「动作：xxx」行；套件类工具直接取子工具名。 */
export function extractActionNames(tool: EnabledTool): string[] {
    const names = new Set<string>();
    const guide = tool.usageGuide || "";
    const pattern = /^\s*动作[：:]\s*([^\s（(，,]+)/gm;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(guide)) !== null) {
        const name = match[1].trim();
        if (name) names.add(name);
    }
    tool.restTools?.forEach(item => { if (item.name) names.add(item.name); });
    tool.compositeTools?.forEach(item => { if (item.name) names.add(item.name); });
    tool.mcpTools?.forEach(item => { if (item.name) names.add(item.name); });
    names.delete(tool.name);
    return Array.from(names).slice(0, MAX_ACTIONS_PER_TOOL);
}

export function buildToolActionIndex(tools: EnabledTool[]): ToolActionIndexEntry[] {
    return tools
        .map(tool => ({ tool: tool.name, actions: extractActionNames(tool) }))
        .filter(entry => entry.tool && entry.actions.length > 0);
}

function similarity(a: string, b: string): number {
    if (!a || !b) return 0;
    if (a === b) return 1;
    if (a.includes(b) || b.includes(a)) return 0.8;
    const setA = new Set(a);
    let hit = 0;
    for (const ch of b) if (setA.has(ch)) hit += 1;
    return hit / Math.max(a.length, b.length);
}

/** 动作名写错时，给几个最接近的真实动作名，让角色自己纠正。 */
export function suggestActions(name: string, tools: EnabledTool[], limit = 6): string[] {
    const target = (name || "").trim();
    if (!target) return [];
    const scored: Array<{ label: string; score: number }> = [];
    for (const entry of buildToolActionIndex(tools)) {
        for (const action of entry.actions) {
            const score = similarity(target, action);
            if (score >= 0.34) scored.push({ label: action, score });
        }
    }
    scored.sort((a, b) => b.score - a.score);
    const out: string[] = [];
    for (const item of scored) {
        if (!out.includes(item.label)) out.push(item.label);
        if (out.length >= limit) break;
    }
    return out;
}
