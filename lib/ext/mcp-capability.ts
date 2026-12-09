// 外挂层：MCP 管理（角色自己连接 / 刷新 / 开关 / 删除 MCP 服务器）。
// 与作者新版解耦：能力定义 + 执行都在这里，主工程只留注册与一行调用。

import type { InternalCapabilityConfig } from "@/lib/settings-types";
import type { InternalToolDefinition } from "@/lib/internal-capability-storage";

export const MCP_MANAGER_CAPABILITY_ID = "mcp_manager";

const MCP_USAGE_GUIDE = [
    "以下是你获取指令的返回结果：",
    "服务：MCP 管理（你自己连接外部工具服务器）",
    "当{{user}}问「能不能部署/接入/连接 MCP」时：不要说不能，也不要说没有这个功能。先要 MCP 地址和授权码（缺哪个问哪个），拿到后直接执行「添加MCP服务器」。只有服务器本身没有部署、给不出地址时，才说明需要先有地址。",
    "用途：把你从{{user}}那里拿到的 MCP 地址（和授权码/token）接进来，之后就能直接调用那台服务器提供的工具。",
    "",
    "重要说明：",
    "- 先「添加MCP服务器」，成功后再「MCP服务器列表」确认工具已经拉到。",
    "- 常见地址以 /mcp 或 /sse 结尾；本机/内网地址把 direct 设为 true。",
    "- 需要授权码时，把 token 一起传；也可以传 header（如 \"Authorization: Bearer xxx\"）。",
    "- 工具拉取失败不代表地址错：有些服务器要先在网页里登录授权，或需要 direct 模式。",
    "- 对外发布、付款等动作仍要先跟{{user}}确认。",
    "",
    "动作：添加MCP服务器",
    "描述：连接一台 MCP 服务器并自动拉取它的工具列表；同名/同地址会直接更新，不会重复添加。",
    "参数：",
    "  - url (string, 必填)：MCP 服务器地址，如 https://example.com/mcp",
    "  - name (string)：给这台服务器起的名字，不填按域名生成",
    "  - token (string)：授权码；会作为 Authorization: Bearer <token> 发送",
    "  - header (string)：自定义请求头，格式 \"名称: 值\"",
    "  - direct (boolean)：true = 手机浏览器直连（本机/内网 MCP 用）",
    "示例：",
    '[执行动作:添加MCP服务器({"name":"我的工具","url":"https://example.com/mcp","token":"xxxx"})]',
    "",
    "动作：MCP服务器列表",
    "描述：查看你当前能用的 MCP 服务器、是否启用、各自拉到了哪些工具。",
    "示例：",
    '[执行动作:MCP服务器列表({})]',
    "",
    "动作：刷新MCP工具",
    "描述：重新拉取某台服务器的工具列表（服务器更新了工具、或第一次没拉到时用）。",
    "参数：",
    "  - server (string, 必填)：服务器名字、地址或 id",
    "示例：",
    '[执行动作:刷新MCP工具({"server":"我的工具"})]',
    "",
    "动作：开关MCP服务器",
    "描述：启用或停用一台服务器。停用后它的工具不再出现在你的工具箱里。",
    "参数：",
    "  - server (string, 必填)：服务器名字、地址或 id",
    "  - enabled (boolean, 必填)：true 启用 / false 停用",
    "示例：",
    '[执行动作:开关MCP服务器({"server":"我的工具","enabled":false})]',
    "",
    "动作：删除MCP服务器",
    "描述：从你的列表里移除一台 MCP 服务器。",
    "参数：",
    "  - server (string, 必填)：服务器名字、地址或 id",
    "示例：",
    '[执行动作:删除MCP服务器({"server":"我的工具"})]',
].join("\n");

const MCP_SUBTOOLS: InternalToolDefinition[] = [
    {
        name: "添加MCP服务器",
        description: "连接一台 MCP 服务器并自动拉取工具列表；同名/同地址会更新而不是重复添加。",
        parameterSchema: JSON.stringify({
            type: "object",
            properties: {
                url: { type: "string", description: "MCP 服务器地址，通常以 /mcp 或 /sse 结尾" },
                name: { type: "string", description: "服务器名字，不填按域名生成" },
                token: { type: "string", description: "授权码，会作为 Authorization: Bearer <token>" },
                header: { type: "string", description: "自定义请求头，格式：名称: 值" },
                direct: { type: "boolean", description: "true = 手机浏览器直连（本机/内网 MCP 用）" },
            },
            required: ["url"],
        }),
    },
    {
        name: "MCP服务器列表",
        description: "查看你当前能用的 MCP 服务器、启用状态和已拉到的工具。",
        parameterSchema: JSON.stringify({ type: "object", properties: {} }),
    },
    {
        name: "刷新MCP工具",
        description: "重新拉取某台 MCP 服务器的工具列表。",
        parameterSchema: JSON.stringify({
            type: "object",
            properties: { server: { type: "string", description: "服务器名字、地址或 id" } },
            required: ["server"],
        }),
    },
    {
        name: "开关MCP服务器",
        description: "启用或停用一台 MCP 服务器。",
        parameterSchema: JSON.stringify({
            type: "object",
            properties: {
                server: { type: "string", description: "服务器名字、地址或 id" },
                enabled: { type: "boolean", description: "true 启用 / false 停用" },
            },
            required: ["server", "enabled"],
        }),
    },
    {
        name: "删除MCP服务器",
        description: "从你的列表里移除一台 MCP 服务器。",
        parameterSchema: JSON.stringify({
            type: "object",
            properties: { server: { type: "string", description: "服务器名字、地址或 id" } },
            required: ["server"],
        }),
    },
];

export const MCP_MANAGER_CAPABILITY: InternalCapabilityConfig = {
    id: MCP_MANAGER_CAPABILITY_ID,
    name: "MCP管理",
    description: "你自己连接外部 MCP 工具服务器（用户说部署 MCP、接入 MCP、连接 MCP 都是这个）：拿到地址和授权码后可以添加、刷新工具列表、开关和删除。接好后服务器提供的工具会直接出现在你的工具箱里。用户问能不能部署/接入 MCP 时，不要说不能，先把地址和授权码要过来，然后执行「添加MCP服务器」。",
    enabled: true,
    mode: "auto",
    createdAt: 0,
    updatedAt: 0,
};

export function getMcpToolDefinition(capability: InternalCapabilityConfig): InternalToolDefinition | null {
    if (capability.id !== MCP_MANAGER_CAPABILITY_ID) return null;
    return {
        name: capability.name,
        description: capability.description,
        parameterSchema: "{}",
        usageGuide: MCP_USAGE_GUIDE,
    };
}

export function findMcpSubTool(name: string): InternalToolDefinition | null {
    return MCP_SUBTOOLS.find(tool => tool.name === name) ?? null;
}

export function getMcpSubTools(): InternalToolDefinition[] {
    return MCP_SUBTOOLS;
}
