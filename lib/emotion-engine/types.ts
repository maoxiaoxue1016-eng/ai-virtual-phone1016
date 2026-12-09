// lib/emotion-engine/types.ts 角色情绪引擎类型定义
export type EmotionName =
    | "neutral"
    | "happy"
    | "sad"
    | "angry"
    | "shy"
    | "tired"
    | "excited";

export type EmotionEventType =
    | "chat_praise"      // 用户夸奖
    | "chat_neglect"     // 用户冷落
    | "chat_apology"     // 用户道歉
    | "chat_argument"    // 用户争吵
    | "chat_gift"        // 用户送礼
    | "behavior_purchase"  // 购买商品
    | "behavior_reading"   // 阅读
    | "behavior_music"     // 听歌
    | "behavior_task_done" // 完成任务
    | "behavior_message"   // 收到消息
    | "time_long_idle"     // 长时间未互动
    | "time_special_date" // 特殊日期
    | "voice_happy"     // 用户语气开心（语音感知）
    | "voice_sad"       // 用户语气难过（语音感知）
    | "voice_angry"     // 用户语气生气（语音感知）
    | "voice_excited"   // 用户语气兴奋（语音感知）
    | "voice_tired";    // 用户语气疲惫（语音感知）

export type EmotionEvent = {
    type: EmotionEventType;
    characterId: string;
    characterName?: string;
    /** 事件强度倍率 0~2，默认 1 */
    intensity?: number;
    detail?: string;
    source?: string;
    timestamp?: string;
};

export type EmotionState = {
    emotion: EmotionName;
    /** 0~1 */
    intensity: number;
    enabled?: boolean;
    updatedAt?: string;
    reason?: string;
};

export type EmotionRule = {
    target: EmotionName;
    /** 切换到该情绪时的起始强度 */
    fromBase: number;
    /** 叠加变化量 */
    delta: number;
    note: string;
};