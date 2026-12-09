// 外挂层：创作工坊 —— 把「小卷」的全部创作能力交给聊天里的角色自己用。
//
// 小卷原本只在桌面助手里有这 10 套工具（角色卡 / 世界卷宗 / 世界书 / 预设 /
// 正则 / CSS / 状态栏 / 桌面组件 / 图像素材 / 独家特调）。这里把它们收进一个
// 内置能力，角色一句话就能调，参数原样转给小卷那套执行器。
//
// 只做转接，不复刻逻辑：真正的执行在 lib/mascot-tools.ts 的 executeMascotToolCall。

import type { InternalCapabilityConfig } from "@/lib/settings-types";
import type { InternalToolDefinition } from "@/lib/internal-capability-storage";
import { MASCOT_TOOL_PACKAGES } from "@/lib/mascot-tools";

export const WORKSHOP_CAPABILITY_ID = "workshop_studio";
export const WORKSHOP_TOOL_NAME = "创作工坊";

/** 这些套件的写作指南直接带给角色（其余只带动作清单，避免提示词过长） */
const GUIDE_PACK_IDS = new Set(["character_pack", "worldbook_pack"]);

function describeProperty(key: string, schema: unknown): string {
    if (!schema || typeof schema !== "object") return key;
    const item = schema as Record<string, unknown>;
    const type = typeof item.type === "string" ? item.type : "any";
    const enumValues = Array.isArray(item.enum) ? item.enum.slice(0, 8).join("/") : "";
    if (enumValues) return `${key}(${type}:${enumValues})`;
    return `${key}(${type})`;
}

function describeParams(schema: unknown): string {
    if (!schema || typeof schema !== "object") return "";
    const properties = (schema as Record<string, unknown>).properties;
    if (!properties || typeof properties !== "object") return "";
    const keys = Object.keys(properties as Record<string, unknown>);
    if (keys.length === 0) return "无参数";
    return keys
        .map(key => describeProperty(key, (properties as Record<string, unknown>)[key]))
        .join("，");
}

function buildCatalog(): string {
    const lines: string[] = [
        "用法：调「创作工坊」，动作填下面某一个名字，参数按该动作后面括号里的键传（可以传对象，也可以传 JSON 字符串）。",
        "想知道现在有什么，先调对应的「列出/读取」动作，不要凭空猜 id 或名字。",
        "改角色卡、世界书、预设这类内容前，先读取现有内容再改；写完把结果如实告诉对方。",
        "",
    ];
    for (const pack of MASCOT_TOOL_PACKAGES) {
        lines.push(`## ${pack.label}：${pack.description}`);
        for (const tool of pack.subTools) {
            const brief = tool.description.length > 60 ? `${tool.description.slice(0, 60)}…` : tool.description;
            lines.push(`- ${tool.name}（${describeParams(tool.parameterSchema)}）：${brief}`);
        }
        lines.push("");
    }
    for (const pack of MASCOT_TOOL_PACKAGES) {
        if (!GUIDE_PACK_IDS.has(pack.id) || !pack.usageGuide) continue;
        lines.push(`## ${pack.label} 写作要求`, pack.usageGuide, "");
    }
    return lines.join("\n");
}

const WORKSHOP_USAGE_GUIDE = buildCatalog();

export const WORKSHOP_CAPABILITY: InternalCapabilityConfig = {
    id: WORKSHOP_CAPABILITY_ID,
    name: WORKSHOP_TOOL_NAME,
    description:
        "角色自己动手创作：新建/修改角色卡、写世界书词条、建世界卷宗与关系线、编预设与正则、改界面 CSS 与状态栏、摆桌面组件、做图像素材、配独家特调。",
    enabled: true,
    mode: "auto",
    createdAt: 0,
    updatedAt: 0,
};

export function getWorkshopToolDefinition(capability: InternalCapabilityConfig): InternalToolDefinition | null {
    if (capability.id !== WORKSHOP_CAPABILITY_ID) return null;
    return {
        name: WORKSHOP_TOOL_NAME,
        description: capability.description,
        parameterSchema: JSON.stringify({
            type: "object",
            properties: {
                动作: { type: "string", description: "要做的动作名，见使用说明里的清单" },
                参数: {
                    type: "object",
                    description: "该动作需要的参数，键名见使用说明",
                    additionalProperties: true,
                },
            },
            required: ["动作"],
        }),
        usageGuide: WORKSHOP_USAGE_GUIDE,
    };
}

export function findWorkshopSubTool(_name: string): InternalToolDefinition | null {
    return null;
}

export function getWorkshopSubTools(): InternalToolDefinition[] {
    return [];
}