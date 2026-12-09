// lib/chat-offline-consent.ts
// 线下模式的「进入」同意：用户邀请角色、角色邀请用户、情绪失控时强制拉入。
import { kvGet, kvRemove, kvSet, registerDynamicPrefix } from "./kv-db";

const CHAT_OFFLINE_CONSENT_PREFIX = "ai_phone_chat_offline_consent:";
registerDynamicPrefix(CHAT_OFFLINE_CONSENT_PREFIX);

export type OfflineConsentState = {
    /** 用户已邀请角色，等角色表态 */
    pendingUserRequest?: { at: string };
    /** 角色已邀请用户，等用户点同意/拒绝 */
    pendingCharacterInvite?: { reason?: string; at: string };
    updatedAt?: string;
};

export type OfflineConsentControl = {
    text: string;
    enterAccepted: boolean;
    enterRefused: boolean;
    invited?: { reason?: string };
    forced?: { reason?: string };
};

const ACCEPT_PATTERN = /(?:\[|【)\s*同\s*意\s*(?:进入)?\s*线\s*下\s*(?:模式)?\s*(?:\]|】)/g;
const REFUSE_PATTERN = /(?:\[|【)\s*(?:拒\s*绝|不\s*同\s*意)\s*(?:进入)?\s*线\s*下\s*(?:模式)?\s*(?:\]|】)/g;
const INVITE_PATTERN = /(?:\[|【)\s*邀\s*请\s*(?:进入)?\s*线\s*下\s*(?:模式)?\s*(?:[:：]\s*([^\]】\r\n]{1,80}))?(?:\]|】)/g;
const FORCE_PATTERN = /(?:\[|【)\s*强\s*制\s*(?:进入)?\s*线\s*下\s*(?:模式)?\s*(?:[:：]\s*([^\]】\r\n]{1,80}))?(?:\]|】)/g;

function storageKey(sessionId: string): string {
    return CHAT_OFFLINE_CONSENT_PREFIX + sessionId;
}

function normalizeState(value: unknown): OfflineConsentState {
    if (!value || typeof value !== "object") return {};
    const record = value as Record<string, unknown>;
    const state: OfflineConsentState = {};
    const pendingUser = record.pendingUserRequest as { at?: unknown } | undefined;
    if (pendingUser && typeof pendingUser === "object" && typeof pendingUser.at === "string") {
        state.pendingUserRequest = { at: pendingUser.at };
    }
    const pendingInvite = record.pendingCharacterInvite as { reason?: unknown; at?: unknown } | undefined;
    if (pendingInvite && typeof pendingInvite === "object" && typeof pendingInvite.at === "string") {
        state.pendingCharacterInvite = {
            ...(typeof pendingInvite.reason === "string" && pendingInvite.reason.trim()
                ? { reason: pendingInvite.reason.trim().slice(0, 80) }
                : {}),
            at: pendingInvite.at,
        };
    }
    if (typeof record.updatedAt === "string") state.updatedAt = record.updatedAt;
    return state;
}

/** 用户邀请超过这么久还没得到明确答复，就当作过期，允许重新邀请。 */
const PENDING_REQUEST_TTL_MS = 10 * 60 * 1000;

export function loadOfflineConsentState(sessionId: string): OfflineConsentState {
    if (!sessionId) return {};
    try {
        const state = normalizeState(JSON.parse(kvGet(storageKey(sessionId)) || "{}"));
        const at = state.pendingUserRequest ? Date.parse(state.pendingUserRequest.at) : NaN;
        if (state.pendingUserRequest && (!Number.isFinite(at) || Date.now() - at > PENDING_REQUEST_TTL_MS)) {
            delete state.pendingUserRequest;
        }
        return state;
    } catch {
        return {};
    }
}

function saveOfflineConsentState(sessionId: string, state: OfflineConsentState): void {
    if (!state.pendingUserRequest && !state.pendingCharacterInvite) {
        kvRemove(storageKey(sessionId));
        return;
    }
    kvSet(storageKey(sessionId), JSON.stringify({ ...state, updatedAt: new Date().toISOString() }));
}

export function markOfflineEnterRequest(sessionId: string): void {
    const state = loadOfflineConsentState(sessionId);
    saveOfflineConsentState(sessionId, {
        ...state,
        pendingUserRequest: { at: new Date().toISOString() },
    });
}

/** 清掉所有待处理邀请（用户拒绝、角色回应、进入线下之后） */
export function clearOfflineConsent(sessionId: string): void {
    if (!sessionId) return;
    kvRemove(storageKey(sessionId));
}

/** 从线上回复里取出线下邀请/同意标签，并把标签从正文中删掉 */
export function parseOfflineConsentMarkers(text: string, sessionId: string): OfflineConsentControl {
    const raw = String(text || "");
    const enterAccepted = ACCEPT_PATTERN.test(raw);
    ACCEPT_PATTERN.lastIndex = 0;
    const enterRefused = REFUSE_PATTERN.test(raw);
    REFUSE_PATTERN.lastIndex = 0;

    const found: { invited?: { reason?: string }; forced?: { reason?: string } } = {};
    let next = raw
        .replace(ACCEPT_PATTERN, "")
        .replace(REFUSE_PATTERN, "");
    next = next
        .replace(FORCE_PATTERN, (_full, reasonRaw: string) => {
            const reason = String(reasonRaw || "").trim();
            found.forced = reason ? { reason } : {};
            return "";
        })
        .replace(INVITE_PATTERN, (_full, reasonRaw: string) => {
            const reason = String(reasonRaw || "").trim();
            found.invited = reason ? { reason } : {};
            return "";
        });

    const state = loadOfflineConsentState(sessionId);
    let changed = false;
    if (enterAccepted || enterRefused) {
        if (state.pendingUserRequest) { delete state.pendingUserRequest; changed = true; }
    }
    if (found.forced) {
        if (state.pendingUserRequest) { delete state.pendingUserRequest; changed = true; }
        if (state.pendingCharacterInvite) { delete state.pendingCharacterInvite; changed = true; }
    } else if (found.invited) {
        state.pendingCharacterInvite = {
            ...(found.invited.reason ? { reason: found.invited.reason } : {}),
            at: new Date().toISOString(),
        };
        changed = true;
    }
    if (changed) saveOfflineConsentState(sessionId, state);

    return {
        text: next
            .replace(/[ \t]+\n/g, "\n")
            .replace(/\n{3,}/g, "\n\n")
            .trim(),
        enterAccepted,
        enterRefused,
        ...(found.invited ? { invited: found.invited } : {}),
        ...(found.forced ? { forced: found.forced } : {}),
    };
}

/** 已经在等角色回答「愿不愿意」时，只要回复里有明确同意、且没有硬拒绝，就算同意。 */
export function looksLikeEntryAgreement(text: string): boolean {
    const t = String(text || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (!t) return false;
    if (/(不同意|不愿意|不好意思|不可以|不行|不好|不要|不想|拒绝|免谈|改天|算了)/.test(t)) return false;
    return /(同意|愿意|可以|好啊|好的|好吧|好|行|嗯|当然|没问题|来吧)/.test(t);
}

/** 模型没写标签、但用一句很短的肯定回答了邀请时，兜底判定为同意。 */
export function looksLikePlainEntryAcceptance(text: string): boolean {
    const t = String(text || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (!t || t.length > 48) return false;
    if (/(不同意|不愿意|不可以|不行|不好|不想|不要|拒绝|免谈|改天|算了)/.test(t)) return false;
    if (/(同意|愿意|可以|好啊|好的|好吧|好|行|嗯|当然|没问题|来吧)/.test(t)) return true;
    return /^(走|来吧)[。！!，,～~…\s]*$/.test(t);
}

export function stripOfflineConsentMarkers(text: string): string {
    return String(text || "")
        .replace(ACCEPT_PATTERN, "")
        .replace(REFUSE_PATTERN, "")
        .replace(INVITE_PATTERN, "")
        .replace(FORCE_PATTERN, "");
}

/** 线上聊天时给模型的「线下进入」规则 */
export function buildOnlineOfflineConsentPrompt(
    sessionId: string,
    names: { characterName: string; userName: string },
): string {
    const state = loadOfflineConsentState(sessionId);
    const lines = ["<offline_consent>", "线下模式是面对面场景，必须双方同意才能进入。"];
    if (state.pendingUserRequest) {
        lines.push(
            names.userName + "刚刚正式邀请你进入线下模式，你还没有回答。",
            "这一轮必须给出决定：愿意就写 [同意进入线下]，不愿意就写 [拒绝进入线下]。",
            "标签必须原样写，括号里不能加「模式」或别的字；标签是给系统的判定，不是台词，正文照常写你的反应，不要解释标签。",
            "例如：好啊，那你过来。[同意进入线下]",
        );
    } else {
        lines.push("对方邀请你时：愿意就写 [同意进入线下]，不愿意就写 [拒绝进入线下]。");
    }
    lines.push(
        "你自己也可以主动邀请：写 [邀请进入线下:一句理由]，并在正文里自然说出口，等对方点同意。",
        "只有情绪非常激动、快要控制不住时，才可以写 [强制进入线下:理由]，系统会直接把你和对方拉进线下。平时不许用。",
        "不要替对方做决定；对方没点同意之前，不要当作已经进入线下。",
        "</offline_consent>",
    );
    return lines.join("\n");
}
