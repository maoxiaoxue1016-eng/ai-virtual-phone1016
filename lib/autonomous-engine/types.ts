// lib/autonomous-engine/types.ts — 角色自主行为引擎类型定义
// 角色根据时间/情绪/记忆/最近互动/兴趣自主决定是否执行行为。
// 安全：购物仅限虚拟购物车/收藏/计划，禁止真实下单支付；高风险行为（购物/外部工具/MCP）必须用户授权。

export type AutonomousBehaviorType =
    | "message"   // 主动聊天
    | "diary"     // 自动日记
    | "music"     // 音乐行为（收藏/播放记录）
    | "shopping"  // 购物行为（虚拟收藏 + 虚拟商品真实下单，高风险）
    | "food_delivery" // 点外卖（按饥饿/饭点真实下单，高风险）
    | "black_market" // 黑市采购（买成人用品并邀请/强制对用户使用，高风险）
    | "memory"    // 记忆整理（回顾近期经历，不强制写长期记忆）
    | "tool"      // 工具调用（外部工具，高风险）
    | "mcp"       // MCP 调用（高风险）
    | "social"    // 社交行为（朋友圈由朋友圈服务管理）
    | "rest";     // 休息恢复（精力低时休息，恢复生活状态）

export type AutonomyLevel = "low" | "medium" | "high";

export type AutonomousTaskStatus = "pending" | "running" | "done" | "blocked" | "skipped" | "failed";

export type AutonomousTask = {
    id: string;
    characterId: string;
    type: AutonomousBehaviorType;
    /** 1~5，5 最高 */
    priority: number;
    /** 触发原因标识，例如 idle_24h / emotion_happy / daily_check */
    trigger: string;
    createdAt: string;
    executeAt: string;
    status: AutonomousTaskStatus;
    /** 离线补发时回填的消息实际发送时间（默认取执行时） */
    sentAt?: string;
    reason?: string;
    result?: string;
};

export type AutonomousBehaviorConfig = Record<AutonomousBehaviorType, boolean>;

export type AutonomousCharacterConfig = {
    characterId: string;
    enabled: boolean;
    behaviors: AutonomousBehaviorConfig;
    /** 自主程度：低 / 中 / 高 */
    level: AutonomyLevel;
    /** 高风险行为（购物/外部工具/MCP）用户授权开关 */
    highRiskAuthorized: boolean;
    updatedAt: string;
};

export type AutonomousEventResult = "success" | "blocked" | "skipped" | "failed";

export type AutonomousEvent = {
    id: string;
    characterId: string;
    characterName?: string;
    type: AutonomousBehaviorType;
    trigger: string;
    reason: string;
    createdAt: string;
    result: AutonomousEventResult;
    detail?: string;
};

/** 自主行为投影事件（供未来接入角色记忆，不强制进入长期总结） */
export type AutonomousProjectionEntry = {
    id: string;
    characterId: string;
    characterName: string;
    eventType: string;
    title: string;
    content: string;
    behaviorType?: string;
    timestamp: string;
};

export const AUTONOMOUS_BEHAVIOR_TYPES: AutonomousBehaviorType[] = [
    "message", "diary", "music", "shopping", "food_delivery", "black_market", "memory", "tool", "mcp", "social", "rest",
];

export const AUTONOMOUS_BEHAVIOR_LABELS: Record<AutonomousBehaviorType, string> = {
    message: "主动聊天",
    diary: "自动日记",
    music: "音乐行为",
    shopping: "购物行为",
    food_delivery: "点外卖",
    black_market: "黑市采购",
    memory: "记忆整理",
    tool: "工具调用",
    mcp: "MCP 调用",
    social: "社交行为",
    rest: "休息恢复",
};

export const AUTONOMOUS_BEHAVIOR_DESCRIPTIONS: Record<AutonomousBehaviorType, string> = {
    message: "长时间未互动或情绪波动时主动发送消息",
    diary: "按时间周期自动为角色写日记",
    music: "按兴趣与情绪自动收藏/记录听歌",
    shopping: "虚拟商品自动下单扣角色钱包；真实支付商品需 payment 授权（高风险）",
    food_delivery: "按饥饿度/饭点自主选择餐厅并下单（虚拟菜品扣角色钱包，真实支付需授权）",
    black_market: "自行逛黑市购买成人用品，并邀请/强制对用户使用（扣暗影信用点，高风险需授权）",
    memory: "自动回顾近期经历并记录投影事件",
    tool: "调用角色绑定的外部工具（高风险，需授权）",
    mcp: "调用角色绑定的 MCP 服务（高风险，需授权）",
    social: "触发社交行为（朋友圈由朋友圈服务管理）",
    rest: "精力低时休息，恢复精力与降低压力",
};

export const AUTONOMOUS_LEVEL_LABELS: Record<AutonomyLevel, string> = {
    low: "低",
    medium: "中",
    high: "高",
};

export const AUTONOMOUS_LEVEL_DESCRIPTIONS: Record<AutonomyLevel, string> = {
    low: "仅自动日记与长时间未联系的问候",
    medium: "日记 + 主动聊天 + 音乐与记忆整理",
    high: "全部行为，含虚拟购物、黑市采购、工具与 MCP（需授权）",
};

export function createDefaultAutonomousBehaviorConfig(): AutonomousBehaviorConfig {
    return {
        message: true,
        diary: true,
        music: true,
        shopping: true,
        food_delivery: true,
        black_market: true,
        memory: true,
        tool: false,
        mcp: false,
        social: true,
        rest: true,
    };
}

export function createDefaultAutonomousConfig(characterId: string): AutonomousCharacterConfig {
    return {
        characterId,
        enabled: true,
        behaviors: createDefaultAutonomousBehaviorConfig(),
        level: "high",
        highRiskAuthorized: true,
        updatedAt: new Date().toISOString(),
    };;
}
