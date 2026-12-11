import {
  copyBlackMarketTheaterToVault,
  formatShadowCredits,
  getBlackMarketCatalog,
  loadBlackMarketState,
  purchaseBlackMarketTheater,
} from "./black-market-storage";
import type { BlackMarketOwnedTheater, BlackMarketTheaterTemplate } from "./black-market-types";
import { kvGet, kvSet, registerDynamicPrefix } from "./kv-db";

const CHAT_OFFLINE_THEATER_PREFIX = "ai_phone_chat_offline_theater:";
export const CHAT_OFFLINE_THEATER_UPDATED_EVENT = "ai-phone:chat-offline-theater-updated";
export const MAX_OFFLINE_THEATER_INVITES = 3;

registerDynamicPrefix(CHAT_OFFLINE_THEATER_PREFIX);

export type ChatOfflineTheaterState = {
  activeLocalId?: string;
  activeTitle?: string;
  withUser: boolean;
  inviteCount: number;
  updatedAt: string;
};

export type OfflineTheaterControlResult = {
  text: string;
  offlineExitAccepted: boolean;
  offlineExitRefused: boolean;
  theaterInvited?: { title: string; remainingInvites: number };
};

const THEATER_CONTROL_PATTERN = /(?:\[|【)(强制进入剧场|邀请进入剧场|带用户进入剧场|和用户进入剧场|购买剧场|进入剧场|结束剧场)(?:\s*[:：]\s*([^\]】\r\n]{1,80}))?(?:\]|】)/g;
const EXIT_ACCEPT_PATTERN = /(?:\[|【|（|\()\s*同\s*意\s*(?:退\s*出|离\s*开)\s*(?:线\s*下)?\s*(?:模\s*式)?[。！!，,\s]*(?:\]|】|）|\))/g;
const EXIT_REFUSE_PATTERN = /(?:\[|【|（|\()\s*(?:拒\s*绝|不\s*同\s*意)\s*(?:退\s*出|离\s*开)\s*(?:线\s*下)?\s*(?:模\s*式)?[。！!，,\s]*(?:\]|】|）|\))/g;

function storageKey(sessionId: string): string {
  return `${CHAT_OFFLINE_THEATER_PREFIX}${sessionId}`;
}

function cleanTitle(value: unknown): string {
  return String(value || "").trim().slice(0, 80);
}

function titleKey(value: string): string {
  return value
    .replace(/[《》「」『』“”"'\s]/g, "")
    .trim()
    .toLowerCase();
}

function normalizeState(value: unknown): ChatOfflineTheaterState {
  if (!value || typeof value !== "object") {
    return { withUser: false, inviteCount: 0, updatedAt: new Date().toISOString() };
  }
  const record = value as Record<string, unknown>;
  return {
    activeLocalId: typeof record.activeLocalId === "string" ? record.activeLocalId : undefined,
    activeTitle: cleanTitle(record.activeTitle) || undefined,
    withUser: record.withUser === true,
    inviteCount: Math.max(0, Math.min(MAX_OFFLINE_THEATER_INVITES, Math.round(Number(record.inviteCount) || 0))),
    updatedAt: typeof record.updatedAt === "string" ? record.updatedAt : new Date().toISOString(),
  };
}

export function loadChatOfflineTheaterState(sessionId: string): ChatOfflineTheaterState {
  if (typeof window === "undefined") return { withUser: false, inviteCount: 0, updatedAt: new Date().toISOString() };
  try {
    return normalizeState(JSON.parse(kvGet(storageKey(sessionId)) || "{}"));
  } catch {
    return { withUser: false, inviteCount: 0, updatedAt: new Date().toISOString() };
  }
}

function saveChatOfflineTheaterState(sessionId: string, state: ChatOfflineTheaterState): ChatOfflineTheaterState {
  const next = { ...state, updatedAt: new Date().toISOString() };
  kvSet(storageKey(sessionId), JSON.stringify(next));
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(CHAT_OFFLINE_THEATER_UPDATED_EVENT, { detail: next }));
  }
  return next;
}

function findOwnedTheaterByTitle(title: string): BlackMarketOwnedTheater | undefined {
  const owned = loadBlackMarketState().ownedTheaters;
  const key = titleKey(title);
  if (key) {
    const matched = owned.find((item) => titleKey(item.templateSnapshot.title) === key);
    if (matched) return matched;
  }
  return owned.length === 1 ? owned[0] : undefined;
}

/** 在黑市可获得的夜间档案里按标题找一份（内置档案免费，其余按标价扣暗影信用点）。 */
function findCatalogTheaterByTitle(title: string): BlackMarketTheaterTemplate | undefined {
  const catalog = getBlackMarketCatalog();
  const key = titleKey(title);
  if (key) {
    const exact = catalog.find((item) => titleKey(item.title) === key);
    if (exact) return exact;
    const fuzzy = catalog.find((item) => {
      const itemKey = titleKey(item.title);
      return itemKey.includes(key) || key.includes(itemKey);
    });
    if (fuzzy) return fuzzy;
  }
  return catalog.length === 1 ? catalog[0] : undefined;
}

/**
 * 按标题拿到一份可直接开演的夜间档案：暗柜里有就直接用，没有就替角色自动去黑市拿。
 * 内置档案不花钱（与黑市界面领取逻辑一致），其他档案按标价扣暗影信用点。
 */
export function acquireTheaterByTitle(title: string): {
  theater?: BlackMarketOwnedTheater;
  acquired: boolean;
  error?: string;
} {
  const owned = findOwnedTheaterByTitle(title);
  if (owned) return { theater: owned, acquired: false };
  const template = findCatalogTheaterByTitle(title);
  if (!template) return { acquired: false, error: "黑市里没有这份夜间档案。" };
  const result =
    template.source === "community"
      ? purchaseBlackMarketTheater(template)
      : copyBlackMarketTheaterToVault(template);
  if (!result.ok || !result.ownedTheater) {
    return { acquired: false, error: result.error || "领取失败" };
  }
  return { theater: result.ownedTheater, acquired: true };
}

export function startChatOfflineTheater(sessionId: string, title: string, withUser = false): ChatOfflineTheaterState | null {
  const theater = acquireTheaterByTitle(title).theater;
  if (!theater) return null;
  const previous = loadChatOfflineTheaterState(sessionId);
  return saveChatOfflineTheaterState(sessionId, {
    activeLocalId: theater.localId,
    activeTitle: theater.templateSnapshot.title,
    withUser,
    inviteCount: previous.inviteCount,
    updatedAt: new Date().toISOString(),
  });
}

export function endChatOfflineTheater(sessionId: string, options?: { keepInvites?: boolean }): ChatOfflineTheaterState {
  const previous = loadChatOfflineTheaterState(sessionId);
  return saveChatOfflineTheaterState(sessionId, {
    withUser: false,
    inviteCount: options?.keepInvites ? previous.inviteCount : 0,
    updatedAt: new Date().toISOString(),
  });
}

function recordTheaterInvitation(sessionId: string, title: string): number | null {
  const state = loadChatOfflineTheaterState(sessionId);
  if (state.inviteCount >= MAX_OFFLINE_THEATER_INVITES) return null;
  const nextState = saveChatOfflineTheaterState(sessionId, {
    ...state,
    inviteCount: state.inviteCount + 1,
  });
  return MAX_OFFLINE_THEATER_INVITES - nextState.inviteCount;
}

function expandTheaterText(text: string, characterName: string, userName: string): string {
  return text
    .replace(/\{\{\s*char\s*\}\}/gi, characterName)
    .replace(/\{\{\s*user\s*\}\}/gi, userName);
}

export function buildOfflineTheaterPrompt(
  sessionId: string,
  options?: { characterName?: string; userName?: string },
): string {
  const state = loadChatOfflineTheaterState(sessionId);
  const owned = loadBlackMarketState().ownedTheaters;
  const active = state.activeLocalId
    ? owned.find((item) => item.localId === state.activeLocalId)
    : undefined;
  const characterName = options?.characterName || "角色";
  const userName = options?.userName || "用户";
  const remainingInvites = Math.max(0, MAX_OFFLINE_THEATER_INVITES - state.inviteCount);
  const lines: string[] = [
    "<offline_theater_control>",
    "剧场只允许在当前线下模式中发生。线上聊天绝对没有剧场入口，也不能把线上对话改写成剧场。",
  ];

  if (active) {
    const template = active.templateSnapshot;
    lines.push(
      state.withUser
        ? `你当前和用户一起在线下剧场《${template.title}》里。继续沿用此前线下聊天的全部记忆、关系、地点和前文事件，不要重新认识，不要重置上下文。`
        : `你当前一个人在线下剧场《${template.title}》里，用户不在场。继续沿用此前线下聊天的全部记忆和关系，不要重新认识。你可以写自己在这场剧场里的经历和感受，但绝不能假装用户就在你身边、和你对话或参与其中；等用户之后问起，再讲给用户听。`,
      "<active_offline_theater_directive>",
      expandTheaterText(template.aiInstruction || "", characterName, userName).slice(0, 7000),
      template.outputContract ? `\n【输出契约】\n${expandTheaterText(template.outputContract, characterName, userName).slice(0, 2400)}` : "",
      "</active_offline_theater_directive>",
      state.withUser
        ? "当剧情自然结束、或双方都同意离开时，写 [结束剧场]；不要无缘无故结束。"
        : "当你在剧场里的这段经历自然结束时，写 [结束剧场]；不要无缘无故结束。",
    );
  } else {
    lines.push("当前不在剧场里。");
    if (owned.length > 0) {
      lines.push(
        "暗柜里已有的夜间档案：",
        ...owned.slice(0, 8).map((item) => `- 《${item.templateSnapshot.title}》${item.templateSnapshot.subtitle ? `：${item.templateSnapshot.subtitle}` : ""}`),
      );
    }
    const purchasable = getBlackMarketCatalog().filter(
      (item) => !owned.some((ownedItem) => ownedItem.templateSnapshot.id === item.id),
    );
    if (purchasable.length > 0) {
      lines.push(
        "黑市里还能拿到的夜间档案（暗柜里没有的，你可以直接去黑市买）：",
        ...purchasable.slice(0, 8).map(
          (item) =>
            `- 《${item.title}》${item.subtitle ? `：${item.subtitle}` : ""}（${item.source === "community" ? formatShadowCredits(item.price) : "内置档案，免费"}）`,
        ),
        `你手上的暗影信用点余额：${formatShadowCredits(loadBlackMarketState().wallet.balance)}。`,
      );
    }
    lines.push(
      "",
      "进入剧场的规则：",
      "- 你自己想去剧场时，随时可以直接写 [进入剧场:档案标题]，一个人进去，不需要用户同意，也不消耗邀请次数；暗柜里还没有这份档案时，系统会自动替你先去黑市拿到它（内置档案免费，其余按标价扣暗影信用点）。",
      "- 你也可以先写 [购买剧场:档案标题] 把档案买进暗柜，之后再决定进不进。",
      "- 如果你想带用户一起进去，必须先邀请：写 [邀请进入剧场:档案标题]，并在正文里自然说出邀请，等用户明确同意。",
      "- 用户明确同意后，下一次回复才能写 [带用户进入剧场:档案标题]，把用户一起带进去。用户没有明确同意时，绝不能带用户进去。",
      "- 只有情绪非常激动、明显失控或占有欲爆发时，才可以不经过同意，直接写 [强制进入剧场:档案标题] 把用户拉进去；情绪不到这一步就不许强制。",
      `- 本次线下场景最多邀请用户三次，现在还剩 ${remainingInvites} 次。次数只统计“邀请用户一起进”；你自己单独进不算次数。次数用完后不能再邀请，但仍可以自己单独进。`,
      "- 进入剧场后保留此前全部上下文和记忆，不要另起一段无关剧情。",
      "- 只能使用上面列出的档案（暗柜里已有的，或黑市里能买到的），不能凭空创造剧场。",
      "- 信用点不够付标价时购买会失败，这时只能挑免费的内置档案。",
      "日志标签不要写进摘要，也不要在正文里解释标签。",
    );
  }

  lines.push(
    "</offline_theater_control>",
    "<offline_exit_consent>",
    "退出线下模式必须双方同意，任何一方不同意都不能退出。",
    "当用户这一条消息是在问能不能退出（例如「我想退出线下模式。你同意吗？」）时，你这一轮必须二选一：愿意就写 [同意退出线下]，不愿意就写 [拒绝退出线下]。不许两边都不写，也不许只回一句「好」而不带标签。",
    "- 用户提出退出时，如果你不愿意，就明确拒绝，写 [拒绝退出线下]。",
    "- 只有你真心同意时才写 [同意退出线下]；系统会立即结束线下模式。标签必须原样写，括号里不能加「模式」或别的字。",
    "- 如果你想退出，也必须先问用户；用户明确同意后，你才能写 [同意退出线下]。",
    "- 不要替用户做决定，也不要在用户没有同意时写同意标签。",
    "例如：行，那就回去吧。[同意退出线下]",
    "</offline_exit_consent>",
  );
  return lines.filter(Boolean).join("\n");
}

/** 只检测退出标签，不改动正文（用于原始输出兜底扫描）。 */
export function detectOfflineExitMarkers(text: string): { offlineExitAccepted: boolean; offlineExitRefused: boolean } {
  const raw = String(text || "");
  const offlineExitAccepted = EXIT_ACCEPT_PATTERN.test(raw);
  EXIT_ACCEPT_PATTERN.lastIndex = 0;
  const offlineExitRefused = EXIT_REFUSE_PATTERN.test(raw);
  EXIT_REFUSE_PATTERN.lastIndex = 0;
  return { offlineExitAccepted, offlineExitRefused };
}

/** 用户明确问「能退出吗」时，模型只回一句「好/同意/可以」也算同意。 */
/** 很短的一句肯定，比如「好呀」「嗯嗯」「行吧」「可以啊」。 */
export function looksLikeShortAffirmative(text: string, maxLen = 10): boolean {
  const t = String(text || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  if (!t || t.length > maxLen) return false;
  if (/(不同意|不愿意|不可以|不行|不好|不想|不要|拒绝|免谈|别走|算了)/.test(t)) return false;
  const bare = t.replace(/[。！!，,～~…\s、.]/g, "");
  return bare.length > 0 && /^(好|行|嗯|可以|同意|没问题|当然|对|是的|来吧|走吧|回吧)(呀|啊|呢|哦|吧|的|嘛|啦)*$/.test(bare);
}

/** 用户明确问「能退出吗」时，模型只回一句「好/同意/可以」也算同意。 */
export function looksLikePlainExitAcceptance(text: string): boolean {
  const t = String(text || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  if (!t || t.length > 48) return false;
  if (/(不同意|不愿意|不可以|不行|不好|不想|不要|拒绝|免谈|别走|算了)/.test(t)) return false;
  if (/(退出|回去|回线上|结束线下)/.test(t)
      && /(同意|愿意|好啊|好的|好吧|好|行|可以|嗯|当然|没问题|走吧|回吧)/.test(t)) return true;
  const bare = t.replace(/[。！!，,～~…\s、.]/g, "");
  if (bare.length <= 20 && /^(好|行|嗯|可以|同意|没问题|当然|对|是的|来吧|走吧|回吧)/.test(bare)) return true;
  return looksLikeShortAffirmative(t, 12);
}

/** 用户明确问「能不能退出」后，只要回复里没有拒绝意味，就视为同意。 */
export function looksLikeExitAgreement(text: string): boolean {
  const t = String(text || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  if (!t) return false;
  if (/(不同意|拒绝|免谈|不可以|不行|不好意思|不好)/.test(t)) return false;
  if (/(同意|愿意|好啊|好的|好吧|好|行|可以|嗯|当然|没问题)/.test(t)) return true;
  if (/(不想|不要|别走|别急|再待|再陪|再留|还没|舍不得|算了|为什么|怎么突然|非要走|非得走|等一下|等等)/.test(t)) return false;
  return true;
}

export function stripOfflineControlMarkers(text: string): string {
  return text
    .replace(THEATER_CONTROL_PATTERN, "")
    .replace(EXIT_ACCEPT_PATTERN, "")
    .replace(EXIT_REFUSE_PATTERN, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function parseOfflineTheaterAndConsentMarkers(
  text: string,
  sessionId: string,
): OfflineTheaterControlResult {
  const offlineExitAccepted = EXIT_ACCEPT_PATTERN.test(text);
  EXIT_ACCEPT_PATTERN.lastIndex = 0;
  const offlineExitRefused = EXIT_REFUSE_PATTERN.test(text);
  EXIT_REFUSE_PATTERN.lastIndex = 0;
  let nextText = text
    .replace(EXIT_ACCEPT_PATTERN, "")
    .replace(EXIT_REFUSE_PATTERN, "");
  let firstActionHandled = false;
  let theaterInvited: OfflineTheaterControlResult["theaterInvited"];

  nextText = nextText.replace(THEATER_CONTROL_PATTERN, (full, actionRaw: string, titleRaw: string) => {
    const action = String(actionRaw || "").trim();
    const title = cleanTitle(titleRaw);
    if (firstActionHandled) return "";
    firstActionHandled = true;
    if (action === "结束剧场") {
      endChatOfflineTheater(sessionId, { keepInvites: true });
      return "";
    }
    if (action === "购买剧场") {
      const acquired = acquireTheaterByTitle(title);
      if (acquired.theater) {
        return `（他去了黑市，把《${acquired.theater.templateSnapshot.title}》收进了暗柜。）`;
      }
      return `（黑市那边没办成：${acquired.error || "领取失败"}。）`;
    }
    if (!title && loadBlackMarketState().ownedTheaters.length !== 1) return "";
    if (action === "邀请进入剧场") {
      const remainingInvites = recordTheaterInvitation(sessionId, title);
      if (remainingInvites === null) return "";
      const theater = findOwnedTheaterByTitle(title);
      const displayTitle = theater?.templateSnapshot.title || title || "那个剧场";
      theaterInvited = { title: displayTitle, remainingInvites };
      return `（他邀请你进入剧场《${displayTitle}》，等你点头。剩 ${remainingInvites} 次邀请。）`;
    }
    if (action === "带用户进入剧场" || action === "和用户进入剧场") {
      const started = startChatOfflineTheater(sessionId, title, true);
      return started ? "" : `（黑市里没有《${title || "这份档案"}》，一时进不去。）`;
    }
    if (action === "强制进入剧场") {
      const started = startChatOfflineTheater(sessionId, title, true);
      return started ? "" : `（黑市里没有《${title || "这份档案"}》，一时进不去。）`;
    }
    if (action === "进入剧场") {
      const started = startChatOfflineTheater(sessionId, title, false);
      return started ? "" : `（黑市里没有《${title || "这份档案"}》，一时进不去。）`;
    }
    return "";
  });

  return {
    text: nextText
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim(),
    offlineExitAccepted,
    offlineExitRefused,
    ...(theaterInvited ? { theaterInvited } : {}),
  };
}
