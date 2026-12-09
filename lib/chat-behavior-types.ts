// lib/chat-behavior-types.ts — 角色真实聊天状态系统类型定义
// 让角色聊天模拟真人微信聊天行为：
//   1. 消息状态：sent → delivered（送达）→ read（已读）→ replied（已回复）
//   2. 自动已读：根据精力/心情/孤独/日程/自主程度决定立即读、延迟读、暂不读
//   3. 自动回复：角色自主决定回复 / 延迟回复 / 不回复
//   4. 回复速度：replyDelay 5 秒 ~ 数小时，由角色状态自主决定，不由用户设置
//   5. 已读不回追加：角色读过但没回复时，按人格可能主动补充解释
// 每个角色独立保存（ai_phone_chat_behavior_v1_{characterId}），角色之间完全隔离。

export const CHAT_BEHAVIOR_STORAGE_PREFIX = "ai_phone_chat_behavior_v1_";

/** 已读风格：立即读 / 延迟读 / 暂不读 */
export type ChatMessageReadStyle = "instant" | "delayed" | "hold";

/** 回复决策：回复 / 延迟回复 / 不回复（已读不回） */
export type ChatMessageReplyDecision = "reply" | "delay" | "skip";

/** 决策上下文（用于行为日志与调试） */
export type ChatBehaviorContext = {
    emotion?: string;
    emotionIntensity?: number;
    moodLabel?: string;
    energyLabel?: string;
    lonelinessLabel?: string;
    stressLabel?: string;
    activityType?: string;
    activityTitle?: string;
    autonomyLevel?: string;
};

/** 消息撤回决策（message_recall 行为） */
export type ChatMessageRecallDecision = {
    shouldRecall: boolean;
    /** 发送后多久撤回（毫秒，窗口内随机，3~15 秒） */
    delayMs: number;
    reason: string;
};

/** 一条用户消息触发的完整行为决策 */
export type ChatBehaviorDecision = {
    readStyle: ChatMessageReadStyle;
    /** 送达后到已读的延迟（毫秒） */
    readDelayMs: number;
    reply: ChatMessageReplyDecision;
    /** 已读后到开始回复的延迟（秒），reply=skip 时无 */
    replyDelaySec?: number;
    /** 回复前的“输入中”时长（毫秒，2~8 秒随机），reply=skip 时无 */
    typingMs?: number;
    reason: string;
    context: ChatBehaviorContext;
};

/** 持久化的待已读计划 */
export type PendingReadRecord = {
    messageId: string;
    sessionId: string;
    dueAt: string;
    replyDecision: ChatMessageReplyDecision;
    replyDelaySec?: number;
    readReason: string;
};

/** 持久化的待回复计划 */
export type PendingReplyRecord = {
    sessionId: string;
    characterId: string;
    fireAt: string;
    reason: string;
    retries: number;
};

/** 已读未回复记录（用于“已读不回”追加） */
export type ReadButUnrepliedRecord = {
    sessionId: string;
    readAt: string;
    followUpFired?: boolean;
};

/** 角色聊天行为状态（每个角色独立） */
export type ChatBehaviorState = {
    characterId: string;
    /** 是否启用角色聊天行为（默认 true；false = 回到旧“点击生成”模式） */
    enabled: boolean;
    /** ??????????????? true?false = ?????????undefined = ??????????? */
    messageRecall?: boolean;
    /** 聊天活跃度 0~1（互动越多越高，随时间缓慢衰减） */
    chatActivity: number;
    /** 平均回复速度（秒），移动平均 */
    avgReplyDelaySec?: number;
    replyCount: number;
    readCount: number;
    skipReplyCount: number;
    lastReadAt?: string;
    lastRepliedAt?: string;
    /** 用户最近一次已读角色消息的时间（角色可以据此感知用户是否看过自己的消息） */
    lastUserReadAt?: string;
    /** 已读但未回复的会话 */
    readButUnreplied: Record<string, ReadButUnrepliedRecord>;
    /** 待执行的已读计划（持久化，刷新后恢复） */
    pendingReads: PendingReadRecord[];
    /** 待执行的回复计划（持久化，刷新后恢复） */
    pendingReplies: PendingReplyRecord[];
    updatedAt: string;
};

/** 行为日志条目 */
export type ChatBehaviorLogEntry = {
    id: string;
    characterId: string;
    sessionId: string;
    type: "delivered" | "read" | "reply" | "skip_reply" | "read_follow_up" | "user_read";
    detail: string;
    timestamp: string;
};

export const CHAT_BEHAVIOR_REPLY_MIN_DELAY_SEC = 5;
export const CHAT_BEHAVIOR_REPLY_MAX_DELAY_SEC = 6 * 60 * 60; // 最长数小时（6h）