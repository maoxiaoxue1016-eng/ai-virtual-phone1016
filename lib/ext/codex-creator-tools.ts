// 外挂层：Codex 创作执行器 —— 把「创建/修改/查看/删除小程序」落到应用市场。
// 存储与校验复用 lib/custom-app-storage.ts，和系统自己装小程序走同一套。

import type { ToolCall, ToolExecutionContext, ToolResult } from "@/lib/tool-executor";
import { getInternalCapability } from "@/lib/internal-capability-storage";
import { CODEX_CREATOR_CAPABILITY_ID } from "@/lib/ext/codex-creator-capability";
import { codexCreateApp, codexDeleteApp, codexEditApp, codexListApps } from "@/lib/codex-creator";
import { loadCharacters } from "@/lib/character-storage";

const TOOL_NAMES = new Set(["创建小程序", "修改小程序", "查看我的小程序", "删除小程序"]);

export function isExtCodexCreatorToolName(name: string): boolean {
    return TOOL_NAMES.has(name);
}

function characterName(context?: ToolExecutionContext): string {
    if (context?.characterId) {
        const found = loadCharacters().find(item => item.id === context.characterId);
        if (found?.name) return found.name;
    }
    return "角色";
}

function fail(name: string, message: string): ToolResult {
    return {
        name,
        success: false,
        error: message,
        continueConversation: false,
        persistToHistory: false,
        userNotice: message,
    };
}

export async function executeExtCodexCreatorTool(
    call: ToolCall,
    context?: ToolExecutionContext,
): Promise<ToolResult> {
    const capability = getInternalCapability(CODEX_CREATOR_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") {
        return fail(call.name, "小程序创作能力未启用");
    }
    const args = call.args || {};
    const who = characterName(context);
    try {
        if (call.name === "创建小程序") {
            const appName = String(args.appName ?? "").trim();
            const html = String(args.html ?? "").trim();
            if (!appName || !html) return fail(call.name, "创建小程序缺少参数（appName / html）");
            const result = await codexCreateApp({
                appName,
                description: String(args.description ?? ""),
                html,
                characterName: who,
            });
            const app = result.app;
            return {
                name: call.name,
                success: true,
                data: result.created
                    ? "已创建小程序「" + app.name + "」（" + app.id + "）。告诉用户去应用市场打开就能用。"
                    : "「" + app.name + "」已更新到 v" + app.version + "（同名应用原地更新）。告诉用户刷新应用市场即可看到。",
                continueConversation: false,
                persistToHistory: false,
                userNotice: result.created ? "角色创作了新小程序「" + app.name + "」" : "小程序「" + app.name + "」已更新",
            };
        }
        if (call.name === "修改小程序") {
            const appId = String(args.appId ?? "").trim();
            const html = String(args.html ?? "").trim();
            if (!appId || !html) return fail(call.name, "修改小程序缺少参数（appId / html）");
            const saved = await codexEditApp({
                appId,
                html,
                description: args.description ? String(args.description) : undefined,
                characterName: who,
            });
            return {
                name: call.name,
                success: true,
                data: "已更新小程序「" + saved.name + "」到 v" + saved.version + "。告诉用户刷新应用市场即可看到。",
                continueConversation: false,
                persistToHistory: false,
                userNotice: "小程序「" + saved.name + "」已更新",
            };
        }
        if (call.name === "查看我的小程序") {
            return {
                name: call.name,
                success: true,
                data: codexListApps(who),
                continueConversation: false,
                persistToHistory: false,
            };
        }
        if (call.name === "删除小程序") {
            const appId = String(args.appId ?? "").trim();
            if (!appId) return fail(call.name, "删除小程序缺少参数（appId）");
            const name = await codexDeleteApp({ appId, characterName: who });
            return {
                name: call.name,
                success: true,
                data: "已删除小程序「" + name + "」。",
                continueConversation: false,
                persistToHistory: false,
                userNotice: "小程序「" + name + "」已删除",
            };
        }
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return fail(call.name, call.name + "失败：" + message);
    }
    return fail(call.name, "未知的小程序动作");
}