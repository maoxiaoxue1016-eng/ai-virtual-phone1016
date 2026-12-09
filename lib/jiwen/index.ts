// lib/jiwen/index.ts — 积温引擎（Jiwen）的每角色持久化封装
// 作用：
//   1. 每个角色独立保存“五轴状态”（connection/pride/valence/arousal/immersion）到 KvDB；
//   2. 在自主调度循环里 tick，累积“想联系用户”的需求；
//   3. 主动消息只有在积温判定“想联系”（contact 触发）时才放行，让主动消息有情绪动机；
//   4. 用户回复时 resetConnection，需求归零；
//   5. 前台应用感知（APK）：用户最近在用手机却很久没回消息 → 想念加深（只读应用名，不读内容）。
import {
    createJiwen,
    type CreateJiwenOptions,
    type JiwenInstance,
    type JiwenState,
    type JiwenTrigger,
    type JiwenLastMessage,
    type JiwenDelta,
} from "./jiwen.cjs";
import { createToneGrid, type ToneGridState } from "./tone-grid.cjs";
import { kvGet, kvSet, registerDynamicPrefix } from "../kv-db";
import { loadChatSessions, loadChatMessages } from "../chat-storage";
import { loadCharacters } from "../character-storage";
import { analyzeUserMessageAffect } from "./chat-affect";
import { deriveJiwenEmotions } from "./emotion-labels";

export type { JiwenInstance, JiwenState, JiwenTrigger, JiwenDelta };

/** KvDB 键前缀：ai_phone_jiwen_v1_<characterId> */
export const JIWEN_KV_PREFIX = "ai_phone_jiwen_v1_";

registerDynamicPrefix(JIWEN_KV_PREFIX);

function stateKey(characterId: string): string {
    return `${JIWEN_KV_PREFIX}${characterId}`;
}

function loadState(characterId: string): JiwenState | null {
    const raw = kvGet(stateKey(characterId));
    if (!raw) return null;
    try {
        const parsed = JSON.parse(raw) as JiwenState;
        if (!parsed || typeof parsed !== "object") return null;
        return parsed;
    } catch {
        return null;
    }
}

function saveState(characterId: string, state: JiwenState): void {
    try {
        kvSet(stateKey(characterId), JSON.stringify(state));
    } catch {
        // 存储失败不影响本次运行
    }
}

/** 该角色私聊会话里最后一条用户消息（排除骰子等纯媒体气泡）。 */
function getLastUserMessage(characterId: string): JiwenLastMessage {
    try {
        const session = loadChatSessions().find(item => !item.isGroup && item.contactId === characterId);
        if (!session) return null;
        const messages = loadChatMessages(session.id);
        const last = [...messages].reverse().find(message => {
            if (message.role !== "user") return false;
            return !(message.mediaType === "dice");
        });
        if (!last) return null;
        return {
            id: last.id,
            content: last.content,
            timestamp: last.createdAt,
        };
    } catch {
        return null;
    }
}

/** 连接需求增长速率：刚聊过 → 慢；长时间没聊 → 快。 */
function connectionRateFn(lastMessage: JiwenLastMessage): number {
    if (!lastMessage || !lastMessage.timestamp) return 0.0007;
    const timestamp = Date.parse(lastMessage.timestamp);
    if (!Number.isFinite(timestamp)) return 0.0007;
    const minutes = (Date.now() - timestamp) / 60000;
    if (minutes < 60) return 0.0008;
    if (minutes < 6 * 60) return 0.0015;
    if (minutes < 24 * 60) return 0.0025;
    return 0.0035;
}

function toToneState(state: JiwenState): ToneGridState {
    return {
        connection: state.connection,
        pride: state.pride,
        valence: state.valence,
        arousal: state.arousal,
        immersion: state.immersion,
    };
}

function createJiwenInstance(characterId: string): JiwenInstance {
    let characterName = characterId;
    try {
        characterName = loadCharacters().find(character => character.id === characterId)?.name || characterId;
    } catch {
        /* 角色表读取失败时用 id 兜底 */
    }
    const toneGrid = createToneGrid();
    const options: CreateJiwenOptions = {
        onLoad: () => loadState(characterId),
        onSave: (state) => saveState(characterId, state),
        getLastMessage: () => getLastUserMessage(characterId),
        connectionRateFn,
        getPromptContext: (state) => toneGrid.getPromptContext(toToneState(state)),
        getStyleGuidance: (state) => toneGrid.getStyleGuidance(toToneState(state)),
        persona: {
            subjectName: characterName,
            selfName: "我",
            subjectPronoun: "ta",
        },
        verbose: false,
        onLog: (message) => console.log(`[积温] ${characterName}: ${message}`),
    };
    return createJiwen(options);
}

/** 读取角色当前的积温状态（没有则返回 null）。 */
export async function getJiwenState(characterId: string): Promise<JiwenState | null> {
    return loadState(characterId);
}

/** 首次运行播种：按未互动时长初始化“想念”基线（只在新状态时生效）。 */
export async function seedJiwenIfNew(characterId: string, idleHours: number | null): Promise<void> {
    try {
        if (loadState(characterId)) return;
        const hours = typeof idleHours === "number" && Number.isFinite(idleHours) && idleHours > 0
            ? idleHours
            : 4;
        const connection = Math.max(0.05, Math.min(0.45, (hours / 24) * 0.4));
        const instance = createJiwenInstance(characterId);
        await instance.applyDelta({ connection, valence: Math.max(-0.05, Math.min(0.05, (hours - 4) / 120)), arousal: 0.02 });
    } catch {
        /* 静默 */
    }
}

/** 推进积温：返回本次触发的动作（contact / find_activity / observation）。 */
export async function tickJiwen(characterId: string, minutesElapsed: number): Promise<JiwenTrigger[]> {
    try {
        const instance = createJiwenInstance(characterId);
        return await instance.tick(minutesElapsed);
    } catch {
        return [];
    }
}

/** 用户回复了该角色：重置“想联系”需求，并轻微提升心情。 */
export async function noteUserReply(characterId: string): Promise<void> {
    try {
        const instance = createJiwenInstance(characterId);
        await instance.resetConnection();
        try {
            await instance.applyDelta({ valence: 0.05, arousal: -0.02 });
        } catch {
            /* delta 失败不影响重置 */
        }
    } catch {
        /* 积温不可用时静默 */
    }
}

/** 用户发来一条消息：重置“想联系”，并按消息语气微调其余四轴。 */
export async function noteUserMessage(characterId: string, text: string): Promise<void> {
    try {
        const instance = createJiwenInstance(characterId);
        await instance.resetConnection();
        const delta = analyzeUserMessageAffect(text);
        if (Object.keys(delta).length > 0) await instance.applyDelta(delta);
    } catch {
        /* 积温不可用时静默 */
    }
}

/** 直接对积温状态应用增量（如情绪分析、活动感知）。 */
export async function applyJiwenDelta(characterId: string, delta: JiwenDelta): Promise<void> {
    try {
        const instance = createJiwenInstance(characterId);
        await instance.applyDelta(delta);
    } catch {
        /* 静默 */
    }
}

/**
 * 前台应用感知：读取 APK 里最近前台应用切换记录（只含应用名/时间，不读任何内容），
 * 如果用户最近一直在用手机但很久没回消息 → 想念加深、心情微沉。
 */
export async function syncPhoneActivityToJiwen(characterId: string): Promise<void> {
    if (typeof window === "undefined") return;
    try {
        const { getPhoneActivityLog } = await import("../accessibility-bridge");
        const result = await getPhoneActivityLog();
        if (!result.ok || !result.data?.apps || result.data.apps.length === 0) return;
        const now = Date.now();
        const recent = result.data.apps.filter(entry => {
            const at = Date.parse(entry.at);
            return Number.isFinite(at) && now - at < 30 * 60 * 1000;
        });
        if (recent.length === 0) return;
        const lastMessage = getLastUserMessage(characterId);
        const lastAt = lastMessage?.timestamp ? Date.parse(lastMessage.timestamp) : NaN;
        const ignoringMinutes = Number.isFinite(lastAt) ? (now - lastAt) / 60000 : Infinity;
        if (ignoringMinutes > 15) {
            // 用户在刷手机但超过 15 分钟没回 → 角色被冷落感
            await applyJiwenDelta(characterId, { connection: 0.02, valence: -0.008, arousal: 0.004 });
        } else if (recent.length >= 3) {
            // 刚聊完还在玩别的 → 轻微在意
            await applyJiwenDelta(characterId, { connection: 0.008, valence: -0.002 });
        }
    } catch {
        /* 无原生桥或读取失败时静默 */
    }
}

/** 组装给 LLM 的积温提示（状态摘要 + 主动开口语气 + 回复语气）。 */
export async function buildJiwenPromptHint(characterId: string): Promise<string> {
    try {
        const instance = createJiwenInstance(characterId);
        const state = await instance.getState();
        const lines: string[] = [];
        lines.push(`【内心状态】${instance.getStateSummary()}`);
        const emotions = deriveJiwenEmotions(state).slice(0, 3);
        if (emotions.length > 0) {
            lines.push(`【此刻更像】${emotions.map(item => `${item.label} ${Math.round(item.intensity * 100)}%`).join("、")}`);
            lines.push("【情绪用法】这些是此刻的底色，只影响你的语气、措辞和主动性；不要直接报出标签或百分比，也不要拿它当借口。");
        }
        const proactive = instance.getPromptContext();
        if (proactive) lines.push(`【此时对你的感觉】${proactive}`);
        const style = instance.getStyleGuidance();
        if (style) lines.push(`【说话语气参考】${style}`);
        return lines.join("\n");
    } catch {
        return "";
    }
}
