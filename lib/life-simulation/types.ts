// lib/life-simulation/types.ts ? ??????????????
// ????????????????DailySchedule?????LifeSimulationEvent?????DailyLifeSummary??
// ?????????? characterId ???????????????????

export type LifeSimulationActionType =
    | "wake_up"   // ??
    | "work"      // ??
    | "study"     // ??
    | "reading"   // ??
    | "music"     // ??
    | "shopping"  // ?????????/???
    | "social"    // ???????????
    | "eat"       // 吃饭
    | "eat"       // ??
    | "rest"      // ??
    | "sleep";    // ??

export type LifeSimulationAction = {
    id: string;
    type: LifeSimulationActionType;
    title: string;
    /** ???? "HH:MM"?????? */
    startTime: string;
    /** ????? */
    durationMin: number;
    detail?: string;
    /** ?????????? */
    completed: boolean;
    completedAt?: string;
};

export type LifeSimulationEvent = {
    id: string;
    characterId: string;
    type: LifeSimulationActionType;
    title: string;
    detail?: string;
    timestamp: string;
    source: "engine" | "manual" | "system";
};

export type DailySchedule = {
    id: string;
    characterId: string;
    /** YYYY-MM-DD?????? */
    date: string;
    actions: LifeSimulationAction[];
    generatedAt: string;
    updatedAt: string;
};

export type DailyLifeStats = {
    /** ??????????? */
    readingMinutes: number;
    musicCount: number;
    shoppingCount: number;
    socialCount: number;
    workCount: number;
    studyCount: number;
    restCount: number;
    diaryCount: number;
    autonomousCount: number;
};

export type DailyLifeSummary = {
    id: string;
    characterId: string;
    /** YYYY-MM-DD?????? */
    date: string;
    summary: string;
    stats: DailyLifeStats;
    moodLabel: string;
    emotionLabel?: string;
    createdAt: string;
};

export const LIFE_ACTION_TYPES: LifeSimulationActionType[] = [
    "wake_up", "work", "study", "reading", "music", "shopping", "social", "eat", "rest", "sleep",
];

export const LIFE_ACTION_LABELS: Record<LifeSimulationActionType, string> = {
    wake_up: "??",
    work: "??",
    study: "??",
    reading: "??",
    music: "??",
    shopping: "??",
    social: "??",
    eat: "吃饭",
    rest: "??",
    sleep: "??",
};

export const LIFE_ACTION_EMOJIS: Record<LifeSimulationActionType, string> = {
    wake_up: "??",
    work: "??",
    study: "??",
    reading: "??",
    music: "??",
    shopping: "???",
    social: "??",
    eat: "吃饭",
    rest: "?",
    sleep: "??",
};

export const LIFE_STATS_LABELS: { key: keyof DailyLifeStats; label: string }[] = [
    { key: "readingMinutes", label: "????" },
    { key: "musicCount", label: "??" },
    { key: "shoppingCount", label: "??" },
    { key: "socialCount", label: "??" },
    { key: "workCount", label: "????" },
    { key: "studyCount", label: "????" },
    { key: "restCount", label: "??" },
    { key: "diaryCount", label: "??" },
    { key: "autonomousCount", label: "????" },
];
