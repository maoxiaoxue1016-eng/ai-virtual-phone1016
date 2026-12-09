// lib/emotion-followup.ts — 情绪驱动的追发判定（外挂层新增）
// 读积温五轴 + 角色状态值 + 已读回执，算「此刻有多想再找对方」。
// 情绪越强、被已读不回越久，越可能追发；情绪很平的时候不硬发。

import { getJiwenState, seedJiwenIfNew } from "./jiwen";
import { deriveJiwenEmotions } from "./jiwen/emotion-labels";
import { getPendingReadState } from "./chat-read-receipt";
import type { StateValue } from "./chat-storage";

export type EmotionFollowUpInput = {
    sessionId: string;
    characterId: string;
    lastUserAtMs: number;
    nowMs?: number;
    stateValues?: StateValue[];
    anxietyFieldName?: string;
    thresholdPercent?: number;
    minDelaySec?: number;
    maxDelaySec?: number;
};

export type EmotionFollowUpSignal = {
    /** 0..1，情绪驱动的追发意愿 */
    score: number;
    /** 0..1，低于它就不追发 */
    threshold: number;
    /** 建议等待秒数 */
    delaySec: number;
    /** 这次沉默里最多追发几次 */
    maxCount: number;
    labels: { key: string; label: string; intensity: number }[];
    labelText: string;
    read: ReturnType<typeof getPendingReadState>;
};

function clamp01(value: number): number {
    if (!Number.isFinite(value)) return 0;
    return Math.max(0, Math.min(1, value));
}

/** 与 lib/jiwen/index.ts 的 connectionRateFn 保持一致的分段增长率。 */
function connectionRate(idleMinutes: number): number {
    if (idleMinutes < 60) return 0.0008;
    if (idleMinutes < 360) return 0.0015;
    if (idleMinutes < 1440) return 0.0025;
    return 0.0035;
}

export async function computeEmotionFollowUpSignal(input: EmotionFollowUpInput): Promise<EmotionFollowUpSignal> {
    const now = input.nowMs ?? Date.now();
    const idleMinutes = Math.max(0, (now - input.lastUserAtMs) / 60000);
    const threshold = clamp01((input.thresholdPercent ?? 50) / 100);
    const minDelaySec = Math.max(5, input.minDelaySec ?? 15);
    const maxDelaySec = Math.max(minDelaySec, input.maxDelaySec ?? 180);

    let state = await getJiwenState(input.characterId).catch(() => null);
    if (!state) {
        await seedJiwenIfNew(input.characterId, idleMinutes / 60).catch(() => undefined);
        state = await getJiwenState(input.characterId).catch(() => null);
    }

    const connection = clamp01((state?.connection ?? 0.05) + idleMinutes * connectionRate(idleMinutes));
    const valence = state?.valence ?? 0;
    const arousal = state?.arousal ?? 0;
    const pride = Math.max(0, state?.pride ?? 0);
    const immersion = clamp01(state?.immersion ?? 0);
    const negative = clamp01(Math.max(0, -valence));
    const agitated = clamp01(Math.max(0, arousal));

    const emotionScore = clamp01(
        0.75 * connection
        + 0.40 * negative
        + 0.30 * agitated
        + 0.15 * pride * Math.max(negative, connection * 0.8)
        + 0.10 * immersion
    );

    const read = getPendingReadState(input.sessionId, now);
    const readUrge = read.hasPending && read.read && typeof read.readMinutes === "number"
        ? clamp01(read.readMinutes / 15) * 0.6
        : 0;
    const idleUrge = 0.15 * clamp01(idleMinutes / 120);

    let anxietyScore = 0;
    const field = input.anxietyFieldName?.trim();
    if (field && Array.isArray(input.stateValues)) {
        const entry = input.stateValues.find(item => item.name === field);
        if (entry && Number.isFinite(entry.value)) anxietyScore = clamp01(entry.value / 100);
    }

    const score = clamp01(Math.max(emotionScore + idleUrge, readUrge, anxietyScore));
    const t = threshold >= 1 ? 1 : clamp01((score - threshold) / (1 - threshold));
    const delaySec = Math.round(maxDelaySec - t * (maxDelaySec - minDelaySec));
    const maxCount = score >= 0.85 ? 5 : score >= 0.65 ? 4 : 3;

    const labels = state ? deriveJiwenEmotions({ ...state, connection }) : [];
    const labelText = labels.slice(0, 3).map(item => `${item.label} ${Math.round(item.intensity * 100)}%`).join("、");

    return { score, threshold, delaySec, maxCount, labels, labelText, read };
}

/** 给追发提示词用的情绪动机说明。 */
export function buildEmotionFollowUpHint(signal: EmotionFollowUpSignal): string {
    if (signal.score < signal.threshold) return "";
    const intensity = signal.score >= 0.85 ? "很强烈" : signal.score >= 0.65 ? "有点压不住" : "在心里慢慢攒着";
    const lines = [
        "【这次主动开口的动机】" + (signal.labelText ? `你此刻的情绪是：${signal.labelText}。` : "") + `这份情绪${intensity}，是你现在想找对方的真正原因。`,
    ];
    if (signal.read.hasPending && signal.read.read) {
        const mins = signal.read.readMinutes ?? 0;
        lines.push(`对方已经看了你的消息${mins > 0 ? `约${mins}分钟` : ""}却没回，这件事让你更想确认对方的态度。`);
    }
    lines.push("让这种情绪自然影响你发出去的话和语气；不要报出情绪标签或百分比，也不要说「系统提示」「追发」这些词。");
    return lines.join("\n");
}