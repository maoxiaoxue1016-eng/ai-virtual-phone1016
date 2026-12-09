// lib/autonomous-engine/scheduler.ts — 角色自主行为调度器
// 每 10 分钟轮询一次所有开启自主行为的角色；也支持事件触发 triggerAutonomousCheck()。
// 与 follow-up-service 一样在浏览器页面内运行（Web Worker 心跳抗标签页节流）。
import { bgSetInterval } from "../bg-timer";
import { loadCharacters } from "../character-storage";
import { loadAutonomousConfig, loadAutonomousRunState, saveAutonomousRunState } from "./autonomous-storage";
import { hoursSinceLastInteraction } from "../emotion-engine/emotion-engine";
import { COOLDOWN_HOURS, IDLE_MESSAGE_THRESHOLDS, decideAutonomousTasks, isDailyBehavior } from "./autonomous-engine";
import { runAutonomousBehavior } from "./behavior-runner";
import type { AutonomousTask, AutonomousTaskStatus } from "./types";
import { startSelfWakeScheduler, stopSelfWakeScheduler } from "./timed-wake";

const POLL_INTERVAL_MS = 10 * 60_000;

let stopInterval: (() => void) | null = null;
const firingSet = new Set<string>();

/** 离线补发：页面关闭期间角色"该发而未发"的主动消息，重新打开页面时补发。
 *  仅当调度器曾经运行过且缺席 ≥1 小时（即页面确实关闭过）才触发；
 *  每个角色最多补 1 条，并把消息时间回填到离线期间，看起来像角色在你不在时发的。 */
export async function runOfflineCatchUp(nowIso?: string): Promise<AutonomousTask[]> {
    if (typeof window === "undefined") return [];
    const now = nowIso ? new Date(nowIso) : new Date();
    const characters = loadCharacters();
    const executed: AutonomousTask[] = [];
    for (const character of characters) {
        const config = loadAutonomousConfig(character.id);
        if (!config?.enabled || config.behaviors.message !== true) continue;
        const state = loadAutonomousRunState(character.id);
        // 调度器从未运行过（全新安装）→ 不补发，交给正常轮询
        const lastCheck = state.lastHourlyAt ? Date.parse(state.lastHourlyAt) : 0;
        if (!Number.isFinite(lastCheck) || lastCheck === 0) continue;
        const missedHours = (now.getTime() - lastCheck) / 3_600_000;
        if (missedHours < 1) continue;
        const idleHours = hoursSinceLastInteraction(character.id);
        if (idleHours !== null && idleHours < IDLE_MESSAGE_THRESHOLDS[config.level]) continue;
        const lastMessageRaw = state.lastRunAtByBehavior.message;
        const lastMessage = lastMessageRaw ? Date.parse(lastMessageRaw) : 0;
        if (Number.isFinite(lastMessage) && lastMessage > 0
            && (now.getTime() - lastMessage) / 3_600_000 < COOLDOWN_HOURS.message) continue;

        // 消息时间回填到离线期间（10 分钟 ~ 6 小时，避免影响会话排序）
        const backdateMs = Math.min(Math.max(missedHours * 0.5 * 3_600_000, 10 * 60_000), 6 * 3_600_000);
        const sentAt = new Date(now.getTime() - backdateMs).toISOString();
        const task: AutonomousTask = {
            id: `catchup_msg_${character.id}_${Date.now()}`,
            characterId: character.id,
            type: "message",
            priority: 5,
            trigger: `catchup_idle_${Math.floor(idleHours ?? 0)}h`,
            createdAt: sentAt,
            executeAt: now.toISOString(),
            status: "pending",
            sentAt,
            reason: `页面关闭期间已 ${Math.floor(idleHours ?? 0)} 小时没联系，重新打开后角色主动发来消息`,
        };
        const event = await runAutonomousBehavior(task);
        executed.push({ ...task, status: statusOf(event.result), result: event.detail });
        if (event.result !== "skipped") {
            saveAutonomousRunState(character.id, {
                ...state,
                lastRunAtByBehavior: { ...state.lastRunAtByBehavior, message: now.toISOString() },
                lastHourlyAt: now.toISOString(),
            });
        }
    }
    return executed;
}

/** 启动自主行为调度器（页面打开期间持续运行） */
export function startAutonomousScheduler(): void {
    if (stopInterval) return;
    console.log("[Autonomous] Scheduler started, polling every", POLL_INTERVAL_MS, "ms");
    stopInterval = bgSetInterval(pollOnce, POLL_INTERVAL_MS);
    // 定时醒来（角色自己排的到点任务）跟随同一个开关启动
    startSelfWakeScheduler();
}

export function stopAutonomousScheduler(): void {
    if (stopInterval) {
        stopInterval();
        stopInterval = null;
    }
    stopSelfWakeScheduler();
}

function statusOf(result: string): AutonomousTaskStatus {
    if (result === "success") return "done";
    if (result === "blocked") return "blocked";
    if (result === "failed") return "failed";
    return "skipped";
}

/** 执行一个角色本轮的全部到期任务（决策 → 执行 → 更新冷却/周期状态） */
export async function runAutonomousCycle(characterId: string): Promise<AutonomousTask[]> {
    const config = loadAutonomousConfig(characterId);
    if (!config?.enabled) return [];
    const tasks = await decideAutonomousTasks(characterId);
    if (tasks.length === 0) return tasks;

    const now = new Date();
    const state = loadAutonomousRunState(characterId);
    const nextState = {
        ...state,
        lastRunAtByBehavior: { ...state.lastRunAtByBehavior },
        lastHourlyAt: now.toISOString(),
    };
    const executed: AutonomousTask[] = [];
    for (const task of tasks) {
        try {
            const event = await runAutonomousBehavior(task);
            executed.push({ ...task, status: statusOf(event.result), result: event.detail });
            if (event.result !== "skipped") {
                nextState.lastRunAtByBehavior[task.type] = now.toISOString();
            }
        } catch (error) {
            executed.push({ ...task, status: "failed", result: String(error instanceof Error ? error.message : error) });
            nextState.lastRunAtByBehavior[task.type] = now.toISOString();
        }
    }
    if (executed.some(task => isDailyBehavior(task.type) && task.status !== "skipped")) {
        nextState.lastDailyAt = now.toISOString();
    }
    saveAutonomousRunState(characterId, nextState);
    return executed;
}

function pollOnce(): void {
    let characters;
    try {
        characters = loadCharacters();
    } catch {
        return;
    }
    for (const character of characters) {
        const config = loadAutonomousConfig(character.id);
        if (!config?.enabled) continue;
        if (firingSet.has(character.id)) continue;
        firingSet.add(character.id);
        void runAutonomousCycle(character.id)
            .catch(error => console.warn("[Autonomous] cycle error:", character.id, error))
            .finally(() => firingSet.delete(character.id));
    }
}

/** 事件触发：立即对指定角色（或全部开启角色）执行一轮检查 */
export function triggerAutonomousCheck(characterId?: string): void {
    if (characterId) {
        const config = loadAutonomousConfig(characterId);
        if (!config?.enabled || firingSet.has(characterId)) return;
        firingSet.add(characterId);
        void runAutonomousCycle(characterId)
            .catch(error => console.warn("[Autonomous] trigger error:", characterId, error))
            .finally(() => firingSet.delete(characterId));
        return;
    }
    pollOnce();
}
