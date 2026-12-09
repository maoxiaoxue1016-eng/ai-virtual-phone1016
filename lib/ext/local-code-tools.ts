// 外挂层：本地代码执行器 —— 角色写的脚本在手机沙箱里真跑。

import type { ToolCall, ToolExecutionContext, ToolResult } from "@/lib/tool-executor";
import { getInternalCapability } from "@/lib/internal-capability-storage";
import { LOCAL_CODE_CAPABILITY_ID } from "@/lib/ext/local-code-capability";
import { runLocalJavaScript, stringifyValue } from "@/lib/local-code-engine";

export function isExtLocalCodeToolName(name: string): boolean {
    return name === "运行本地脚本";
}

export async function executeExtLocalCodeTool(
    call: ToolCall,
    _context?: ToolExecutionContext,
): Promise<ToolResult> {
    const capability = getInternalCapability(LOCAL_CODE_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") {
        return {
            name: call.name,
            success: false,
            error: "本地代码执行能力未启用",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "本地代码执行能力未启用",
        };
    }
    const args = call.args || {};
    const code = typeof args.code === "string" ? args.code.trim() : "";
    if (!code) {
        return {
            name: call.name,
            success: false,
            error: "缺少要运行的代码（参数 code）",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "缺少要运行的代码",
        };
    }
    const timeoutMs = Math.min(Math.max(Number(args.timeoutMs) || 8000, 100), 30000);
    const result = await runLocalJavaScript(code, { timeoutMs, input: args.input });
    if (!result.ok) {
        return {
            name: call.name,
            success: false,
            error: result.error || "脚本运行失败",
            continueConversation: false,
            persistToHistory: false,
            userNotice: result.timedOut ? "脚本运行超时" : "脚本运行失败",
        };
    }
    const text = result.resultText || stringifyValue(result.value, 20000);
    const logs = result.logs.length > 0 ? "\n\n脚本日志：\n" + result.logs.join("\n") : "";
    return {
        name: call.name,
        success: true,
        data: text + logs,
        continueConversation: false,
        persistToHistory: false,
    };
}