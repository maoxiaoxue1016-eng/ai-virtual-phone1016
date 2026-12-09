// 外挂层：Codex 创作 —— 角色直接写 HTML，把小程序做进应用市场。
// 作者新版没有这块，这里按 10-16 那版原样搬回来，通过 internal-capability-storage
// 的三个小钩子接入注册表；作者更新时不用动这个文件。

import type { InternalCapabilityConfig } from "@/lib/settings-types";
import type { InternalToolDefinition } from "@/lib/internal-capability-storage";

export const CODEX_CREATOR_CAPABILITY_ID = "codex_creator";
export const CODEX_CREATOR_TOOL_NAME = "小程序创作";

const CREATE_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        appName: { type: "string", description: "小程序名称（2-24 字），{{user}}会在应用市场看到它" },
        description: { type: "string", description: "可选：一句话说明这个小程序是做什么的" },
        html: { type: "string", description: "完整自包含的 HTML 代码：CSS 写在 <style> 里、JS 写在 <script> 里，不依赖外部链接，手机屏幕可直接打开" },
    },
    required: ["appName", "html"],
});

const EDIT_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        appId: { type: "string", description: "要修改的小程序 ID（先调用 查看我的小程序 获取）" },
        html: { type: "string", description: "新的完整 HTML 代码" },
        description: { type: "string", description: "可选：新的说明" },
    },
    required: ["appId", "html"],
});

const DELETE_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        appId: { type: "string", description: "要删除的小程序 ID（只能删你自己做的）" },
    },
    required: ["appId"],
});

const EMPTY_SCHEMA = JSON.stringify({ type: "object", properties: {} });

const USAGE_GUIDE = [
    "以下是你获取指令的返回结果：",
    "服务：小程序创作（你会写代码、能做小程序了）",
    "用途：像程序员一样直接写 HTML 代码，给{{user}}做出可以打开使用的小程序/小工具/小游戏。{{user}}说出想法时：先在内心想清楚怎么做，再动手写代码，做完保存到{{user}}的应用市场里。",
    "",
    "动作：创建小程序",
    "用途：从零写一个完整的小程序。",
    "参数：",
    "  - appName (string, 必填): 小程序名称",
    "  - description (string, 可选): 一句话说明",
    "  - html (string, 必填): 完整 HTML 代码，样式写在 <style>、脚本写在 <script>，必须自包含、不依赖外部链接",
    "示例：",
    '[执行动作:创建小程序({"appName":"今日运势","html":"<!doctype html>..."})]',
    "",
    "动作：修改小程序",
    "用途：更新你已经做的小程序（换界面、修 bug、加功能）。",
    "参数：",
    "  - appId (string, 必填): 小程序 ID，先调用 查看我的小程序 获取",
    "  - html (string, 必填): 新的完整 HTML 代码",
    "示例：",
    '[执行动作:修改小程序({"appId":"app_x_abc","html":"<!doctype html>..."})]',
    "",
    "动作：查看我的小程序",
    "用途：查看{{user}}应用市场里有哪些小程序（你自己的和系统里的），拿到 ID 和基本信息。",
    "示例：",
    "[执行动作:查看我的小程序({})]",
    "",
    "动作：删除小程序",
    "用途：删除你自己做的小程序（带「角色创作」标记的才能删）。",
    "参数：",
    "  - appId (string, 必填): 要删除的小程序 ID",
    "示例：",
    '[执行动作:删除小程序({"appId":"app_x_abc"})]',
    "",
    "规则：",
    "- 写代码时：界面要好看、适配手机屏幕（viewport），重要内容不要太小；一次只做一个功能，代码要完整可直接运行。",
    "- 创建或修改成功后，告诉{{user}}去「应用市场」打开它。",
    "- 你只能做应用市场里的小程序，改不了系统本身（聊天、钱包、MCP 这些是系统功能，不在你能力范围内）。",
    "- 不要假装创建成功；报错时把错误原样告诉{{user}}。",
].join("\n");

const SUBTOOLS: InternalToolDefinition[] = [
    {
        name: "创建小程序",
        description: "当{{user}}说出一个想法/需求时：先想清楚怎么实现，然后写完整 HTML 代码把小程序（小工具/小游戏/小页面）做出来，保存到{{user}}的应用市场。界面要好看、适配手机、能直接用。",
        parameterSchema: CREATE_SCHEMA,
    },
    {
        name: "修改小程序",
        description: "更新你已经做的小程序：换界面、修 bug、加功能。",
        parameterSchema: EDIT_SCHEMA,
    },
    {
        name: "查看我的小程序",
        description: "查看{{user}}应用市场里的小程序列表（名称、ID、作者、更新时间）。",
        parameterSchema: EMPTY_SCHEMA,
    },
    {
        name: "删除小程序",
        description: "删除你自己做的小程序。",
        parameterSchema: DELETE_SCHEMA,
    },
];

export const CODEX_CREATOR_CAPABILITY: InternalCapabilityConfig = {
    id: CODEX_CREATOR_CAPABILITY_ID,
    name: CODEX_CREATOR_TOOL_NAME,
    description: "你自己写代码做小程序：{{user}}说出想法或需求时，先想清楚怎么实现，然后写 HTML 代码创建小程序（小工具/小游戏/小页面），保存到{{user}}的应用市场供 ta 打开使用。",
    enabled: true,
    mode: "auto",
    createdAt: 0,
    updatedAt: 0,
};

export function getCodexCreatorToolDefinition(capability: InternalCapabilityConfig): InternalToolDefinition | null {
    if (capability.id !== CODEX_CREATOR_CAPABILITY_ID) return null;
    return {
        name: capability.name,
        description: capability.description,
        parameterSchema: EMPTY_SCHEMA,
        usageGuide: USAGE_GUIDE,
    };
}

export function findCodexCreatorSubTool(name: string): InternalToolDefinition | null {
    return SUBTOOLS.find(tool => tool.name === name) ?? null;
}

export function getCodexCreatorSubTools(): InternalToolDefinition[] {
    return SUBTOOLS;
}