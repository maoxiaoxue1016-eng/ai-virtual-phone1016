import { findShelfProduct, SHELF_CATEGORY_LABELS } from "./black-market-shelf-catalog";
import { consumeShelfItem, loadShelfInventory } from "./black-market-shelf-storage";

export type OfflineBlackMarketItemUse = {
  productId: string;
  name: string;
  remainingUses: number;
  broken: boolean;
};

export type OwnedOfflineBlackMarketItem = {
  productId: string;
  name: string;
  categoryLabel: string;
  effect: string;
  stock: number;
  remainingUses: number;
};

const ITEM_TAG_PATTERN = /(?:\[|【)使用黑市道具\s*[:：]\s*([^\]】\r\n]{1,80})(?:\]|】)/g;
const MAX_ITEM_TAGS_PER_TURN = 12;

function cleanItemText(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

function itemKey(value: string): string {
  return cleanItemText(value)
    .replace(/[「」『』“”"'《》<>()（）\[\]【】]/g, "")
    .replace(/\s+/g, "")
    .toLowerCase();
}

export function getOwnedBlackMarketItemsForOffline(limit = 24): OwnedOfflineBlackMarketItem[] {
  const grouped = new Map<string, OwnedOfflineBlackMarketItem>();
  for (const owned of loadShelfInventory()) {
    const product = findShelfProduct(owned.productId);
    const existing = grouped.get(owned.productId);
    if (existing) {
      existing.stock += 1;
      existing.remainingUses += Math.max(0, owned.maxUses - owned.useCount);
      continue;
    }
    grouped.set(owned.productId, {
      productId: owned.productId,
      name: owned.name || product?.name || "未知道具",
      categoryLabel: product ? SHELF_CATEGORY_LABELS[product.category] || "黑市藏品" : "黑市藏品",
      effect: cleanItemText(product?.effect || product?.description || ""),
      stock: 1,
      remainingUses: Math.max(0, owned.maxUses - owned.useCount),
    });
  }
  return Array.from(grouped.values()).slice(0, Math.max(1, limit));
}

export function buildOfflineBlackMarketItemPrompt(): string {
  const items = getOwnedBlackMarketItemsForOffline();
  if (items.length === 0) return "";
  const lines = [
    "<owned_black_market_items>",
    "以下是你和用户已经买下的黑市道具。它们只存在于线下场景：线上聊天里你不会拿到、也不会使用这些道具。",
    "是否拿出来、什么时候用、一次用几件，都由你根据当前情绪、关系、气氛和剧情自行判断，不需要等用户点名。",
    "可用道具：",
    ...items.map((item) => `- ${item.name}（${item.categoryLabel}，共 ${item.stock} 件，合计还能用 ${item.remainingUses} 次）：${item.effect}`),
    "",
    "使用规则：",
    "- 愤怒、失控、占有欲强、想惩罚、想安抚或气氛已经到位时，可以自然使用；普通聊天不要为了用而用。",
    "- 可以同时使用多件道具。每一件都要单独写一个标记，例如 [使用黑市道具:道具名]。",
    "- 只有剧情里真的使用了才写标记；只是在讨论、展示或想起道具时不要写标记。",
    "- 标签只写在正文里，不要写进摘要，也不要在正文里解释这个标签。",
    "- 只能使用上面列出的已购道具，不能凭空变出库存没有的东西。",
    "- 重复使用的道具会磨损，剩余次数归零就坏了，不能继续使用；使用后系统会按真实库存扣次数。",
    "- 用户明确说不要、停下、拒绝或不舒服时，立刻停止并放下道具。",
    "- 剧场和需要道具的线下场景只能发生在线下模式；线上不得进入剧场，也不得继续线下剧情。",
    "</owned_black_market_items>",
  ];
  return lines.join("\n");
}

export function stripOfflineBlackMarketItemTags(text: string): string {
  return text
    .replace(ITEM_TAG_PATTERN, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function consumeOfflineBlackMarketItemTags(text: string): {
  text: string;
  usedItems: OfflineBlackMarketItemUse[];
} {
  const matches = Array.from(text.matchAll(ITEM_TAG_PATTERN));
  const names = Array.from(new Set(matches.map((match) => itemKey(match[1] || "")).filter(Boolean))).slice(0, MAX_ITEM_TAGS_PER_TURN);
  const inventory = getOwnedBlackMarketItemsForOffline(500);
  const usedItems: OfflineBlackMarketItemUse[] = [];
  for (const name of names) {
    const item = inventory.find((candidate) => itemKey(candidate.name) === name);
    if (!item) continue;
    const result = consumeShelfItem(item.productId);
    if (!result.ok) continue;
    usedItems.push({
      productId: result.productId,
      name: result.name,
      remainingUses: result.remainingUses,
      broken: result.broken,
    });
  }
  return { text: stripOfflineBlackMarketItemTags(text), usedItems };
}
