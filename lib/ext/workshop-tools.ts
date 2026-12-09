// 外挂层：创作工坊执行器。
// 收到「动作 + 参数」后原样转给小卷的工具执行器（lib/mascot-tools.ts），
// 所以行为和小卷完全一致：同一套存储、同一套备份、同一套校验。

import type { ToolCall, ToolExecutionContext, ToolResult } from "@/lib/tool-executor";
import { executeMascotToolCall, MASCOT_TOOL_PACKAGES } from "@/lib/mascot-tools";
import type { MascotPageContext } from "@/lib/mascot-context";
import { WORKSHOP_TOOL_NAME } from "@/lib/ext/workshop-capability";

const ACTION_NAMES = new Set<string>(
    MASCOT_TOOL_PACKAGES.flatMap(pack => pack.subTools.map(tool => tool.name)),
);

/** 这些动作没传 name 时，默认作用在角色自己身上。 */
const SELF_TARGET_ACTIONS = new Set<string>(["更新角色字段"]);

const PAGE_CONTEXT: MascotPageContext = {
    page: "chat",
    mode: "chatting",
    label: "角色工作台",
    fields: {},
};

function readParams(raw: unknown): Record<string, unknown> {
    if (!raw) return {};
    if (typeof raw === "string") {
        const text = raw.trim();
        if (!text) return {};
        try {
            const parsed = JSON.parse(text);
            return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
        } catch {
            return {};
        }
    }
    if (typeof raw === "object") return raw as Record<string, unknown>;
    return {};
}

async function resolveSelfName(characterId: string): Promise<string> {
    try {
        const { loadCharacters } = await import("@/lib/character-storage");
        const found = loadCharacters().find(item => item.id === characterId);
        return found?.name ?? "";
    } catch {
        return "";
    }
}

export function isExtWorkshopToolName(name: string): boolean {
    return name === WORKSHOP_TOOL_NAME;
}

export async function executeExtWorkshopTool(
    call: ToolCall,
    context?: ToolExecutionContext,
): Promise<ToolResult> {
    const action = String(call.args["动作"] ?? call.args["action"] ?? call.args["name"] ?? "").trim();
    if (!action) {
        return {
            name: call.name,
            success: false,
            error: "缺少「动作」。先看使用说明里的动作清单，再调一次。",
        };
    }
    if (!ACTION_NAMES.has(action)) {
        return {
            name: call.name,
            success: false,
            error: `没有这个动作：${action}。可用的动作都在使用说明的清单里。`,
        };
    }
    const params = readParams(call.args["参数"] ?? call.args["args"] ?? call.args["params"]);
    if (SELF_TARGET_ACTIONS.has(action) && !params.name && !params["角色名"] && context?.characterId) {
        const selfName = await resolveSelfName(context.characterId);
        if (selfName) params.name = selfName;
    }
    try {
        return await executeMascotToolCall(
            { name: action, args: params },
            { pageContext: PAGE_CONTEXT, characterBackupIds: new Set<string>() },
        );
    } catch (error) {
        return {
            name: call.name,
            success: false,
            error: `创作工坊执行失败：${(error as Error).message}`,
        };
    }
}