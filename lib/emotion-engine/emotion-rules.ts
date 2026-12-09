// lib/emotion-engine/emotion-rules.ts 事件 → 情绪变化规则
import type { EmotionEventType, EmotionRule } from "./types";

export const EMOTION_RULES: Record<EmotionEventType, EmotionRule> = {
    chat_praise: { target: "happy", fromBase: 0.5, delta: 0.3, note: "用户夸奖" },
    chat_neglect: { target: "sad", fromBase: 0.4, delta: 0.2, note: "用户冷落" },
    chat_apology: { target: "neutral", fromBase: 0.4, delta: 0.3, note: "用户道歉" },
    chat_argument: { target: "angry", fromBase: 0.5, delta: 0.3, note: "用户争吵" },
    chat_gift: { target: "excited", fromBase: 0.5, delta: 0.35, note: "收到礼物" },
    behavior_purchase: { target: "happy", fromBase: 0.5, delta: 0.25, note: "购买商品" },
    behavior_reading: { target: "neutral", fromBase: 0.4, delta: 0.15, note: "阅读" },
    behavior_music: { target: "happy", fromBase: 0.4, delta: 0.15, note: "听歌" },
    behavior_task_done: { target: "excited", fromBase: 0.5, delta: 0.2, note: "完成任务" },
    behavior_message: { target: "neutral", fromBase: 0.3, delta: 0.05, note: "收到消息" },
    time_long_idle: { target: "sad", fromBase: 0, delta: 0.2, note: "长时间未互动" },
    time_special_date: { target: "excited", fromBase: 0.5, delta: 0.3, note: "特殊日期" },
    voice_happy: { target: "happy", fromBase: 0.45, delta: 0.2, note: "用户语气开心（语音感知）" },
    voice_sad: { target: "sad", fromBase: 0.45, delta: 0.25, note: "用户语气难过（语音感知）" },
    voice_angry: { target: "angry", fromBase: 0.45, delta: 0.25, note: "用户语气生气（语音感知）" },
    voice_excited: { target: "excited", fromBase: 0.45, delta: 0.2, note: "用户语气兴奋（语音感知）" },
    voice_tired: { target: "tired", fromBase: 0.45, delta: 0.15, note: "用户语气疲惫（语音感知）" },
};

export function getEmotionRule(type: EmotionEventType): EmotionRule {
    return EMOTION_RULES[type] ?? { target: "neutral", fromBase: 0.3, delta: 0, note: type };
}