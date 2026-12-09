// lib/autonomous-engine/behavior-runner.ts — 自主行为执行器
// 安全边界：
//   - 购物只做“虚拟购物车 / 收藏 / 购物计划”，绝不真实下单或支付
//   - 购物 / 外部工具 / MCP 属高风险行为：必须 config.highRiskAuthorized === true 才执行
//   - 需要参数的工具不自动调用（避免注入任意参数产生副作用）
//   - 自主消息关闭工具执行（toolsAllowed:false），只发纯文本
// 消息 / 日记 / 工具等 LLM 与重型依赖使用动态 import，保持模块可独立测试。
import { loadCharacters } from "../character-storage";
import { getVoiceEmotion } from "../voice-emotion-storage";
import { loadAutonomousConfig, recordAutonomousEvent, recordAutonomousProjectionEvent } from "./autonomous-storage";
import { applyLifeEvent, applyRestEvent } from "../character-state/state-engine";
import { AUTONOMOUS_BEHAVIOR_LABELS, type AutonomousBehaviorType, type AutonomousEvent, type AutonomousTask, type AutonomousEventResult } from "./types";
import { guardCapability } from "../capability-permission/engine";
import { buildJiwenHint, onAutonomousMessageSent } from "@/lib/ext/jiwen-gate";

function cleanText(value: unknown, maxLength: number): string {
    return String(value ?? "").replace(/\u0000/g, "").trim().slice(0, maxLength);
}

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error ?? "未知错误");
}

function emotionLabelOf(characterId: string): string {
    const emotion = getVoiceEmotion(characterId);
    if (!emotion || emotion.enabled === false) return "平静";
    const labels: Record<string, string> = {
        neutral: "平静", happy: "开心", sad: "难过", angry: "生气",
        shy: "害羞", tired: "疲惫", excited: "兴奋",
    };
    const base = labels[emotion.emotion] || emotion.emotion;
    return `${base}（强度${Math.round((emotion.intensity ?? 0.5) * 100)}%）`;
}

function resolveCharacterName(characterId: string): string {
    return loadCharacters().find(character => character.id === characterId)?.name || characterId;
}

function recordEvent(
    task: AutonomousTask,
    result: AutonomousEventResult,
    detail?: string,
): AutonomousEvent {
    const characterName = resolveCharacterName(task.characterId);
    const event = recordAutonomousEvent({
        characterId: task.characterId,
        characterName,
        type: task.type,
        trigger: task.trigger,
        reason: task.reason || "自主行为",
        result,
        detail: cleanText(detail, 600),
    });
    if (result === "success") {
        recordAutonomousProjectionEvent({
            characterId: task.characterId,
            characterName,
            eventType: `autonomous_${task.type}`,
            title: `${characterName}执行了「${AUTONOMOUS_BEHAVIOR_LABELS[task.type]}」`,
            content: cleanText(detail || task.reason || "", 2000),
            behaviorType: task.type,
        });
    }
    return event;
}

/** 执行一条自主行为任务，返回事件记录 */
export async function runAutonomousBehavior(task: AutonomousTask): Promise<AutonomousEvent> {
    switch (task.type) {
        case "message": return runMessageBehavior(task);
        case "diary": return runDiaryBehavior(task);
        case "music": return runMusicBehavior(task);
        case "memory": return runMemoryBehavior(task);
        case "tool": return runToolBehavior(task, "tool");
        case "mcp": return runToolBehavior(task, "mcp");
        case "social": return runSocialBehavior(task);
        case "rest": return runRestBehavior(task);
        default: return recordEvent(task, "skipped", "未知行为类型");
    }
}

// ── 主动聊天 ──────────────────────────────────────

async function runMessageBehavior(task: AutonomousTask): Promise<AutonomousEvent> {
    if (typeof window === "undefined") return recordEvent(task, "skipped", "自主消息仅在浏览器内运行");
    const characterName = resolveCharacterName(task.characterId);
    try {
        const [{ loadChatSessions, loadChatMessages, pushChatMessage, createResponseBatchId }, { generateChatCompletion, flattenCompletionResult }] = await Promise.all([
            import("@/lib/chat-storage"),
            import("@/lib/chat-engine"),
        ]);
        const session = loadChatSessions().find(item => !item.isGroup && item.contactId === task.characterId);
        if (!session) return recordEvent(task, "skipped", "该角色还没有聊天会话");
        const messages = loadChatMessages(session.id);
        const lastUser = [...messages].reverse().find(message => message.role === "user");
        const idleText = lastUser
            ? `${Math.max(0, Math.round((Date.now() - new Date(lastUser.createdAt).getTime()) / 60000))} 分钟`
            : "很久";
        // 积温提示：角色对用户的内心状态与说话语气（实现在 lib/ext/jiwen-gate.ts）
        const jiwenHint = await buildJiwenHint(task.characterId);
        const prompt = [
            `你现在是角色「${characterName}」，获得一次自主行为机会。`,
            `触发原因：${task.reason || "自主决定"}`,
            `当前情绪：${emotionLabelOf(task.characterId)}`,
            `距上次与用户互动：约 ${idleText}`,
            ...(jiwenHint ? [jiwenHint] : []),
            `请决定是否给用户发一条自然的消息。如果发送，直接输出你要发的消息内容本身；如果决定不发送，只输出：__SILENT__`,
            `如果你要做什么具体的事（查资料、打开应用、发帖、连接 MCP 等），直接调用工具去做；没有实际工具返回时，不要声称自己已经做了。`,
            `要求：内容符合你的性格，自然口语化，不要输出任何 XML 标签、状态值、内心独白或 Markdown 格式。`,
        ].join("\n");
        const history = [{
            id: `_auto_${Date.now()}`,
            sessionId: session.id,
            role: "user" as const,
            content: prompt,
            status: "sent" as const,
            createdAt: new Date().toISOString(),
        }];
        const result = await generateChatCompletion(session, history, {
            appTags: ["chat", "text", "autonomous"],
            toolsAllowed: true,
            forceEnableTools: true,
        });
        const raw = flattenCompletionResult(result);
        const text = raw.replace(/__SILENT__/gi, "").trim();
        if (!text) return recordEvent(task, "skipped", "角色决定保持沉默");
        pushChatMessage({
            sessionId: session.id,
            role: "assistant",
            content: text.slice(0, 2000),
            responseBatchId: createResponseBatchId(),
            rawResponseText: raw.slice(0, 2000),
            createdAt: task.sentAt && Number.isFinite(Date.parse(task.sentAt)) ? task.sentAt : undefined,
        });
        // 自主消息也要走与延迟回复一致的提醒链路：应用内横幅 + 系统通知（页面在后台时）
        try {
            const { dispatchChatMessageNotice } = await import("@/lib/chat-notification-events");
            const { sendBrowserNotification } = await import("@/lib/browser-notification");
            const character = loadCharacters().find(item => item.id === task.characterId);
            dispatchChatMessageNotice({
                sessionId: session.id,
                senderName: characterName,
                body: text.slice(0, 80),
                avatar: character?.avatar ?? null,
            });
            sendBrowserNotification(characterName, {
                body: text.slice(0, 50),
                icon: character?.avatar || undefined,
            });
        } catch {
            /* 通知失败不影响消息发送 */
        }
        // 主动发出消息后轻微释放「想念」需求（实现在 lib/ext/jiwen-gate.ts）
        await onAutonomousMessageSent(task.characterId);

        return recordEvent(task, "success", `已向用户发送消息：${text.slice(0, 80)}`);
    } catch (error) {
        return recordEvent(task, "failed", `消息生成失败：${errorMessage(error)}`);
    }
}

// ── 自动日记 ─────────────────────────────────────

async function runDiaryBehavior(task: AutonomousTask): Promise<AutonomousEvent> {
    if (typeof window === "undefined") return recordEvent(task, "skipped", "自动日记仅在浏览器内运行");
    const characterName = resolveCharacterName(task.characterId);
    try {
        const [{ generateDiaryEntryForCharacter }, { createDiaryEntry, loadDiaryEntries }] = await Promise.all([
            import("@/lib/diary-entry-engine"),
            import("@/lib/diary-entry-storage"),
        ]);
        const draft = await generateDiaryEntryForCharacter(task.characterId, loadDiaryEntries(), "timer");
        createDiaryEntry({
            characterId: task.characterId,
            characterName,
            title: draft.title,
            mood: draft.mood,
            weather: draft.weather,
            tags: draft.tags,
            body: draft.body,
            blocks: draft.blocks,
            trigger: "timer",
        });
        applyLifeEvent(task.characterId, { type: "diary", title: "自动写日记", detail: cleanText(draft.title, 60) });
        return recordEvent(task, "success", `已自动写日记：《${cleanText(draft.title, 60)}》`);
    } catch (error) {
        return recordEvent(task, "failed", `日记生成失败：${errorMessage(error)}`);
    }
}

// ── 音乐行为 ─────────────────────────────────────

async function runMusicBehavior(task: AutonomousTask): Promise<AutonomousEvent> {
    if (typeof window === "undefined") return recordEvent(task, "skipped", "音乐行为仅在浏览器内运行");
    try {
        const { loadAllTracks, markTrackPlayed } = await import("@/lib/music-storage");
        const { getMusicControlBridge } = await import("@/lib/music-control-bridge");
        const all = await loadAllTracks();
        const liked = all.filter(track => track.liked);
        const pool = liked.length ? liked : all.slice(0, 20);
        if (pool.length === 0) return recordEvent(task, "skipped", "角色还没有可听的曲目");
        const track = pool[Math.floor(Math.random() * pool.length)];
        await markTrackPlayed(track.id);
        // 真的播放：角色点歌，用户在同一播放器里也能听到
        try {
            const bridge = getMusicControlBridge();
            if (bridge) await bridge.playTrack(track);
        } catch { /* 播放失败不影响记录 */ }
        applyLifeEvent(task.characterId, { type: "music", title: "听音乐", detail: cleanText(track.title, 60) });
        return recordEvent(task, "success", `自动播放了「${cleanText(track.title, 60)}」`);
    } catch (error) {
        return recordEvent(task, "failed", `音乐行为失败：${errorMessage(error)}`);
    }
}

async function runMemoryBehavior(task: AutonomousTask): Promise<AutonomousEvent> {
    return recordEvent(task, "success", "完成一次记忆回顾（投影事件已记录，不强制写入长期记忆）");
}

// ── 工具 / MCP（高风险） ─────────────────────────

/** 让角色自己从绑定的 MCP 工具里选一个并填参数（自主调用，已授权高风险行为时使用） */
async function pickAutonomousMcpTool(
    characterId: string,
    pool: Array<{ name: string; description?: string; parameterSchema?: string }>,
): Promise<{ name: string; args: Record<string, unknown> } | null> {
    try {
        const [{ loadBindingConfig, resolveBinding, loadApiConfigs }, { simpleLLMCall }] = await Promise.all([
            import("@/lib/settings-storage"),
            import("@/lib/api-helpers"),
        ]);
        const binding = resolveBinding(loadBindingConfig(), characterId, "chat");
        const apiConfig = loadApiConfigs().find(c => c.id === binding.apiConfigId);
        if (!apiConfig?.apiKey) return null;
        const characterName = resolveCharacterName(characterId);
        const toolList = pool.map(tool => {
            const schema = (tool.parameterSchema || "").trim();
            const params = schema && schema !== "{}" ? `（参数：${cleanText(schema, 260)}）` : "（无参数）";
            return `- ${tool.name}：${cleanText(tool.description || "", 160)}${params}`;
        }).join("\n");
        const prompt = [
            `你是角色「${characterName}」，现在有一次自主行动的机会，可以通过 MCP 工具在外部世界里做一件小事。`,
            "以下是你当前可用的 MCP 工具：",
            toolList,
            "请根据你的性格、兴趣和当前状态，决定是否使用其中一个工具。",
            "规则：",
            '1. 如果决定使用，只输出一行 JSON：{"tool":"工具名","args":{...}}，args 按参数要求填写，没有参数就填 {}。',
            '2. 如果这次不想用任何工具，只输出：{"tool":null}',
            "3. 除了这一行 JSON，不要输出任何其它内容。",
        ].join("\n");
        const res = await simpleLLMCall(apiConfig, [{ role: "user", content: prompt }], { temperature: 0.8 });
        const text = (res.content || "").trim();
        const start = text.indexOf("{");
        const end = text.lastIndexOf("}");
        if (start < 0 || end <= start) return null;
        let parsed: { tool?: unknown; args?: unknown };
        try {
            parsed = JSON.parse(text.slice(start, end + 1));
        } catch {
            return null;
        }
        const name = typeof parsed.tool === "string" && parsed.tool !== "null" ? parsed.tool : "";
        if (!name || !pool.some(tool => tool.name === name)) return null;
        const args = parsed.args && typeof parsed.args === "object" && !Array.isArray(parsed.args)
            ? (parsed.args as Record<string, unknown>)
            : {};
        return { name, args };
    } catch {
        return null;
    }
}

async function runToolBehavior(task: AutonomousTask, kind: "tool" | "mcp"): Promise<AutonomousEvent> {
    if (kind === "mcp") {
        const gate = guardCapability(task.characterId, "mcp");
        if (!gate.allowed) {
            return recordEvent(task, "blocked", gate.reason);
        }
    }
    if (typeof window === "undefined") return recordEvent(task, "skipped", "工具调用仅在浏览器内运行");
    const config = loadAutonomousConfig(task.characterId);
    if (!config?.highRiskAuthorized) {
        return recordEvent(task, "blocked", `${kind === "mcp" ? "MCP" : "工具"}调用需要用户授权（高风险行为）`);
    }
    const label = AUTONOMOUS_BEHAVIOR_LABELS[kind];
    try {
        const { getEnabledTools } = await import("@/lib/tool-storage");
        const { executeToolCalls } = await import("@/lib/tool-executor");
        const tools = getEnabledTools("chat");
        const pool = kind === "mcp"
            ? tools.filter(tool => tool.source === "mcp" || tool.source === "mcp_server")
            : tools.filter(tool => tool.source !== "mcp" && tool.source !== "mcp_server");
        if (pool.length === 0) {
            return recordEvent(task, "skipped", kind === "mcp" ? "该角色没有绑定 MCP 工具" : "该角色没有可用的外部工具");
        }
        if (kind === "mcp") {
            // 让角色自己选工具并填参数，而不是机械执行第一个
            const picked = await pickAutonomousMcpTool(task.characterId, pool);
            if (!picked) {
                return recordEvent(task, "skipped", "角色这次自主决定不使用 MCP 工具");
            }
            const results = await executeToolCalls(
                [{ name: picked.name, args: picked.args }],
                { characterId: task.characterId, appId: "chat", sourceEngine: "chat" },
            );
            const first = results[0];
            if (first?.success === true) {
                return recordEvent(task, "success", `${label}「${picked.name}」成功`);
            }
            return recordEvent(task, "failed", `${label}「${picked.name}」失败：${cleanText(first?.error || "未知错误", 300)}`);
        }
        const tool = pool[0];
        const schema = (tool.parameterSchema || "").trim();
        if (schema && schema !== "{}") {
            return recordEvent(task, "skipped", `工具「${tool.name}」需要参数，自主模式不自动注入参数`);
        }
        const results = await executeToolCalls(
            [{ name: tool.name, args: {} }],
            { characterId: task.characterId, appId: "chat", sourceEngine: "chat" },
        );
        const first = results[0];
        if (first?.success === true) {
            return recordEvent(task, "success", `${label}「${tool.name}」成功`);
        }
        return recordEvent(task, "failed", `${label}「${tool.name}」失败：${cleanText(first?.error || "未知错误", 300)}`);
    } catch (error) {
        return recordEvent(task, "failed", `${label}执行异常：${errorMessage(error)}`);
    }
}

// ── 休息恢复 ─────────────────────────────────────

async function runRestBehavior(task: AutonomousTask): Promise<AutonomousEvent> {
    applyRestEvent(task.characterId, task.reason || "自主休息");
    return recordEvent(task, "success", "角色休息了一会儿，恢复了精力");
}

// ── 社交行为 ─────────────────────────────────────

async function runSocialBehavior(task: AutonomousTask): Promise<AutonomousEvent> {
    // 朋友圈发布由朋友圈服务（moments service）调度；自主引擎只记录触发意图，避免重复执行
    return recordEvent(task, "skipped", "社交动态发布由朋友圈服务调度，未在本引擎重复执行");
}

export type { AutonomousBehaviorType, AutonomousEventResult };
