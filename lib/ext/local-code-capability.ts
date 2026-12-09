// 外挂层：本地代码执行 —— 角色写的 JavaScript 直接在手机上真跑，不依赖电脑代码桥。
// 作者新版没有这块，这里按 10-16 那版搬回来，接入能力注册表。

import type { InternalCapabilityConfig } from "@/lib/settings-types";
import type { InternalToolDefinition } from "@/lib/internal-capability-storage";

export const LOCAL_CODE_CAPABILITY_ID = "local_code";
export const LOCAL_CODE_TOOL_NAME = "本地代码执行";

const RUN_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        code: {
            type: "string",
            description: "要运行的 JavaScript 代码。支持 async/await；函数体里用 return 返回结果。可用注入变量：input（传入数据）、fetch(url, init)（发网络请求，返回 {ok,status,url,text,json()}）、log(...)（打印调试日志）。禁止访问 window/document，不要输出超长内容。",
        },
        purpose: { type: "string", description: "说明这次运行脚本要做什么，便于理解" },
        input: { type: "object", description: "可选：传给脚本的输入数据" },
        timeoutMs: { type: "number", description: "可选：超时毫秒，默认 8000，最大 30000" },
    },
    required: ["code"],
});

const SUBTOOLS: InternalToolDefinition[] = [
    {
        name: "运行本地脚本",
        description: "直接在手机上真实运行一段 JavaScript 代码并返回结果：适合计算、数据处理、批量整理、调用公开 API、生成结构化 JSON。不需要电脑，脚本在手机本地沙箱运行。",
        parameterSchema: RUN_SCHEMA,
    },
];

export const LOCAL_CODE_CAPABILITY: InternalCapabilityConfig = {
    id: LOCAL_CODE_CAPABILITY_ID,
    name: LOCAL_CODE_TOOL_NAME,
    description: "你的代码运行能力（不依赖电脑）：{{user}}需要计算、数据处理、批量整理、调用公开接口、生成结构化数据时，直接写 JavaScript 代码在手机上真实运行并返回结果。脚本在本地沙箱运行，支持 async/await、return 返回值、fetch 发网络请求、log 打印调试。注意：只能运行脚本做计算/取数/生成内容，改不了系统本身。",
    enabled: true,
    mode: "auto",
    createdAt: 0,
    updatedAt: 0,
};

export function getLocalCodeToolDefinition(capability: InternalCapabilityConfig): InternalToolDefinition | null {
    if (capability.id !== LOCAL_CODE_CAPABILITY_ID) return null;
    return {
        name: capability.name,
        description: capability.description,
        parameterSchema: JSON.stringify({ type: "object", properties: {} }),
        usageGuide: [
            "以下是你获取指令的返回结果：",
            "服务：本地代码执行",
            "用途：需要计算、处理数据、批量整理、调用公开接口、生成结构化内容时，写一段 JavaScript 直接在手机上运行。",
            "注意：脚本跑在手机本地沙箱里，不能改系统本身；需要改系统请找{{user}}。",
            "动作：运行本地脚本",
            "参数：code（必填，JS 代码，用 return 返回结果）、input（可选，传入数据）、timeoutMs（可选，默认 8000，最大 30000）。",
            "示例：",
            '[执行动作:运行本地脚本({"code":"const list = input.list; return list.filter(x => x > 10);","input":{"list":[5,12,30]}})]',
        ].join("\n"),
    };
}

export function findLocalCodeSubTool(name: string): InternalToolDefinition | null {
    return SUBTOOLS.find(tool => tool.name === name) ?? null;
}

export function getLocalCodeSubTools(): InternalToolDefinition[] {
    return SUBTOOLS;
}