// lib/jiwen/chat-affect.ts — 用聊天内容驱动积温五轴
// 纯本地规则，不发额外请求：从用户这条消息里读语气，给积温一个很小的心跳增量。

import type { JiwenDelta } from "./jiwen.cjs";

const POSITIVE = /(喜欢|爱你|想你|想我|抱抱|亲亲|贴贴|谢谢|辛苦|乖|可爱|好看|厉害|真棒|开心|高兴|幸福|陪你|别走|在呢|宝宝|宝贝|老公|老婆|亲爱的|么么|心动|好帅|好美|期待)/g;
const NEGATIVE = /(讨厌|烦死|好烦|烦人|滚|生气|难过|不开心|伤心|哭|失望|分手|不理你|闭嘴|恶心|无聊|敷衍|受够|别烦我)/g;
const INTIMATE = /(抱|亲|贴|想你|爱你|喜欢你|陪我|要你|馋|心动|睡)/g;
const APOLOGY = /(对不起|抱歉|我错了|别生气|原谅我|哄哄|不气)/g;
const COLD = /^(哦|噢|喔|嗯|嗯嗯|行|可以|知道了|随便|呵呵|在忙|忙|稍后|再说|无所谓|……|\.\.\.)[。.!！?？~～…\s]*$/;
const DISMISSIVE = /(随便吧|无所谓|你随意|爱怎样怎样|不想聊|别说了|懒得说)/;

function clamp(value: number, min: number, max: number): number {
    return Math.max(min, Math.min(max, value));
}

function countMatches(text: string, pattern: RegExp): number {
    const matched = text.match(pattern);
    return matched ? matched.length : 0;
}

/** 把一条用户消息折算成积温增量（幅度很小，多次累积才明显）。 */
export function analyzeUserMessageAffect(raw: string): JiwenDelta {
    const text = String(raw || "").trim();
    if (!text) return {};

    // 被回复本身就有一点点被在意：轻微开心、放松
    let valence = 0.015;
    let arousal = -0.005;
    let pride = 0;
    let immersion = 0;
    let connection = 0;

    const positive = countMatches(text, POSITIVE);
    const negative = countMatches(text, NEGATIVE);
    const intimate = countMatches(text, INTIMATE);
    const apology = countMatches(text, APOLOGY);

    if (positive > 0) {
        valence += Math.min(0.09, 0.035 * positive);
        arousal += Math.min(0.04, 0.015 * positive);
        pride -= Math.min(0.06, 0.025 * positive);
    }
    if (negative > 0) {
        valence -= Math.min(0.13, 0.045 * negative);
        arousal += Math.min(0.08, 0.03 * negative);
        pride += Math.min(0.07, 0.03 * negative);
    }
    if (intimate > 0) {
        valence += Math.min(0.05, 0.02 * intimate);
        pride -= Math.min(0.05, 0.02 * intimate);
        immersion += Math.min(0.05, 0.02 * intimate);
    }
    if (apology > 0) {
        valence += 0.05;
        arousal -= 0.02;
        pride -= 0.03;
    }
    if (COLD.test(text)) {
        valence -= 0.055;
        arousal += 0.02;
        pride += 0.04;
        connection += 0.04;
    }
    if (DISMISSIVE.test(text)) {
        valence -= 0.06;
        arousal += 0.03;
        pride += 0.05;
        connection += 0.03;
    }

    if (/[?？]/.test(text)) arousal += 0.01;
    if (/[!！]/.test(text)) arousal += 0.015;
    if (text.length >= 80) immersion += 0.03;
    if (text.length >= 200) immersion += 0.02;

    return {
        connection: clamp(connection, 0, 0.08),
        pride: clamp(pride, -0.08, 0.08),
        valence: clamp(valence, -0.16, 0.12),
        arousal: clamp(arousal, -0.05, 0.1),
        immersion: clamp(immersion, 0, 0.08),
    };
}
