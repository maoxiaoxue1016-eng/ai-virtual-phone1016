// lib/character-state/types.ts — 角色生活状态引擎类型定义
// 角色拥有持续变化的生活状态：心情/精力/孤独/压力/兴趣/最近活动。
// 角色之间完全隔离；无 characterId 时保持用户模式（不写任何状态）。

export type CharacterLifeEventType =
    | "chat"        // 聊天：心情↑ 孤独↓
    | "argument"    // 争吵：压力↑ 心情↓
    | "idle"        // 长时间未互动：孤独↑
    | "reading"     // 阅读：压力↓（放松）
    | "shopping"    // 购物：心情↑
    | "music"       // 听歌：心情↑
    | "diary"       // 写日记：压力↓
    | "work"        // 上班：精力↓ 压力↑ 心情↑
    | "eat"         // 吃饭：精力↑ 压力↓ 心情↑
    | "rest"        // 休息：精力↑
    | "system";     // 系统/其他

export type CharacterLifeActivity = {
    id: string;
    characterId: string;
    type: CharacterLifeEventType;
    title: string;
    detail?: string;
    createdAt: string;
};

export type CharacterLifeState = {
    characterId: string;
    /** 心情 0~1（0=低落 0.5=平静 1=开心） */
    mood: number;
    /** 精力 0~1（0=疲惫 1=充沛） */
    energy: number;
    /** 孤独 0~1（0=不孤独 1=非常孤独） */
    loneliness: number;
    /** 压力 0~1（0=放松 1=高压） */
    stress: number;
    /** 兴趣标签（从人设/标签识别） */
    interest: string[];
    /** 最近活动（上限 20 条，新在前） */
    activity: CharacterLifeActivity[];
    updatedAt: string;
};

export type CharacterLifeEventInput = {
    type: CharacterLifeEventType;
    title?: string;
    detail?: string;
    timestamp?: string;
};

export const LIFE_STATE_MAX_ACTIVITY = 20;

export const LIFE_STATE_DEFAULT = {
    mood: 0.5,
    energy: 0.8,
    loneliness: 0.3,
    stress: 0.2,
} as const;

/** 心情数值 → 文案 */
export function moodLabel(mood: number): string {
    if (mood >= 0.75) return "开心";
    if (mood >= 0.55) return "不错";
    if (mood >= 0.45) return "平静";
    if (mood >= 0.25) return "低落";
    return "难过";
}

/** 数值 → 文案（精力/孤独/压力） */
export function levelLabel(value: number): string {
    if (value >= 0.75) return "高";
    if (value >= 0.45) return "中";
    if (value >= 0.2) return "低";
    return "极低";
}