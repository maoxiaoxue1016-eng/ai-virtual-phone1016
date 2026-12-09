import type { EnabledTool } from "./tool-storage";
import { buildToolActionIndex } from "./tool-action-index";
import { MacroEngine, postProcessTrim } from "./macro-engine";

export type ToolSchemaFormatContext = {
    characterName?: string;
    userName?: string;
};

function expandToolMacros(text: string, context?: ToolSchemaFormatContext): string {
    if (!context) return text;
    const engine = new MacroEngine(context.characterName ?? "", context.userName ?? "用户");
    return postProcessTrim(engine.expand(text));
}

/**
 * Format enabled tools as compact list (name + description only, no params).
 * Returns empty string if no tools (TRIM removes the line).
 */
export const TOOL_DISCIPLINE_PROMPT = [
    "<tool_discipline>",
    "工具使用纪律（必须遵守）：",
    "0. 【先判定】动手前先问自己：这件事办完，现实里会不会留下东西（文件、消息、订单、状态变化）？留不下（只是聊天、情绪、寒暄、回应一个字）→ 一个字都不许调工具，直接开口。不要为了显得勤快而点工具。",
    "1. 只有工具真的返回了结果，才能说“已经调用/已经完成/已经做过”。没有工具返回时，严禁声称自己调用了工具或完成了操作。",
    "2. 需要做具体事情（查资料、打开应用、发消息、发帖、连接 MCP、操作手机、读写文件等）时，必须先实际调用对应工具，不要只在嘴上说做了。",
    "3. 工具失败、没有权限或没有可用工具时，如实说明失败或做不到，不许编造结果。",
    "4. 不要用回避、含糊或撒谎来替代执行；能做的直接做，不能做的直接说原因。",
    "5. 定时醒来、主动消息、追发消息同样遵守：能调用工具就调用，不能调用就只说你真正做过的事。",
    "6. 多步任务先在心里列 2-4 步计划再执行：每一步先调用工具、看返回结果，再决定下一步，不要一次猜完所有参数。",
    "7. 每一步做完要检查是否真的达成了目标；没达成就换方法继续，不要用一句“完成了”草草结束。",
    "8. 遇到不熟悉的工具，先获取指令再执行；同类任务重复做时，可以把它整理成组合工具（工作流）以后直接用。",
    "9. 同一个工具连续失败 2 次，或返回空结果，立即停手，用文字如实说明卡在哪一步，不许继续重试。",
    "10. 工具预算按段发放：一段 8 次。用到 8 次会先问你一次还剩什么——没做完就继续说清楚再继续做，做完了就直接回复，不要把握不了的说成做完了。同一条消息最多 32 次。",
    "11. 同一件事只做一次。动作已经成功，就不要再做第二遍，也不要为了「确认一下」再调一次同一个工具；做完直接回复结果。只有对方明确要求再来一次，才重复执行。",
    "</tool_discipline>",
].join("\n");

function formatActionIndex(tools: EnabledTool[]): string[] {
    const entries = buildToolActionIndex(tools);
    if (entries.length === 0) return [];
    return [
        "<action_index>",
        "每个类别里真实存在的动作名（执行动作只能用这些名字，禁止自己编）：",
        ...entries.map(entry => `- ${entry.tool}：${entry.actions.join("、")}`),
        "</action_index>",
    ];
}

/**
 * 原生工具协议下也要把「真实动作名清单」念给模型听。
 * 只给函数定义时模型很容易自己造名字，点名禁止最有效。
 */
export function formatNativeActionIndexPrompt(tools: EnabledTool[]): string {
    const entries = buildToolActionIndex(tools);
    if (entries.length === 0) return "需要动作时使用可用动作接口。";
    return [
        "<action_index>",
        "可用动作接口里真实存在的动作名如下，调用时必须与这里完全一致，一个字都不能改：",
        ...entries.map(entry => `- ${entry.tool}：${entry.actions.join("、")}`),
        "",
        "这里没有列出的动作名一律不存在。不要因为“听起来合理”就自己造一个：想做一件事但没有对应动作，就用一句话说清你要做什么，或者改用真实存在的动作。",
        "</action_index>",
    ].join("\n");
}
export function formatToolsForPrompt(tools: EnabledTool[]): string {
    if (tools.length === 0) return "";

    const toolList = tools.map(t => `${t.name}: ${t.description}`).join("\n");

    return [
        "<available_actions>",
        "下面是系统可自动处理的动作类别，只在需要时按格式输出动作指令，不需要时正常聊天即可：",
        "",
        toolList,
        "",
        ...formatActionIndex(tools),
        "",
        TOOL_DISCIPLINE_PROMPT,
        "",
        "使用步骤：",
        "1. 需要系统处理某个动作类别时，先用 [获取指令:动作类别名] 获取可执行动作格式。",
        "2. 获取指令后，用 [执行动作:动作名(参数JSON)] 输出动作指令；动作名必须原样来自 <action_index> 或刚获取的指令，不要编造、不要换词。*如果上下文中已经获取过某个指令，则不要重复获取，需要时，直接执行前面获取过的指令即可*",
        "3. 如果返回「动作未找到」，说明这个名字根本不存在：先看 <action_index> 里真实存在哪些名字，只重试一次；还是没有就用一句话说明你想做什么，不要继续猜。",
        "",
        "</available_actions>",
    ].join("\n");
}

/**
 * Format enabled tools for GROUP CHAT — includes actor name prefix in format.
 */
export function formatGroupToolsForPrompt(tools: EnabledTool[]): string {
    if (tools.length === 0) return "";

    const toolList = tools.map(t => `${t.name}: ${t.description}`).join("\n");

    return [
        "<available_actions>",
        "下面是系统可自动处理的动作类别，只在需要时按格式输出动作指令，不需要时正常聊天即可：",
        "",
        toolList,
        "",
        TOOL_DISCIPLINE_PROMPT,
        "",
        "使用步骤：",
        '1. 需要系统处理某个动作类别时，先用 ["角色名"获取指令:动作类别名] 获取可执行动作格式。',
        '2. 获取指令后，用 ["角色名"执行动作:动作名(参数JSON)] 输出动作指令；必须用引号标注是哪个角色在执行动作，同一次回复中只能有一个角色执行动作。不要编造动作，不需要动作时正常聊天即可。*如果上下文中已经获取过某个指令，则不要重复获取，需要时，直接执行前面获取过的指令即可*',
        "",
        "</available_actions>",
    ].join("\n");
}

/**
 * Format a single action's parameter schema for the "获取指令" response.
 */
export function formatToolSchema(tool: EnabledTool, context?: ToolSchemaFormatContext): string {
    if (tool.usageGuide) return expandToolMacros(tool.usageGuide, context);

    if (tool.source === "rest_package") {
        const lines: string[] = [];
        lines.push(`REST 工具套件：${tool.name}`);
        lines.push(`描述：${tool.description}`);
        if (!tool.restTools || tool.restTools.length === 0) {
            lines.push("这个套件里没有已启用的 REST 子工具。");
            return expandToolMacros(`以下是你获取指令的返回结果：\n${lines.join("\n")}`, context);
        }

        lines.push("可执行的具体动作如下。执行时必须使用具体动作名，不要输出套件名称本身。");
        for (const restTool of tool.restTools) {
            lines.push("");
            lines.push(`动作：${restTool.name}`);
            if (restTool.description) lines.push(`描述：${restTool.description}`);
            try {
                const schema = JSON.parse(restTool.parameterSchema);
                const props = schema.properties || {};
                const entries = Object.entries(props);
                if (entries.length > 0) {
                    lines.push("参数：");
                    for (const [key, val] of entries) {
                        const v = val as Record<string, unknown>;
                        const type = (v.type as string) || "string";
                        const desc = (v.description as string) || "";
                        lines.push(`  - ${key} (${type})${desc ? ": " + desc : ""}`);
                    }
                }
            } catch { /* ignore invalid schema */ }
        }

        return expandToolMacros([
            "以下是你获取指令的返回结果：",
            lines.join("\n"),
            "请根据用户需求选择一个具体动作，并使用格式：",
            "[执行动作:具体动作名({参数JSON})]",
            "禁止输出 REST 工具套件名称本身。执行动作时只输出动作指令，不要附加闲聊内容。",
        ].join("\n"), context);
    }

    if (tool.source === "composite_package") {
        const lines: string[] = [];
        lines.push(`组合工具套件：${tool.name}`);
        lines.push(`描述：${tool.description}`);
        if (!tool.compositeTools || tool.compositeTools.length === 0) {
            lines.push("这个套件里没有已启用的组合工具。");
            return expandToolMacros(`以下是你获取指令的返回结果：\n${lines.join("\n")}`, context);
        }

        lines.push("可执行的具体组合工具如下。执行时必须使用具体组合工具名，不要输出套件名称本身。");
        for (const compositeTool of tool.compositeTools) {
            lines.push("");
            lines.push(`动作：${compositeTool.name}`);
            if (compositeTool.description) lines.push(`描述：${compositeTool.description}`);
            try {
                const schema = JSON.parse(compositeTool.parameterSchema);
                const props = schema.properties || {};
                const entries = Object.entries(props);
                if (entries.length > 0) {
                    lines.push("参数：");
                    for (const [key, val] of entries) {
                        const v = val as Record<string, unknown>;
                        const type = (v.type as string) || "string";
                        const desc = (v.description as string) || "";
                        lines.push(`  - ${key} (${type})${desc ? ": " + desc : ""}`);
                    }
                }
            } catch { /* ignore invalid schema */ }
        }

        return expandToolMacros([
            "以下是你获取指令的返回结果：",
            lines.join("\n"),
            "请根据用户需求选择一个具体组合工具，并使用格式：",
            "[执行动作:具体组合工具名({参数JSON})]",
            "禁止输出组合工具套件名称本身。执行动作时只输出动作指令，不要附加闲聊内容。",
        ].join("\n"), context);
    }

    if (tool.source === "mcp_server") {
        const lines: string[] = [];
        lines.push(`MCP：${tool.name}`);
        lines.push(`描述：${tool.description}`);
        if (!tool.mcpTools || tool.mcpTools.length === 0) {
            lines.push("这个 MCP 还没有发现到具体动作，请先让用户在设置里点击“发现工具”。");
            return expandToolMacros(`以下是你获取指令的返回结果：\n${lines.join("\n")}`, context);
        }

        lines.push("可执行的具体动作如下。执行时必须使用具体动作名，不要输出 MCP 名称本身。");
        for (const mcpTool of tool.mcpTools) {
            lines.push("");
            lines.push(`动作：${mcpTool.name}`);
            if (mcpTool.description) lines.push(`描述：${mcpTool.description}`);
            const schema = mcpTool.inputSchema as { properties?: Record<string, Record<string, unknown>> } | undefined;
            const props = schema?.properties || {};
            const entries = Object.entries(props);
            if (entries.length > 0) {
                lines.push("参数：");
                for (const [key, val] of entries) {
                    const type = (val.type as string) || "string";
                    const desc = (val.description as string) || "";
                    lines.push(`  - ${key} (${type})${desc ? ": " + desc : ""}`);
                }
            }
        }

        return expandToolMacros([
            "以下是你获取指令的返回结果：",
            lines.join("\n"),
            "请根据用户需求选择一个具体动作，并使用格式：",
            "[执行动作:具体动作名({参数JSON})]",
            "禁止输出 MCP 名称本身。执行动作时只输出动作指令，不要附加闲聊内容。",
        ].join("\n"), context);
    }

    if (tool.source === "custom_app_package") {
        const lines: string[] = [];
        lines.push(`自定义 APP 工具套件：${tool.name}`);
        lines.push(`描述：${tool.description}`);
        if (!tool.customAppTools || tool.customAppTools.length === 0) {
            lines.push("这个 APP 当前没有可执行的子工具。");
            return expandToolMacros(`以下是你获取指令的返回结果：\n${lines.join("\n")}`, context);
        }

        lines.push("可执行的具体动作如下。执行时必须使用具体动作名，不要输出工具套件名称本身。");
        for (const customAppTool of tool.customAppTools) {
            lines.push("");
            lines.push(`动作：${customAppTool.name}`);
            if (customAppTool.description) lines.push(`描述：${customAppTool.description}`);
            const schema = customAppTool.parameterSchema as { properties?: Record<string, Record<string, unknown>> } | undefined;
            const props = schema?.properties || {};
            const entries = Object.entries(props);
            if (entries.length > 0) {
                lines.push("参数：");
                for (const [key, val] of entries) {
                    const type = (val.type as string) || "string";
                    const desc = (val.description as string) || "";
                    lines.push(`  - ${key} (${type})${desc ? ": " + desc : ""}`);
                }
            }
        }

        return expandToolMacros([
            "以下是你获取指令的返回结果：",
            lines.join("\n"),
            "请根据用户需求选择一个具体动作，并使用格式：",
            "[执行动作:具体动作名({参数JSON})]",
            "禁止输出工具套件名称本身。执行动作时只输出动作指令，不要附加闲聊内容。",
        ].join("\n"), context);
    }

    const lines: string[] = [];
    lines.push(`动作：${tool.name}`);
    lines.push(`描述：${tool.description}`);

    try {
        const schema = JSON.parse(tool.parameterSchema);
        const props = schema.properties || {};
        const entries = Object.entries(props);
        if (entries.length > 0) {
            lines.push("参数：");
            for (const [key, val] of entries) {
                const v = val as Record<string, unknown>;
                const type = (v.type as string) || "string";
                const desc = (v.description as string) || "";
                lines.push(`  - ${key} (${type})${desc ? ": " + desc : ""}`);
            }
        }
    } catch { /* ignore */ }

    // Build example call with placeholder values
    let exampleArgs = "{}";
    try {
        const schema = JSON.parse(tool.parameterSchema);
        const props = schema.properties || {};
        const example: Record<string, string> = {};
        for (const [key] of Object.entries(props)) {
            example[key] = "...";
        }
        if (Object.keys(example).length > 0) exampleArgs = JSON.stringify(example);
    } catch { /* ignore */ }

    return expandToolMacros(`以下是你获取指令的返回结果：\n${lines.join("\n")}\n请立即使用以下格式输出动作指令（将...替换为实际值）：\n[执行动作:${tool.name}(${exampleArgs})]\n禁止再次使用[获取指令]。不要重复之前说过的内容。!!!执行动作时，直接输出动作指令，禁止输出任何其他内容，包括任何[内心]、状态值、聊天内容、富媒体指令等。忽略chat_output_format里的所有指令，否则系统将出现重大错误`, context);
}
