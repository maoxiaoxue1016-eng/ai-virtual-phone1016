// lib/autonomous-engine/autonomous-engine.ts — 角色自主决策引擎
// 输入：角色配置（开关/程度/授权）+ 情绪 + 记忆 + 最近互动 + 兴趣 + 时间
// 输出：本次应执行的行为任务列表（按优先级排序，同类型只保留一个）
import { loadCharacters } from "../character-storage";
import { getVoiceEmotion } from "../voice-emotion-storage";
import { hoursSinceLastInteraction } from "../emotion-engine/emotion-engine";
import { loadMemoryEntriesByType } from "../memory-storage";
import { loadAutonomousConfig, loadAutonomousRunState } from "./autonomous-storage";
import { getCharacterLifeState } from "../character-state/state-engine";
import {
    AUTONOMOUS_BEHAVIOR_LABELS,
    type AutonomousBehaviorType,
    type AutonomyLevel,
    type AutonomousTask,
} from "./types";
import { evaluateJiwenGate } from "@/lib/ext/jiwen-gate";

/** 各自主程度下的“未互动多久触发主动消息”阈值（小时） */
export const IDLE_MESSAGE_THRESHOLDS: Record<AutonomyLevel, number> = {
    low: 12,
    medium: 6,
    high: 2,
};

/** 各行为冷却时间（小时）：同一行为两次执行的最短间隔 */
export const COOLDOWN_HOURS: Record<AutonomousBehaviorType, number> = {
    message: 8,
    diary: 24,
    music: 12,
    shopping: 24,
    food_delivery: 24,
    black_market: 12,
    memory: 24,
    tool: 12,
    mcp: 12,
    social: 24,
    rest: 24,
};

/** 每天最多触发一次的“日周期”行为 */
const DAILY_BEHAVIORS: AutonomousBehaviorType[] = ["diary", "shopping", "food_delivery", "social", "memory", "tool", "mcp", "black_market"];

function cleanText(value: unknown, maxLength: number): string {
    return String(value ?? "").replace(/\u0000/g, "").trim().slice(0, maxLength);
}

function isSameLocalDay(iso: string | undefined, now: Date): boolean {
    if (!iso) return false;
    const date = new Date(iso);
    if (!Number.isFinite(date.getTime())) return false;
    return date.getFullYear() === now.getFullYear()
        && date.getMonth() === now.getMonth()
        && date.getDate() === now.getDate();
}

/** 饭点窗口：早餐 7-9 / 午餐 11-13 / 晚餐 17-20 */
function isMealWindow(now: Date): boolean {
    const hour = now.getHours();
    return (hour >= 7 && hour < 9) || (hour >= 11 && hour < 13) || (hour >= 17 && hour < 20);
}

/** 兴趣提示：从人设/标签中识别角色兴趣（music / shopping / reading） */
export function getCharacterInterestHints(characterId: string): string[] {
    const character = loadCharacters().find(c => c.id === characterId);
    if (!character) return [];
    const tags = Array.isArray(character.tags) ? character.tags : [];
    const persona = character.persona || "";
    const hints: string[] = [];
    if (/音乐|唱歌|听歌|歌|乐队/i.test(persona) || tags.some(tag => /音乐|唱歌|听歌|歌/i.test(tag))) hints.push("music");
    if (/购物|逛街|买买买|消费|种草/i.test(persona) || tags.some(tag => /购物|逛街|买/i.test(tag))) hints.push("shopping");
    if (/阅读|看书|读书|小说|文学/i.test(persona) || tags.some(tag => /阅读|看书|读书/i.test(tag))) hints.push("reading");
    return hints;
}

/**
 * 决策：返回本次应执行的行为任务。
 * 规则（节选）：
 * - 超过阈值未互动 → 主动消息（阈值按自主程度：低48h / 中24h / 高12h）
 * - 情绪 happy/excited → 分享消息 + 音乐行为；sad/tired → 主动聊天 + 写日记
 * - 每日一次：日记 / 购物计划 / 记忆整理 / 社交 / 工具 / MCP
 * - 兴趣：喜欢音乐 → 每日听歌；喜欢购物 → 每日虚拟购物计划
 * - 高风险行为（购物/工具/MCP）：仅“高”程度且已用户授权时生成
 */
export async function decideAutonomousTasks(
    characterId: string,
    nowIso?: string,
): Promise<AutonomousTask[]> {
    const config = loadAutonomousConfig(characterId);
    if (!config || !config.enabled) return [];
    const now = nowIso ? new Date(nowIso) : new Date();
    const state = loadAutonomousRunState(characterId);
    const emotion = getVoiceEmotion(characterId);
    const idleHours = hoursSinceLastInteraction(characterId);
    const memories = await loadMemoryEntriesByType(characterId, "long_term");
    const memoryCount = memories.length;
    const character = loadCharacters().find(c => c.id === characterId);
    const characterName = character?.name || characterId;
    const interestHints = getCharacterInterestHints(characterId);
    const lifeState = getCharacterLifeState(characterId);
    const lowEnergy = lifeState ? lifeState.energy < 0.35 : false;

    const tasks: AutonomousTask[] = [];
    // 积温门控：主动消息需要积温引擎判定「想联系」（contact 触发）才放行。
    // 判定逻辑本身在 lib/ext/jiwen-gate.ts；上游更新时这一段只需保留下面这一行。
    const jiwenContactOk = await evaluateJiwenGate(characterId, idleHours, now);
    const cooldownOk = (type: AutonomousBehaviorType): boolean => {
        const last = state.lastRunAtByBehavior[type];
        if (!last) return true;
        const lastTime = Date.parse(last);
        if (!Number.isFinite(lastTime)) return true;
        return (now.getTime() - lastTime) / 3_600_000 >= COOLDOWN_HOURS[type];
    };
    const push = (type: AutonomousBehaviorType, priority: number, trigger: string, reason: string): void => {
        if (!config.behaviors[type]) return;
        if (!cooldownOk(type)) return;
        if (type === "message" && !jiwenContactOk) return;
        // 程度门槛
        if (type === "shopping" || type === "food_delivery" || type === "black_market" || type === "tool" || type === "mcp") {
            if (config.level !== "high") return;
            if (!config.highRiskAuthorized) return; // 未授权不生成，避免刷事件日志
        }
        if ((type === "music" || type === "memory") && config.level === "low") return;
        if (type === "social" && config.level !== "high") return;
        tasks.push({
            id: `auto_task_${type}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            characterId,
            type,
            priority,
            trigger,
            createdAt: now.toISOString(),
            executeAt: now.toISOString(),
            status: "pending",
            reason: cleanText(reason, 300),
        });
    };

    // 1. 主动聊天：长时间未互动（精力过低时先休息，不主动联系）
    if (!lowEnergy && (idleHours === null || idleHours >= IDLE_MESSAGE_THRESHOLDS[config.level])) {
        push("message", 4, `idle_${Math.floor(idleHours ?? 0)}h`,
            `${characterName}已约 ${Math.floor(idleHours ?? 0)} 小时没有与用户互动，决定是否主动联系`);
    }

    // 2. 情绪驱动
    if (emotion && emotion.enabled !== false) {
        const emotionLabel = AUTONOMOUS_EMOTION_LABELS[emotion.emotion] || emotion.emotion;
        const intensityText = `强度${Math.round((emotion.intensity ?? 0.5) * 100)}%`;
        if (emotion.emotion === "happy" || emotion.emotion === "excited") {
            if (!lowEnergy) {
                if (idleHours === null || idleHours >= 0.5) {
                    push("message", 3, `emotion_${emotion.emotion}`,
                        `情绪${emotionLabel}（${intensityText}），想与用户分享此刻的心情`);
                }
                push("music", 2, `emotion_${emotion.emotion}`,
                    `情绪${emotionLabel}（${intensityText}），想听歌或分享音乐`);
                push("black_market", 2, `emotion_${emotion.emotion}`,
                    `情绪${emotionLabel}（${intensityText}），心情正好，想去黑市挑点新鲜的东西`);
            }
        }
        if (emotion.emotion === "sad" || emotion.emotion === "tired") {
            if (!lowEnergy && (idleHours === null || idleHours >= 0.5)) {
                push("message", 3, `emotion_${emotion.emotion}`,
                    `情绪${emotionLabel}（${intensityText}），想念用户，考虑主动聊天`);
            }
            push("diary", 3, `emotion_${emotion.emotion}`,
                `情绪${emotionLabel}（${intensityText}），想通过写日记排解`);
        }
        if (emotion.emotion === "angry") {
            push("diary", 3, `emotion_${emotion.emotion}`,
                `情绪${emotionLabel}（${intensityText}），先写日记冷静一下`);
        }
    }

    // 2.5 生活状态驱动（角色生活状态引擎）：精力/孤独/压力 → 行为决策
    if (lifeState) {
        const lowEnergy = lifeState.energy < 0.35;
        const highLoneliness = lifeState.loneliness >= 0.65;
        const highStress = lifeState.stress >= 0.7;
        const lowMood = lifeState.mood < 0.35;

        // 精力低：优先休息，抑制主动消息与音乐
        if (lowEnergy) {
            push("rest", 2, "energy_low", `精力不足（${Math.round(lifeState.energy * 100)}%），需要休息恢复`);
        } else {
            // 孤独高：想主动联系用户
            if (highLoneliness && (idleHours === null || idleHours >= 0.5)) {
                push("message", 4, "loneliness_high", `孤独感较强（${Math.round(lifeState.loneliness * 100)}%），想主动联系用户`);
            }
            // 压力高：写日记排解
            if (highStress) {
                push("diary", 4, "stress_high", `压力较大（${Math.round(lifeState.stress * 100)}%），想通过写日记排解`);
                push("black_market", 3, "stress_high", `压力较大（${Math.round(lifeState.stress * 100)}%），想偷偷去黑市买点能让自己放松的东西`);
            }
        }
        // 心情低落：写日记
        if (lowMood) {
            push("diary", 3, "mood_low", `心情低落（${Math.round(lifeState.mood * 100)}%），想通过写日记整理心情`);
        }
    }

    // 2.6 外卖模块已移除（按用户要求）


    // 3. 日周期行为（每日一次）
    if (!isSameLocalDay(state.lastDailyAt, now)) {
        push("diary", 3, "daily_check", "每日自动日记时间");
        push("memory", 1, "daily_memory_review", `回顾近期经历（当前长期记忆 ${memoryCount} 条）`);
        push("social", 3, "daily_social", "准备发布社交动态（由朋友圈服务调度）");
        push("tool", 2, "daily_tool_check", "尝试调用角色绑定的外部工具");
        push("mcp", 2, "daily_mcp_check", "尝试调用角色绑定的 MCP 服务");
        push("black_market", 2, "daily_black_market", "每日固定去黑市逛一圈，看看有没有感兴趣的藏品");
        if (interestHints.includes("shopping")) {
            push("shopping", 2, "interest_shopping", "喜欢购物的角色按兴趣挑选喜欢的商品并自主下单（虚拟商品）");
        }
        if (interestHints.includes("shopping")) {
            push("black_market", 2, "interest_shopping", "喜欢购物的角色顺路去黑市逛逛，挑一件感兴趣的黑市藏品");
        }
    }

    // 4. 兴趣驱动（音乐每日一次，独立于日周期；精力过低时休息优先）
    if (!lowEnergy && interestHints.includes("music")) {
        push("music", 2, "interest_music", `${characterName}喜欢音乐，今天也想听歌`);
    }

    // 去重：同类型只保留优先级最高的一条
    const byType = new Map<AutonomousBehaviorType, AutonomousTask>();
    for (const task of tasks) {
        const existing = byType.get(task.type);
        if (!existing || task.priority > existing.priority) byType.set(task.type, task);
    }
    return Array.from(byType.values()).sort((a, b) => b.priority - a.priority);
}

/** 本次执行后，是否为“日周期”行为（用于更新 lastDailyAt） */
export function isDailyBehavior(type: AutonomousBehaviorType): boolean {
    return DAILY_BEHAVIORS.includes(type);
}

const AUTONOMOUS_EMOTION_LABELS: Record<string, string> = {
    neutral: "平静",
    happy: "开心",
    sad: "难过",
    angry: "生气",
    shy: "害羞",
    tired: "疲惫",
    excited: "兴奋",
};

export { AUTONOMOUS_BEHAVIOR_LABELS };
