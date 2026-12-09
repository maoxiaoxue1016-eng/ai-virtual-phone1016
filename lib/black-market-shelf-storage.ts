import { adjustBlackMarketCredits, loadBlackMarketState } from "./black-market-storage";
import { findShelfProduct } from "./black-market-shelf-catalog";
import { kvGet, kvSet, registerKvMigration } from "./kv-db";

// 黑市货架：旧版用品商店的库存。和「夜间档案」分开存，互不影响。
const SHELF_KEY = "ai_phone_black_market_shelf_v1";
const DEFAULT_MAX_USES = 4;
export const BLACK_MARKET_SHELF_UPDATED_EVENT = "ai-phone:black-market-shelf-updated";

registerKvMigration(SHELF_KEY);

export type ShelfInventoryItem = {
  productId: string;
  name: string;
  purchasedAt: string;
  useCount: number;
  maxUses: number;
};

export type ShelfConsumeResult =
  | { ok: true; productId: string; name: string; remainingUses: number; broken: boolean }
  | { ok: false; error: string };

export function getShelfItemMaxUses(productId: string): number {
  const product = findShelfProduct(productId);
  if (!product) return DEFAULT_MAX_USES;
  if (product.category === "aphrodisiac") return 1;
  if (product.category === "lingerie") return 6;
  if (product.category === "toy") return 8;
  if (product.category === "accessory") return 10;
  const tags = product.tags || [];
  if (tags.some((tag) => ["香薰", "蜡烛", "沐浴", "泡沫", "按摩油", "润肤", "奶浴", "凝露", "精油"].some((key) => tag.includes(key)))) {
    return 2;
  }
  return DEFAULT_MAX_USES;
}

function normalizeInventoryItem(value: unknown): ShelfInventoryItem | null {
  if (!value || typeof value !== "object") return null;
  const item = value as Partial<ShelfInventoryItem>;
  if (typeof item.productId !== "string") return null;
  const maxUses = Math.max(1, Math.round(Number(item.maxUses) || getShelfItemMaxUses(item.productId)));
  const useCount = Math.min(maxUses, Math.max(0, Math.round(Number(item.useCount) || 0)));
  return {
    productId: item.productId,
    name: String(item.name || ""),
    purchasedAt: String(item.purchasedAt || new Date().toISOString()),
    useCount,
    maxUses,
  };
}

export function loadShelfInventory(): ShelfInventoryItem[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = kvGet(SHELF_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(normalizeInventoryItem)
      .filter((item): item is ShelfInventoryItem => Boolean(item))
      .filter((item) => item.useCount < item.maxUses)
      .slice(0, 500);
  } catch {
    return [];
  }
}

export function saveShelfInventory(items: ShelfInventoryItem[]): ShelfInventoryItem[] {
  const next = items
    .map(normalizeInventoryItem)
    .filter((item): item is ShelfInventoryItem => Boolean(item))
    .filter((item) => item.useCount < item.maxUses)
    .slice(0, 500);
  kvSet(SHELF_KEY, JSON.stringify(next));
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(BLACK_MARKET_SHELF_UPDATED_EVENT, { detail: next }));
  }
  return next;
}

export function purchaseShelfProduct(product: { id: string; name: string; price: number }):
  | { ok: true; balance: number }
  | { ok: false; error: string } {
  const state = loadBlackMarketState();
  const price = Math.max(0, Math.round(product.price));
  if (state.wallet.balance < price) {
    return { ok: false, error: `暗影信用点不够，还差 ${price - state.wallet.balance}。` };
  }
  adjustBlackMarketCredits(-price, `购入「${product.name}」`);
  const items = loadShelfInventory();
  items.unshift({
    productId: product.id,
    name: product.name,
    purchasedAt: new Date().toISOString(),
    useCount: 0,
    maxUses: getShelfItemMaxUses(product.id),
  });
  saveShelfInventory(items);
  return { ok: true, balance: loadBlackMarketState().wallet.balance };
}

export function consumeShelfItem(productId: string): ShelfConsumeResult {
  const items = loadShelfInventory();
  const index = items.findIndex((item) => item.productId === productId);
  if (index < 0) return { ok: false, error: "这件道具已经用坏或不在库存里。" };
  const item = items[index];
  const nextUseCount = item.useCount + 1;
  const remainingUses = Math.max(0, item.maxUses - nextUseCount);
  const next = items.slice();
  if (remainingUses <= 0) next.splice(index, 1);
  else next[index] = { ...item, useCount: nextUseCount };
  saveShelfInventory(next);
  return {
    ok: true,
    productId: item.productId,
    name: item.name,
    remainingUses,
    broken: remainingUses <= 0,
  };
}

export function markShelfItemUsed(productId: string): void {
  consumeShelfItem(productId);
}
