// lib/jiwen/emotion-labels.ts — 把积温五轴换算成人能读懂的情绪标签
// 积温本身是连续驱动（想联系/防御/愉悦/唤醒/沉浸），这里只做一层展示与提示词用的“人话”。
// 关键：始终至少返回 2 个标签。五轴都很淡时用「平静」兜底，避免面板看起来只有五条轴。

import type { JiwenState } from "./jiwen.cjs";

export type JiwenEmotionLabel = {
    key: string;
    label: string;
    intensity: number;
};

function clamp01(value: number): number {
    if (!Number.isFinite(value)) return 0;
    return Math.max(0, Math.min(1, value));
}

function clamp11(value: number): number {
    if (!Number.isFinite(value)) return 0;
    return Math.max(-1, Math.min(1, value));
}

/** 根据五轴推导出当下最像的几个具体情绪（按强度排序，最多 4 个，至少 2 个）。 */
export function deriveJiwenEmotions(state: JiwenState): JiwenEmotionLabel[] {
    const connection = clamp01(state.connection);
    const pride = clamp11(state.pride);
    const valence = clamp11(state.valence);
    const arousal = clamp11(state.arousal);
    const immersion = clamp01(state.immersion);
    const lowMood = Math.max(0, -valence);
    const highMood = Math.max(0, valence);
    const highArousal = Math.max(0, arousal);
    const lowArousal = Math.max(0, -arousal);
    const highPride = Math.max(0, pride);
    const softPride = Math.max(0, -pride);

    const scores: JiwenEmotionLabel[] = [];
    const push = (key: string, label: string, value: number) => {
        scores.push({ key, label, intensity: clamp01(value) });
    };

    push("missing", "想念", connection * 1.05);
    push("stubborn", "嘴硬", Math.min(connection, highPride) * 1.2);
    push("angry", "生气", lowMood * 0.65 + highArousal * 0.35 + highPride * 0.2);
    push("gloomy", "郁闷", lowMood * 0.7 + lowArousal * 0.3);
    push("wronged", "委屈", lowMood * 0.45 + connection * 0.4 + highPride * 0.15);
    push("jealous", "吃醋", connection * 0.35 + lowMood * 0.3 + highArousal * 0.3);
    push("happy", "开心", highMood * 0.8 + highArousal * 0.15);
    push("excited", "兴奋", highMood * 0.45 + highArousal * 0.5);
    push("clingy", "黏人", connection * 0.6 + immersion * 0.3);
    push("distant", "冷淡", (1 - connection) * 0.5 + highPride * 0.3);
    push("soft", "心软", connection * 0.4 + softPride * 0.4 + highMood * 0.2);
    push("uneasy", "不安", connection * 0.3 + lowMood * 0.35 + highArousal * 0.2);
    push("tired", "倦怠", lowArousal * 0.4 + lowMood * 0.3 + (1 - immersion) * 0.2);
    push("immersed", "沉浸", immersion * 0.8);
    push("calm", "平静", (1 - connection) * 0.18 + (1 - Math.abs(valence)) * 0.18 + (1 - Math.abs(arousal)) * 0.18 + 0.1);

    const sorted = scores.sort((a, b) => b.intensity - a.intensity);
    const picked: JiwenEmotionLabel[] = [];
    for (const item of sorted) {
        if (item.intensity < 0.08 && picked.length >= 2) break;
        if (!picked.some(existing => existing.key === item.key)) picked.push(item);
        if (picked.length >= 4) break;
    }
    if (picked.length === 0) picked.push({ key: "calm", label: "平静", intensity: 0.2 });
    if (picked.length === 1) {
        const fallback = sorted.find(item => item.key !== picked[0].key) || { key: "calm", label: "平静", intensity: 0.1 };
        picked.push(fallback);
    }
    return picked;
}