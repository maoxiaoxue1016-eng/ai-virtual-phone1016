// lib/tool-call-guard.ts — 工具调用的硬性刹车
// 纪律（云野 2026-12-07）：
//   1) 纯聊天轮不调工具：办完现实里留不下东西的，直接开口
//   2) 同一工具连续失败或空结果 2 次 → 停手，用文字说明
//   3) 真任务按“分段预算”放行：每段 8 次，段末盘点一次，没做完自动续，最多 4 段
//   4) 同一工具 + 同一参数重复 3 次 → 视为原地打转，停手
// 提示词负责“让模型知道”，这里负责“模型不听时也能拦住”。

export const TOOL_SEGMENT_SIZE = 8;
export const MAX_TOOL_SEGMENTS = 4;
export const MAX_TOOL_CALLS_PER_TURN = TOOL_SEGMENT_SIZE * MAX_TOOL_SEGMENTS;
export const MAX_CONSECUTIVE_TOOL_FAILURES = 2;
export const MAX_REPEAT_IDENTICAL_CALLS = 2;
/** 同一个工具在一轮里最多用几次；超过就是同一件事在反复做 */
export const MAX_SAME_TOOL_CALLS = 8;

/** 明确的请求句式：命中就按任务处理，不判成纯聊天 */
const REQUEST_HINT = /(帮我|帮忙|替我|代我|给我|麻烦|请你|你去|去把|把.{0,12}(发给|放在|放进|打开|关掉|删掉|买|寄|送)|能不能|可不可以|可以.{0,6}吗|来一下|安排一下)/;

/** 强动作词：命中且不是在讲情绪，就当作可能需要工具 */
const ACTION_HINT = /(发|查|搜|打开|关闭|关掉|写|改|删|买|下单|付款|转账|订|预约|提醒|记住|存|下载|安装|卸载|运行|执行|截图|翻译|生成|画|建|创建|添加|设置|连接|调用|刷新|同步|备份|恢复|导入|导出|上传|分享|转发|评论|点赞|关注|私信|拍|录|播放|暂停|停止|安排|规划|检查|确认|叫|寄|退|取消|拍照|录音)/;

/** 情绪、寒暄、撒娇：用来把“带着动作词的情绪话”判回聊天 */
const MOOD_HINT = /(累|困|烦|难过|开心|想你|哈哈|晚安|早安|抱抱|亲亲|气死|郁闷|焦虑|失眠|无聊|好想|不想|讨厌|喜欢|爱你|在吗|干嘛|陪我|哭|笑|委屈|绷不住)/;

/**
 * 这条用户消息是不是“纯聊天轮”。
 * 纯聊天轮里工具清单根本不进上下文，模型连“要不要点工具”都不用想。
 */
export function isChatOnlyUserTurn(text: string, hasMedia = false): boolean {
    if (hasMedia) return false;
    const value = String(text || "").trim();
    if (!value) return true;
    if (REQUEST_HINT.test(value)) return false;
    if (ACTION_HINT.test(value)) {
        // 带动作词但整句在讲情绪：“今天累得不想动了”
        if (MOOD_HINT.test(value) && value.length > 16) return true;
        return false;
    }
    return true;
}

export type GuardToolResult = {
    name: string;
    success: boolean;
    error?: string;
    data?: string;
    json?: unknown;
    userNotice?: string;
    mediaAttachments?: unknown[];
};

/** 成功但什么都没返回，也算空转。 */
export function isEmptyToolResult(result: GuardToolResult): boolean {
    if (!result.success || result.error) return false;
    if (typeof result.userNotice === "string" && result.userNotice.trim()) return false;
    if (Array.isArray(result.mediaAttachments) && result.mediaAttachments.length > 0) return false;
    if (typeof result.data === "string" && result.data.trim()) return false;
    const json = result.json;
    if (json !== undefined && json !== null) {
        if (typeof json === "string") return !json.trim();
        if (Array.isArray(json)) return json.length === 0;
        if (typeof json === "object") return Object.keys(json as Record<string, unknown>).length === 0;
        return false;
    }
    return true;
}

export type GuardToolCallLike = { name: string; args?: unknown };

function signatureOf(call: GuardToolCallLike): string {
    let args = "";
    try {
        args = call.args === undefined ? "" : JSON.stringify(call.args);
    } catch {
        args = String(call.args);
    }
    return `${call.name}::${args}`;
}

export class ToolCallGovernor {
    private used = 0;
    private segments = 1;
    private streaks = new Map<string, number>();
    private signatures = new Map<string, number>();
    private nameCounts = new Map<string, number>();
    private stopReasonText = "";
    private checkpointPending = false;
    private successTotal = 0;

    get usedCount(): number {
        return this.used;
    }

    /** 本轮真正成功、且拿到了东西的工具结果数 */
    get successCount(): number {
        return this.successTotal;
    }

    get segmentCount(): number {
        return this.segments;
    }

    /** 当前已经解锁的预算 */
    get budget(): number {
        return Math.min(MAX_TOOL_CALLS_PER_TURN, TOOL_SEGMENT_SIZE * this.segments);
    }

    /** 只剩硬刹车才算真停；段末等待盘点不算 */
    get shouldStop(): boolean {
        return Boolean(this.stopReasonText);
    }

    get reason(): string {
        return this.stopReasonText;
    }

    /** 段末且还没盘点 */
    get awaitingCheckpoint(): boolean {
        return this.checkpointPending && !this.stopReasonText;
    }

    /** 按剩余预算放行调用；超出的先不放行，等段末盘点。 */
    take<T extends GuardToolCallLike>(calls: T[]): { allowed: T[]; blocked: T[]; segmentEnded: boolean } {
        if (this.stopReasonText) return { allowed: [], blocked: calls, segmentEnded: false };
        const remaining = Math.max(0, this.budget - this.used);
        const allowed = calls.slice(0, remaining);
        const blocked = calls.slice(allowed.length);
        this.used += allowed.length;
        const segmentEnded = blocked.length > 0;
        if (segmentEnded) this.checkpointPending = true;
        return { allowed, blocked, segmentEnded };
    }

    /** 记录放行的调用，用于识别“同一动作同一参数原地打转”。 */
    noteCalls(calls: GuardToolCallLike[]): void {
        for (const call of calls) {
            const name = String(call.name || "").trim() || "(未命名工具)";
            const key = signatureOf(call);
            const next = (this.signatures.get(key) || 0) + 1;
            this.signatures.set(key, next);
            if (next >= MAX_REPEAT_IDENTICAL_CALLS) {
                this.stopReasonText = `用同样的参数反复调用「${name}」${next} 次，没有新进展`;
            }
            const nameNext = (this.nameCounts.get(name) || 0) + 1;
            this.nameCounts.set(name, nameNext);
            if (nameNext >= MAX_SAME_TOOL_CALLS) {
                this.stopReasonText = `「${name}」这一轮已经做了 ${nameNext} 次，同一件事不要反复做第二遍`;
            }
        }
    }

    /**
     * 段末盘点：还有段就续一段，并给模型一句“还剩什么”的提示；
     * 段数用完才真正刹车。
     */
    resolveCheckpoint(): { continued: boolean; message: string } {
        if (!this.checkpointPending || this.stopReasonText) return { continued: false, message: "" };
        this.checkpointPending = false;
        if (this.segments >= MAX_TOOL_SEGMENTS) {
            this.stopReasonText = `这条消息已经用了 ${this.used} 次工具，到了上限`;
            return { continued: false, message: "" };
        }
        this.segments += 1;
        const left = Math.max(0, this.budget - this.used);
        return {
            continued: true,
            message: `（系统提示：这一轮已经做完 ${this.used} 个动作，剩下的先没执行。如果用户交代的任务还没做完，用一句话说清还剩什么，然后继续调用工具，这一轮还能用 ${left} 次；如果已经做完，直接回复用户，不要把没做的说成做完了。已经成功做过的动作不要为了「确认」再做第二遍。）`,
        };
    }

    /** 记录本次结果，维护“同一工具连续失败”计数。 */
    observe(results: GuardToolResult[]): void {
        for (const result of results) {
            const name = String(result.name || "").trim() || "(未命名工具)";
            const failed = !result.success || Boolean(result.error) || isEmptyToolResult(result);
            if (!failed) {
                this.streaks.set(name, 0);
                this.successTotal += 1;
                continue;
            }
            const next = (this.streaks.get(name) || 0) + 1;
            this.streaks.set(name, next);
            if (next >= MAX_CONSECUTIVE_TOOL_FAILURES) {
                this.stopReasonText = `「${name}」连续失败或返回空结果 ${next} 次`;
            }
        }
    }
}

/**
 * 每一轮工具执行完给模型的一句话：成功就别重做，失败才允许换法子重试一次。
 */
export function buildToolRoundNudge(hadFailure: boolean, successNames: string[]): string {
    if (hadFailure) {
        return "（系统提示：刚才有动作没成功。先看失败原因，必要时换一种方式重试一次；不要用同样的参数反复试，也不要把没做的说成做完了。）";
    }
    const names = Array.from(new Set(successNames.filter(Boolean)));
    const list = names.length > 0 ? `（${names.slice(0, 6).join("、")}）` : "";
    return `（系统提示：刚才的动作都成功了${list}。如果这件事已经全部做完，就直接回复用户说结果，不要为了「确认一下」再把同一个动作做第二遍，也不要把已经做过的事再说一遍还没做。只有确实还有没做的下一步，才继续调用工具。）`;
}

/** 触发刹车时，替角色说一句人话，避免用户只看到一堆动作卡片。 */
export function buildToolStopNotice(reason: string, results: GuardToolResult[]): string {
    const summary = results
        .slice(-3)
        .map(result => {
            if (result.userNotice) return result.userNotice;
            return result.success ? `✓ ${result.name} 已完成` : `✗ ${result.name}: ${result.error || "没有返回结果"}`;
        })
        .filter(Boolean)
        .join("；");
    const head = reason || "这一步先停一下";
    return summary
        ? `先停一下——${head}。刚才做完的是：${summary}。剩下的我换个方式再试，还是先放着？`
        : `先停一下——${head}。这一步卡住了，我如实告诉你，不硬凑一个“完成了”。`;
}

// ── 事后校验：说了“已经做了”，但其实一个工具都没成功返回 ──────────────
// 只认很窄的句式，不认泛泛的“好了/完成了”，避免误伤剧情里的话。

const COMPLETION_CLAIM_PATTERNS: RegExp[] = [
    /(?:已经|已)(?:帮你|给你|替你)[^，。！？\n]{0,12}(?:发|买|下单|装|设|寄|订|改|删|存|下载|建|放|转|传)/,
    /(?:已经|已)(?:发|买|下单|安装|设置|寄|订|存|下载|建|放|传)[^，。！？\n]{0,4}了/,
    /(?:已经|已)把[^，。！？\n]{0,12}(?:发|买|下单|装|设|寄|订|改|删|存|下载|建|放|转|传)[^，。！？\n]{0,3}了/,
    /(?:买好|安装好|设置好|发过去|发出去了|下单了|寄出去了|订好了|存好了|下载好了|装好了)/,
];

/**
 * 返回命中的“空口完成声明”原话；有真实工具结果时一律返回 null。
 */
export function detectUnbackedCompletionClaim(text: string, hadSuccessfulTool: boolean): string | null {
    if (hadSuccessfulTool) return null;
    const value = String(text || "");
    if (!value.trim()) return null;
    for (const pattern of COMPLETION_CLAIM_PATTERNS) {
        const match = value.match(pattern);
        if (match && match[0]) return match[0];
    }
    return null;
}

/** 让模型自己把话圆回来：要么真去做，要么改成如实说。 */
export function buildHonestyNudge(claim: string): string {
    return [
        "（系统校验：你刚才写了「" + claim + "」这类完成话，但这条消息里没有任何工具成功返回。",
        "要么现在真的调用工具把事情做掉，要么改成如实说：你还没做、正准备做、或者做不到。",
        "不许把没做的说成做完了。）",
    ].join("");
}

/** 第二次还说空话时，直接把声明改掉，保证说出去的话是真的。 */
export function maskCompletionClaims(text: string): string {
    let out = String(text || "");
    for (const pattern of COMPLETION_CLAIM_PATTERNS) {
        out = out.replace(pattern, "我还没真的执行");
    }
    return out;
}
