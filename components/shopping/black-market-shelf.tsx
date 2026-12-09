"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  BLACK_MARKET_SHELF_PRODUCTS,
  SHELF_CATEGORIES,
  SHELF_CATEGORY_EMOJI,
  SHELF_CATEGORY_LABELS,
  type ShelfCategory,
  type ShelfProduct,
} from "@/lib/black-market-shelf-catalog";
import {
  BLACK_MARKET_SHELF_UPDATED_EVENT,
  consumeShelfItem,
  loadShelfInventory,
  purchaseShelfProduct,
  type ShelfInventoryItem,
} from "@/lib/black-market-shelf-storage";
import {
  BLACK_MARKET_DAILY_CHECKIN_CREDITS,
  BLACK_MARKET_INITIAL_CREDITS,
  BLACK_MARKET_UPDATED_EVENT,
  formatShadowCredits,
  loadBlackMarketState,
} from "@/lib/black-market-storage";
import { loadCharacters } from "@/lib/character-storage";
import { giftToDwelling } from "@/lib/dwelling-gift";

type Filter = "all" | ShelfCategory | "owned";

export function BlackMarketShelf() {
  const [filter, setFilter] = useState<Filter>("all");
  const [balance, setBalance] = useState(0);
  const [inventory, setInventory] = useState<ShelfInventoryItem[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [detail, setDetail] = useState<ShelfProduct | null>(null);
  const [giftTarget, setGiftTarget] = useState<ShelfProduct | null>(null);

  const refresh = useCallback(() => {
    setBalance(loadBlackMarketState().wallet.balance);
    setInventory(loadShelfInventory());
  }, []);

  useEffect(() => {
    refresh();
    window.addEventListener(BLACK_MARKET_UPDATED_EVENT, refresh);
    window.addEventListener(BLACK_MARKET_SHELF_UPDATED_EVENT, refresh);
    return () => {
      window.removeEventListener(BLACK_MARKET_UPDATED_EVENT, refresh);
      window.removeEventListener(BLACK_MARKET_SHELF_UPDATED_EVENT, refresh);
    };
  }, [refresh]);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = window.setTimeout(() => setNotice(null), 2600);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const ownedStats = useMemo(() => {
    const map = new Map<string, { count: number; remainingUses: number }>();
    for (const item of inventory) {
      const current = map.get(item.productId) || { count: 0, remainingUses: 0 };
      map.set(item.productId, {
        count: current.count + 1,
        remainingUses: current.remainingUses + Math.max(0, item.maxUses - item.useCount),
      });
    }
    return map;
  }, [inventory]);

  const filters = useMemo(() => {
    const base: Array<{ id: Filter; label: string }> = [{ id: "all", label: "全部" }];
    for (const category of SHELF_CATEGORIES) {
      if (BLACK_MARKET_SHELF_PRODUCTS.some((item) => item.category === category)) {
        base.push({ id: category, label: SHELF_CATEGORY_LABELS[category] || category });
      }
    }
    base.push({ id: "owned", label: "已购" });
    return base;
  }, []);

  const products = useMemo(() => {
    if (filter === "all") return BLACK_MARKET_SHELF_PRODUCTS;
    if (filter === "owned") return BLACK_MARKET_SHELF_PRODUCTS.filter((item) => ownedStats.has(item.id));
    return BLACK_MARKET_SHELF_PRODUCTS.filter((item) => item.category === filter);
  }, [filter, ownedStats]);

  function buy(product: ShelfProduct) {
    const result = purchaseShelfProduct(product);
    if (result.ok) {
      setNotice("已购入「" + product.name + "」，余额 " + result.balance);
    } else {
      setNotice(result.error);
    }
  }

  function useProduct(product: ShelfProduct) {
    const result = consumeShelfItem(product.id);
    if (!result.ok) {
      setNotice(result.error);
      return;
    }
    const text = "用一下黑市买的「" + product.name + "」：" + (product.effect || product.description || "");
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(text).catch(() => undefined);
    }
    setNotice(result.broken
      ? "已复制。「" + product.name + "」用完这次就坏了，下次要重新买。"
      : "已复制。「" + product.name + "」还能用 " + result.remainingUses + " 次。");
  }

  return (
    <section style={{ display: "grid", gap: 12 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, padding: "10px 12px", border: "1px solid rgba(0,255,102,0.24)", background: "rgba(6,10,9,0.72)" }}>
        <div style={{ display: "grid", gap: 2 }}>
          <span style={{ fontSize: 11, letterSpacing: "0.14em", color: "rgba(215,228,223,0.55)" }}>SHADOW CREDITS</span>
          <strong style={{ fontSize: 18, color: "#9ef0c4" }}>{formatShadowCredits(balance)}</strong>
        </div>
        <span style={{ fontSize: 11, color: "rgba(215,228,223,0.45)", textAlign: "right", lineHeight: 1.5 }}>
          旧版货架 · {BLACK_MARKET_SHELF_PRODUCTS.length} 件在售
          <br />
          初始 {BLACK_MARKET_INITIAL_CREDITS} · 每日签到 +{BLACK_MARKET_DAILY_CHECKIN_CREDITS}
          <br />
          已购 {inventory.length} 件
        </span>
      </div>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {filters.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setFilter(item.id)}
            style={{
              padding: "6px 12px",
              fontSize: 12,
              cursor: "pointer",
              color: filter === item.id ? "#06110c" : "rgba(215,228,223,0.72)",
              background: filter === item.id ? "#65f0a4" : "rgba(255,255,255,0.04)",
              border: "1px solid " + (filter === item.id ? "#65f0a4" : "rgba(255,255,255,0.14)"),
            }}
          >
            {item.label}
          </button>
        ))}
      </div>

      {products.length === 0 ? (
        <div style={{ padding: 24, textAlign: "center", fontSize: 13, color: "rgba(215,228,223,0.5)", border: "1px dashed rgba(255,255,255,0.12)" }}>
          {filter === "owned" ? "还没买过东西。" : "这一栏暂时没有货。"}
        </div>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 10 }}>
          {products.map((product) => {
            const stats = ownedStats.get(product.id);
            const owned = stats?.count || 0;
            return (
              <article
                key={product.id}
                style={{
                  display: "grid",
                  gap: 8,
                  padding: 10,
                  border: "1px solid rgba(0,255,102,0.2)",
                  background: "rgba(7,12,10,0.7)",
                  minWidth: 0,
                }}
              >
                <button
                  type="button"
                  onClick={() => setDetail(product)}
                  style={{ padding: 0, border: "none", background: "transparent", cursor: "pointer", display: "block", width: "100%", aspectRatio: "1 / 1", overflow: "hidden", position: "relative" }}
                  aria-label={product.name}
                >
                  {product.image ? (
                    <img src={product.image} alt="" loading="lazy" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
                  ) : (
                    <span style={{ display: "grid", placeItems: "center", width: "100%", height: "100%", fontSize: 34 }}>
                      {product.emoji || SHELF_CATEGORY_EMOJI[product.category] || "🖤"}
                    </span>
                  )}
                  {owned > 0 ? (
                    <span style={{ position: "absolute", top: 6, right: 6, padding: "2px 6px", fontSize: 10, color: "#06110c", background: "#65f0a4" }}>
                      ×{owned}
                    </span>
                  ) : null}
                </button>

                <div style={{ minWidth: 0, display: "grid", gap: 2 }}>
                  <strong style={{ fontSize: 12.5, color: "#d7e4df", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {product.name}
                  </strong>
                  <span style={{ fontSize: 10, letterSpacing: "0.08em", color: "rgba(215,228,223,0.42)" }}>
                    {SHELF_CATEGORY_EMOJI[product.category] || "◈"} {SHELF_CATEGORY_LABELS[product.category] || "黑市藏品"}
                  </span>
                  {stats ? (
                    <span style={{ fontSize: 10, color: "rgba(158,240,196,0.72)" }}>
                      ×{stats.count} · 剩 {stats.remainingUses} 次
                    </span>
                  ) : null}
                </div>

                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                  <span style={{ fontSize: 12, color: "#9ef0c4" }}>{formatShadowCredits(product.price)}</span>
                  <div style={{ display: "flex", gap: 5 }}>
                    {owned > 0 ? (
                      <button
                        type="button"
                        onClick={() => setGiftTarget(product)}
                        style={{ padding: "5px 8px", fontSize: 11, cursor: "pointer", color: "#f0d59e", background: "rgba(240,213,158,0.12)", border: "1px solid rgba(240,213,158,0.35)" }}
                      >
                        送他
                      </button>
                    ) : null}
                    {owned > 0 ? (
                      <button
                        type="button"
                        onClick={() => useProduct(product)}
                        style={{ padding: "5px 8px", fontSize: 11, cursor: "pointer", color: "#9ef0c4", background: "rgba(101,240,164,0.12)", border: "1px solid rgba(101,240,164,0.35)" }}
                      >
                        使用
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => buy(product)}
                      style={{ padding: "5px 8px", fontSize: 11, cursor: "pointer", color: "#06110c", background: "#65f0a4", border: "1px solid #65f0a4" }}
                    >
                      购入
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {detail ? (
        <div
          style={{ position: "fixed", inset: 0, zIndex: 120, background: "rgba(0,0,0,0.72)", display: "grid", placeItems: "center", padding: 18 }}
          onClick={() => setDetail(null)}
        >
          <div
            onClick={(event) => event.stopPropagation()}
            style={{ width: "min(100%, 340px)", maxHeight: "80vh", overflowY: "auto", background: "#08100d", border: "1px solid rgba(101,240,164,0.35)", padding: 16, display: "grid", gap: 10, color: "#d7e4df" }}
          >
            {detail.image ? (
              <img src={detail.image} alt="" style={{ width: "100%", aspectRatio: "1 / 1", objectFit: "cover", display: "block" }} />
            ) : null}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
              <strong style={{ fontSize: 16 }}>{detail.name}</strong>
              <span style={{ fontSize: 13, color: "#9ef0c4" }}>{formatShadowCredits(detail.price)}</span>
            </div>
            <p style={{ margin: 0, fontSize: 12.5, lineHeight: 1.8, color: "rgba(215,228,223,0.72)", whiteSpace: "pre-wrap" }}>{detail.description}</p>
            {detail.effect ? (
              <p style={{ margin: 0, fontSize: 12, lineHeight: 1.7, color: "rgba(158,240,196,0.8)", borderLeft: "2px solid rgba(101,240,164,0.3)", paddingLeft: 8 }}>{detail.effect}</p>
            ) : null}
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button type="button" onClick={() => setDetail(null)} style={{ padding: "7px 14px", fontSize: 12, cursor: "pointer", color: "rgba(215,228,223,0.75)", background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.16)" }}>
                关闭
              </button>
              <button type="button" onClick={() => { buy(detail); setDetail(null); }} style={{ padding: "7px 14px", fontSize: 12, cursor: "pointer", color: "#06110c", background: "#65f0a4", border: "1px solid #65f0a4" }}>
                购入
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {notice ? (
        <div style={{ position: "sticky", bottom: 10, padding: "9px 12px", fontSize: 12, color: "#d7e4df", background: "rgba(10,20,16,0.94)", border: "1px solid rgba(101,240,164,0.3)" }}>
          {notice}
        </div>
      ) : null}

      {giftTarget ? (
        <div style={{ position: "fixed", inset: 0, zIndex: 130, background: "rgba(0,0,0,0.75)", display: "grid", placeItems: "center", padding: 20 }}>
          <div style={{ width: "min(420px, 92vw)", display: "grid", gap: 12, padding: 18, background: "#07100c", border: "1px solid rgba(101,240,164,0.3)" }}>
            <strong style={{ fontSize: 14, color: "#d7e4df" }}>把「{giftTarget.name}」放到谁的栖所？</strong>
            <span style={{ fontSize: 11, color: "rgba(215,228,223,0.5)" }}>会放在 ta 房间的桌面或柜子上，留一条痕迹。</span>
            <div style={{ display: "grid", gap: 8 }}>
              {loadCharacters().map(character => (
                <button
                  key={character.id}
                  type="button"
                  onClick={async () => {
                    const result = await giftToDwelling(character.id, giftTarget.name, {
                      preview: giftTarget.description || giftTarget.effect || '你带回来的',
                      note: '你带来的',
                    });
                    setNotice(result.message);
                    setGiftTarget(null);
                  }}
                  style={{ padding: "10px 12px", fontSize: 13, textAlign: "left", cursor: "pointer", color: "#d7e4df", background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.14)" }}
                >
                  {character.name}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setGiftTarget(null)}
              style={{ padding: "8px 12px", fontSize: 12, cursor: "pointer", color: "rgba(215,228,223,0.7)", background: "transparent", border: "1px solid rgba(255,255,255,0.14)" }}
            >
              取消
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
