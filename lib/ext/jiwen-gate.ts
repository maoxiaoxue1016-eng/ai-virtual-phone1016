// lib/ext/jiwen-gate.ts  ——  外挂层（B 层），不属于作者代码
//
// 作用：把「积温引擎」对上游代码的所有调用收敛到一个文件。
// 上游文件里只保留 1 行 import + 1 行调用，作者更新时无需重新合并逻辑。

type JiwenModule = typeof import("@/lib/jiwen");

function loadJiwen(): Promise<JiwenModule> {
    return import("@/lib/jiwen");
}

/**
 * 自主消息门控：返回 true 表示允许发消息。
 * 积温不可用时返回 true（退回作者原本的逻辑，不阻断功能）。
 */
export async function evaluateJiwenGate(
    characterId: string,
    idleHours: number | null,
    now: Date,
): Promise<boolean> {
    if (typeof window === "undefined") return true;
    try {
        const jiwen = await loadJiwen();
        const lastState = await jiwen.getJiwenState(characterId);
        let minutes = 60;
        if (lastState && lastState.lastTick) {
            const lastTickMs = Date.parse(lastState.lastTick);
            if (Number.isFinite(lastTickMs)) {
                minutes = Math.max(1, Math.min(600, (now.getTime() - lastTickMs) / 60000));
            }
        } else {
            // 首次运行：用「未互动时长」播种初始温暖
            minutes = Math.max(30, Math.min(600, (idleHours ?? 4) * 60));
        }
        // 前台应用感知：用户最近在用手机但没回消息 → 想念加深（仅 APK 有数据）
        await jiwen.seedJiwenIfNew(characterId, idleHours);
        await jiwen.syncPhoneActivityToJiwen(characterId);
        const triggers = await jiwen.tickJiwen(characterId, minutes);
        return triggers.some(trigger => trigger.action === "contact");
    } catch (error) {
        console.warn("[ext/jiwen] gate failed, allowing message:", error);
        return true;
    }
}

/** 主动消息的内心状态与语气提示，注入提示词。 */
export async function buildJiwenHint(characterId: string): Promise<string> {
    try {
        const jiwen = await loadJiwen();
        return await jiwen.buildJiwenPromptHint(characterId);
    } catch {
        return "";
    }
}

/** 主动消息发出后，轻微释放「想念」需求，避免立刻重复触发。 */
export async function onAutonomousMessageSent(characterId: string): Promise<void> {
    try {
        const jiwen = await loadJiwen();
        await jiwen.applyJiwenDelta(characterId, { connection: -0.12, arousal: 0.02 });
    } catch {
        /* 积温不可用时忽略 */
    }
}

/** 用户发来一条消息：重置「想联系」，并按消息语气微调积温。聊天页调用，不阻塞渲染。 */
export function onUserMessage(characterId: string, text: string): void {
    void loadJiwen()
        .then(jiwen => jiwen.noteUserMessage(characterId, text))
        .catch(() => { /* 积温不可用时忽略 */ });
}

/** 兼容旧调用：只重置「想联系」需求。 */
export function onUserReply(characterId: string): void {
    void loadJiwen()
        .then(jiwen => jiwen.noteUserReply(characterId))
        .catch(() => { /* 积温不可用时忽略 */ });
}