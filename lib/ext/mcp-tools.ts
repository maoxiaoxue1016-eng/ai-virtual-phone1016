// 外挂层：MCP 管理工具的执行（角色自己在聊天里连接/刷新/开关/删除 MCP）。
// 只改「这个角色自己的」MCP 列表，不动全局配置。

import type { ToolCall, ToolExecutionContext, ToolResult } from "@/lib/tool-executor";
import { getInternalCapability } from "@/lib/internal-capability-storage";
import {
    createMcpServer,
    loadMcpServersForCharacter,
    loadOwnMcpServers,
    saveMcpServers,
} from "@/lib/tool-storage";
import type { McpServerConfig } from "@/lib/settings-types";
import { MCP_MANAGER_CAPABILITY_ID } from "./mcp-capability";

function isChatContext(context?: ToolExecutionContext): context is ToolExecutionContext & { characterId: string } {
    return Boolean(
        context?.characterId
        && (
            (context.appId === "chat" && context.sourceEngine === "chat")
            || (context.appId === "group_chat" && context.sourceEngine === "group_chat")
        ),
    );
}

function ok(name: string, data: string, notice: string): ToolResult {
    return { name, success: true, data, continueConversation: true, persistToHistory: true, userNotice: notice };
}

function fail(name: string, error: string): ToolResult {
    return { name, success: false, error, continueConversation: true, persistToHistory: true, userNotice: error };
}

function normalizeUrl(raw: unknown): string {
    let v = String(raw ?? "").trim();
    if (!v) return "";
    if (!/^https?:\/\//i.test(v)) v = "https://" + v;
    try {
        const u = new URL(v);
        if (!u.hostname) return "";
        return u.toString().replace(/\/+$/, "");
    } catch {
        return "";
    }
}

function buildHeaders(token: unknown, header: unknown): Record<string, string> {
    const headers: Record<string, string> = {};
    const rawHeader = String(header ?? "").trim();
    if (rawHeader) {
        const idx = rawHeader.indexOf(":");
        if (idx > 0) headers[rawHeader.slice(0, idx).trim()] = rawHeader.slice(idx + 1).trim();
    }
    const rawToken = String(token ?? "").trim();
    if (rawToken) headers.Authorization = /^Bearer\s/i.test(rawToken) ? rawToken : "Bearer " + rawToken;
    return headers;
}

function findServer(list: McpServerConfig[], key: unknown): McpServerConfig | null {
    const k = String(key ?? "").trim().toLowerCase();
    if (!k) return null;
    return list.find(server => (
        server.id.toLowerCase() === k
        || server.name.toLowerCase() === k
        || server.url.toLowerCase() === k
        || server.url.toLowerCase().includes(k)
    )) ?? null;
}

async function discoverTools(server: McpServerConfig): Promise<{ tools: McpServerConfig["discoveredTools"]; error?: string }> {
    try {
        const mod = await import("@/lib/tool-executor");
        const tools = await mod.discoverMcpTools(server.url, server);
        return {
            tools: tools.map(tool => ({ name: tool.name, description: tool.description, inputSchema: tool.inputSchema })),
        };
    } catch (err) {
        return { tools: [], error: err instanceof Error ? err.message : String(err) };
    }
}

function describeTools(server: McpServerConfig): string {
    const tools = server.discoveredTools || [];
    if (!tools.length) return "（还没拉到工具）";
    const names = tools.slice(0, 30).map(tool => tool.name).join("、");
    return tools.length > 30 ? names + " 等 " + tools.length + " 个" : names;
}

export function isExtMcpToolName(name: string): boolean {
    return name === "MCP管理"
        || name === "部署MCP"
        || name === "接入MCP"
        || name === "连接MCP"
        || name === "MCP部署"
        || name === "添加MCP服务器"
        || name === "MCP服务器列表"
        || name === "刷新MCP工具"
        || name === "开关MCP服务器"
        || name === "删除MCP服务器";
}

export async function executeExtMcpTool(call: ToolCall, context?: ToolExecutionContext): Promise<ToolResult> {
    const capability = getInternalCapability(MCP_MANAGER_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") {
        return fail(call.name, "MCP 管理能力未启用");
    }
    if (!isChatContext(context)) {
        return fail(call.name, "当前场景不支持管理 MCP");
    }
    const characterId = context.characterId;
    const args = call.args && typeof call.args === "object" ? call.args : {};
    // 直接喊能力名字（没给具体动作）时，等价于「列一下现在的服务器」
    const action = call.name === "MCP管理"
        ? "MCP服务器列表"
        : (call.name === "部署MCP" || call.name === "接入MCP" || call.name === "连接MCP" || call.name === "MCP部署")
            ? "添加MCP服务器"
            : call.name;

    try {
        if (action === "MCP服务器列表") {
            const own = loadOwnMcpServers(characterId);
            const effective = loadMcpServersForCharacter(characterId);
            if (!effective.length) return ok(call.name, "现在还没有任何 MCP 服务器。把地址（和授权码）给我，我来接。", "MCP列表为空");
            const ownIds = new Set(own.map(server => server.id));
            const lines = ["当前可用 MCP 服务器 " + effective.length + " 台："];
            for (const server of effective) {
                lines.push(
                    "- " + server.name + "（" + (ownIds.has(server.id) ? "你自己的" : "用户共享") + "）"
                    + " | " + (server.enabled ? "已启用" : "已停用")
                    + " | " + server.url
                    + " | 工具：" + describeTools(server),
                );
            }
            return ok(call.name, lines.join("\n"), "已列出 " + effective.length + " 台 MCP 服务器");
        }

        if (action === "添加MCP服务器") {
            const url = normalizeUrl(args.url);
            if (!url) return fail(call.name, "缺少有效的 MCP 地址 url");
            const name = String(args.name ?? "").trim() || new URL(url).hostname;
            const headers = buildHeaders(args.token, args.header);
            const direct = args.direct === true || String(args.direct ?? "").toLowerCase() === "true";
            const own = loadOwnMcpServers(characterId);
            let server = findServer(own, url) || findServer(own, name);
            if (!server) {
                server = createMcpServer(name, url);
                own.push(server);
            }
            server.name = name;
            server.url = url;
            server.enabled = true;
            server.characterId = characterId;
            if (Object.keys(headers).length) server.headers = headers;
            if (direct) server.directFetch = true;
            server.updatedAt = Date.now();
            saveMcpServers(own, characterId);

            const found = await discoverTools(server);
            server.discoveredTools = found.tools || [];
            server.updatedAt = Date.now();
            saveMcpServers(own, characterId);

            if (found.error) {
                return ok(
                    call.name,
                    "服务器「" + name + "」已保存并启用，但没拉到工具列表：" + found.error
                    + "\n可以检查地址/授权码，或让我「刷新MCP工具」再试。",
                    "MCP 已保存，工具列表待刷新",
                );
            }
            if (!(found.tools || []).length) {
                return ok(
                    call.name,
                    "服务器「" + name + "」已保存并启用，但它没有返回任何工具。",
                    "MCP 已保存，但没有工具",
                );
            }
            return ok(
                call.name,
                "服务器「" + name + "」已接好，拉到 " + found.tools!.length + " 个工具：" + describeTools(server),
                "MCP「" + name + "」已连接",
            );
        }

        const key = args.server ?? args.name ?? args.url ?? args.id;
        const own = loadOwnMcpServers(characterId);
        const server = findServer(own, key);
        if (!server) return fail(call.name, "没找到这台 MCP 服务器：" + String(key ?? ""));

        if (action === "刷新MCP工具") {
            const found = await discoverTools(server);
            server.discoveredTools = found.tools || [];
            server.updatedAt = Date.now();
            saveMcpServers(own, characterId);
            if (found.error) return fail(call.name, "刷新失败：" + found.error);
            return ok(
                call.name,
                "「" + server.name + "」现在有 " + (found.tools || []).length + " 个工具：" + describeTools(server),
                "MCP 工具已刷新",
            );
        }

        if (action === "开关MCP服务器") {
            const enabled = args.enabled === true || String(args.enabled ?? "").toLowerCase() === "true";
            server.enabled = enabled;
            server.updatedAt = Date.now();
            saveMcpServers(own, characterId);
            return ok(call.name, "「" + server.name + "」已" + (enabled ? "启用" : "停用") + "。", "MCP 已" + (enabled ? "启用" : "停用"));
        }

        if (action === "删除MCP服务器") {
            saveMcpServers(own.filter(item => item.id !== server.id), characterId);
            return ok(call.name, "「" + server.name + "」已从你的列表移除。", "MCP 已删除");
        }

        return fail(call.name, "未知的 MCP 动作");
    } catch (err) {
        return fail(call.name, "MCP 操作失败：" + (err instanceof Error ? err.message : String(err)));
    }
}
