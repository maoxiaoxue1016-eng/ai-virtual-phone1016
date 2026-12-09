"use client";
import { useEffect, useMemo, useState } from "react";
import { loadCharacters } from "@/lib/character-storage";
import { Toggle } from "@/components/ui/form";
import {
  loadNotifications,
  loadNotificationSettings,
  saveNotificationSettings,
  markNotificationsRead,
  markNotificationRead,
  clearNotifications,
  getTotalUnread,
} from "@/lib/notification-center/notification-storage";
import type { NotificationEntry, NotificationSettings } from "@/lib/notification-center/types";

type Props = {
  onClose: () => void;
  characterId?: string;
};

const TYPE_LABELS: Record<string, string> = {
  message: "聊天",
  call: "来电",
  friend_request: "好友申请",
  social: "社交",
  shopping: "购物",
  life: "生活",
  system: "系统",
};

const APP_LABELS: Record<string, string> = {
  chat: "聊天",
  moments: "朋友圈",
  shopping: "购物",
  checkphone: "查手机",
  calendar: "日历",
  diary: "手记",
  music: "音乐",
  reading: "阅读",
  xiaohongshu: "小红书",
  dwelling: "栖所",
  game: "游戏",
  story: "剧情",
  cocreate: "共创",
  settings: "系统",
};

function formatTime(iso: string): string {
  try {
    const d = new Date(iso);
    const now = new Date();
    const sameDay = d.toDateString() === now.toDateString();
    if (sameDay) return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    return `${d.getMonth() + 1}/${d.getDate()} ${d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
  } catch {
    return "";
  }
}

export function NotificationPanel({ onClose, characterId }: Props) {
  const allCharacters = useMemo(() => loadCharacters(), []);
  const [ownerId, setOwnerId] = useState<string>(characterId ?? "");
  const [settings, setSettings] = useState<NotificationSettings>(() => loadNotificationSettings());
  const [entries, setEntries] = useState<NotificationEntry[]>(() => loadNotifications(characterId || undefined, 80));
  const [pickerOpen, setPickerOpen] = useState(false);

  const ownerLabel = ownerId
    ? (allCharacters.find((c) => c.id === ownerId)?.name || ownerId)
    : "我（用户）";

  const loadOwner = (nextOwner: string) => {
    setOwnerId(nextOwner);
    setEntries(loadNotifications(nextOwner || undefined, 80));
  };

  const updateSetting = (patch: Partial<NotificationSettings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    saveNotificationSettings(next);
  };

  const handleMarkAllRead = () => {
    markNotificationsRead(ownerId || undefined);
    setEntries(loadNotifications(ownerId || undefined, 80));
  };

  const handleClearAll = () => {
    if (!confirm("确认清空当前身份的全部通知？")) return;
    clearNotifications(ownerId || undefined);
    setEntries([]);
  };

  const rowStyle: React.CSSProperties = {
    display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12,
    padding: "12px 14px", borderRadius: 12, border: "1px solid rgba(127,127,127,0.18)",
    background: "rgba(127,127,127,0.06)",
  };

  const unread = entries.filter((e) => !e.read).length;

  // 系统消息通知权限（APK 系统通知 / 网页浏览器通知）
  const [pushState, setPushState] = useState<"loading" | "granted" | "denied" | "prompt" | "unsupported">("loading");
  const [native, setNative] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const [keepAliveRunning, setKeepAliveRunning] = useState(false);
  useEffect(() => {
    let disposed = false;
    void import("@/lib/keep-alive").then(async ({ isKeepAliveRunning: checkKeepAlive }) => {
      if (disposed) return;
      setKeepAliveRunning(await checkKeepAlive());
    });
    return () => { disposed = true; };
  }, []);
  const handleToggleKeepAlive = async () => {
    const { startKeepAlive, stopKeepAlive } = await import("@/lib/keep-alive");
    if (keepAliveRunning) {
      await stopKeepAlive();
    } else {
      await startKeepAlive();
    }
    setKeepAliveRunning(await (await import("@/lib/keep-alive")).isKeepAliveRunning());
  };
  const handleBatteryWhitelist = async () => {
    const { requestIgnoreBatteryOptimizations, openBatteryOptimizationSettings } = await import("@/lib/keep-alive");
    const opened = await requestIgnoreBatteryOptimizations();
    if (!opened) await openBatteryOptimizationSettings();
  };
  const handleAppSettings = async () => {
    const { openAppSettings } = await import("@/lib/keep-alive");
    await openAppSettings();
  };
  useEffect(() => {
    let disposed = false;
    void import("@/lib/push-notifications").then(async ({ isNativeApp, getPushPermissionState }) => {
      if (disposed) return;
      setNative(isNativeApp());
      setPushState(await getPushPermissionState());
    });
    return () => { disposed = true; };
  }, []);
  const handleRequestPush = async () => {
    if (requesting) return;
    if (pushState === "denied") {
      if (native) {
        alert("通知权限已被拒绝。请到手机 设置 → 应用 → AI虚拟手机 → 通知，打开「允许通知」后返回。");
      } else {
        alert("浏览器通知已被拒绝。请在浏览器地址栏左侧的图标 → 网站设置 → 通知 中改为「允许」。");
      }
      return;
    }
    setRequesting(true);
    try {
      const { requestPushPermission } = await import("@/lib/push-notifications");
      const next = await requestPushPermission();
      setPushState(next === "unsupported" ? "unsupported" : next);
      if (next === "granted") {
        const { scheduleNextAutonomousNotifications } = await import("@/lib/push-notifications");
        void scheduleNextAutonomousNotifications();
      }
    } finally {
      setRequesting(false);
    }
  };
  const pushStatusText = pushState === "granted"
    ? "已允许：角色发消息/云端消息会在通知栏弹出"
    : pushState === "denied"
      ? "已拒绝：系统不再弹窗，请到手机 设置 → 应用 → AI虚拟手机 → 通知 里手动打开"
      : pushState === "unsupported"
        ? "当前环境不支持系统通知"
        : "未开启：点右侧按钮请求通知权限";
  const pushButtonLabel = pushState === "granted"
    ? "已开启"
    : pushState === "denied"
      ? "去系统设置"
      : pushState === "loading"
        ? "检测中…"
        : native
          ? "开启通知"
          : "允许浏览器通知";

  return (
    <div className="absolute inset-0 z-[100] flex flex-col" style={{ background: "var(--c-page-bg, #f7f5f0)", color: "var(--c-page-text, #2f2a24)" }}>
      <header style={{ display: "flex", alignItems: "center", gap: 12, padding: "14px 16px", borderBottom: "1px solid rgba(127,127,127,0.18)", paddingTop: "calc(var(--page-header-safe-top, 48px) + 6px)" }}>
        <button type="button" onClick={onClose} className="panel-back-btn" aria-label="返回">‹</button>
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 16, fontWeight: 800 }}>通知与消息中心</div>
          <div style={{ fontSize: 11, opacity: 0.65 }}>模拟真实手机通知体验，按角色独立保存</div>
        </div>
        <button
          type="button"
          onClick={() => setPickerOpen((open) => !open)}
          style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "8px 12px", borderRadius: 999, border: "1px solid rgba(127,127,127,0.35)", background: ownerId ? "rgba(80,110,180,0.16)" : "transparent", fontSize: 13, fontWeight: 700, cursor: "pointer", color: "inherit" }}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="8" r="4" /><path d="M4 21c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5" /></svg>
          <span>{ownerLabel}</span>
        </button>
      </header>

      {pickerOpen && (
        <div style={{ position: "absolute", top: "calc(var(--page-header-safe-top, 48px) + 56px)", right: 16, zIndex: 90, background: "#fff", borderRadius: 14, border: "1px solid rgba(127,127,127,0.25)", boxShadow: "0 14px 34px rgba(0,0,0,0.22)", padding: 8, display: "flex", flexDirection: "column", gap: 4, minWidth: 176 }}>
          <div style={{ padding: "6px 10px 4px", fontSize: 11, color: "#888", fontWeight: 700 }}>通知身份</div>
          <button type="button" onClick={() => { loadOwner(""); setPickerOpen(false); }} style={{ width: "100%", textAlign: "left", padding: "8px 10px", borderRadius: 10, border: "none", background: !ownerId ? "rgba(80,110,180,0.14)" : "transparent", fontSize: 13, fontWeight: 700, cursor: "pointer", color: "inherit" }}>
            我（用户）{!ownerId ? " ✓" : ""}
          </button>
          {allCharacters.map((char) => (
            <button key={char.id} type="button" onClick={() => { loadOwner(char.id); setPickerOpen(false); }} style={{ width: "100%", textAlign: "left", padding: "8px 10px", borderRadius: 10, border: "none", background: ownerId === char.id ? "rgba(80,110,180,0.14)" : "transparent", fontSize: 13, fontWeight: 700, cursor: "pointer", color: "inherit" }}>
              {char.name}{ownerId === char.id ? " ✓" : ""}
            </button>
          ))}
        </div>
      )}

      <div style={{ flex: 1, overflowY: "auto", padding: "14px 16px 24px", display: "flex", flexDirection: "column", gap: 12 }}>
        {/* 隐私提示 */}
        <div style={{ fontSize: 12, lineHeight: 1.6, padding: "10px 12px", borderRadius: 10, background: "rgba(80,110,180,0.10)", border: "1px solid rgba(80,110,180,0.25)", opacity: 0.9 }}>
          🔒 通知按角色独立保存：{ownerLabel} 的通知不会出现在其他角色。未读消息会在桌面图标上显示红点。
        </div>

        {/* 系统消息通知权限 */}
        <div style={{ fontSize: 13, fontWeight: 800, marginTop: 2 }}>系统消息通知（App 弹消息）</div>
        <div style={rowStyle}>
          <div>
            <div style={{ fontSize: 14, fontWeight: 700 }}>{native ? "系统通知权限" : "浏览器通知权限"}</div>
            <div style={{ fontSize: 11, opacity: 0.6, lineHeight: 1.5 }}>{pushStatusText}</div>
          </div>
          <button
            type="button"
            onClick={handleRequestPush}
            disabled={pushState === "granted" || pushState === "loading" || requesting}
            style={{ flexShrink: 0, padding: "8px 14px", borderRadius: 999, border: "none", cursor: pushState === "granted" || pushState === "loading" ? "default" : "pointer", fontWeight: 800, fontSize: 13, color: "#fff", background: pushState === "granted" ? "rgba(47,158,68,0.85)" : "linear-gradient(135deg, #4dabf7, #7b6cf0)", opacity: pushState === "granted" || pushState === "loading" ? 0.75 : 1 }}
          >
            {pushButtonLabel}
          </button>
        </div>

        {/* 后台保活（仅 APK） */}
        {native && (
          <>
            <div style={{ fontSize: 13, fontWeight: 800, marginTop: 2 }}>后台保活（仅 APK）</div>
            <div style={rowStyle}>
              <div>
                <div style={{ fontSize: 14, fontWeight: 700 }}>后台运行保活</div>
                <div style={{ fontSize: 11, opacity: 0.6, lineHeight: 1.5 }}>
                  {keepAliveRunning
                    ? "运行中：锁屏/退后台/划掉最近任务后，角色世界继续自主行动，定时提醒与消息正常触发"
                    : "未开启：关闭 App 后自主行为与提醒会停止。建议开启保活。"}
                </div>
              </div>
              <button
                type="button"
                onClick={handleToggleKeepAlive}
                style={{ flexShrink: 0, padding: "8px 14px", borderRadius: 999, border: "none", cursor: "pointer", fontWeight: 800, fontSize: 13, color: "#fff", background: keepAliveRunning ? "rgba(47,158,68,0.85)" : "linear-gradient(135deg, #4dabf7, #7b6cf0)" }}
              >
                {keepAliveRunning ? "停止保活" : "开启保活"}
              </button>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <button
                type="button"
                onClick={handleBatteryWhitelist}
                style={{ flex: 1, padding: "9px 10px", borderRadius: 10, border: "1px solid rgba(80,110,180,0.35)", background: "rgba(80,110,180,0.08)", fontSize: 12, fontWeight: 700, cursor: "pointer", color: "inherit" }}
              >
                ⚡ 电池白名单
              </button>
              <button
                type="button"
                onClick={handleAppSettings}
                style={{ flex: 1, padding: "9px 10px", borderRadius: 10, border: "1px solid rgba(127,127,127,0.3)", background: "rgba(127,127,127,0.06)", fontSize: 12, fontWeight: 700, cursor: "pointer", color: "inherit" }}
              >
                ⚙️ 自启动/权限
              </button>
            </div>
            <div style={{ fontSize: 11, opacity: 0.65, lineHeight: 1.6, padding: "10px 12px", borderRadius: 10, background: "rgba(127,127,127,0.06)" }}>
              首次开启后，请到手机「设置 → 应用 → AI虚拟手机」：① 电池/耗电设为「无限制」；② 打开「自启动」；③ 别在系统设置里点「强行停止」。点上方按钮可直达对应设置页。
            </div>
          </>
        )}

        {/* 通知管理 */}
        <div style={{ fontSize: 13, fontWeight: 800, marginTop: 2 }}>通知管理</div>
        {([
          ["chatEnabled", "聊天通知", "角色发来消息时桌面显示红点与弹窗"],
          ["lifeEnabled", "生活通知", "日记、作息、日程等生活事件"],
          ["shoppingEnabled", "购物通知", "订单完成、发货等购物事件"],
          ["socialEnabled", "社交通知", "朋友圈动态、好友申请"],
          ["systemEnabled", "系统通知", "系统与应用提醒"],
          ["popupEnabled", "顶部弹窗", "新通知弹出手机顶部横幅"],
        ] as const).map(([key, label, desc]) => (
          <div key={key} style={rowStyle}>
            <div>
              <div style={{ fontSize: 14, fontWeight: 700 }}>{label}</div>
              <div style={{ fontSize: 11, opacity: 0.6 }}>{desc}</div>
            </div>
            <Toggle checked={settings[key]} onChange={(next) => updateSetting({ [key]: next })} />
          </div>
        ))}

        {/* 通知中心 */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: 4 }}>
          <div style={{ fontSize: 13, fontWeight: 800 }}>
            通知中心（{ownerLabel}）
            {unread > 0 ? <span style={{ marginLeft: 8, fontSize: 11, padding: "2px 8px", borderRadius: 999, background: "rgba(220,80,70,0.15)", color: "#c8503c", fontWeight: 800 }}>{unread} 条未读</span> : null}
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" onClick={handleMarkAllRead} disabled={unread === 0} style={{ padding: "6px 10px", borderRadius: 10, border: "1px solid rgba(127,127,127,0.3)", background: "transparent", fontSize: 12, cursor: unread === 0 ? "default" : "pointer", opacity: unread === 0 ? 0.45 : 1, color: "inherit" }}>
              全部已读
            </button>
            <button type="button" onClick={handleClearAll} style={{ padding: "6px 10px", borderRadius: 10, border: "1px solid rgba(200,90,70,0.4)", background: "transparent", fontSize: 12, cursor: "pointer", color: "#c85a46" }}>
              清空
            </button>
          </div>
        </div>

        {entries.length === 0 ? (
          <div style={{ fontSize: 12, opacity: 0.55, textAlign: "center", padding: "26px 0" }}>
            {ownerLabel} 暂无通知
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {entries.slice(0, 50).map((entry) => (
              <div
                key={entry.id}
                onClick={() => { if (!entry.read) { markNotificationRead(entry.id, ownerId || undefined); setEntries(loadNotifications(ownerId || undefined, 80)); } }}
                style={{ display: "flex", gap: 10, padding: "10px 12px", borderRadius: 12, border: "1px solid rgba(127,127,127,0.16)", background: entry.read ? "rgba(127,127,127,0.04)" : "rgba(80,110,180,0.10)", cursor: entry.read ? "default" : "pointer", alignItems: "flex-start" }}
              >
                <div style={{ width: 30, height: 30, borderRadius: 8, background: "rgba(80,110,180,0.15)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 14, flexShrink: 0 }}>
                  {entry.avatar ? <img src={entry.avatar} alt="" style={{ width: 30, height: 30, borderRadius: 8, objectFit: "cover" }} /> : APP_LABELS[entry.appId]?.[0] ?? "通"}
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                    <span style={{ fontSize: 13, fontWeight: 800, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{entry.title}</span>
                    <span style={{ fontSize: 10, opacity: 0.5, whiteSpace: "nowrap", flexShrink: 0 }}>{formatTime(entry.createdAt)}</span>
                  </div>
                  <div style={{ fontSize: 12, opacity: 0.75, marginTop: 2, lineHeight: 1.45, overflow: "hidden", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical" }}>
                    {entry.content}
                  </div>
                  <div style={{ marginTop: 4, display: "flex", gap: 6 }}>
                    <span style={{ fontSize: 10, padding: "1px 7px", borderRadius: 999, background: "rgba(127,127,127,0.12)", opacity: 0.8 }}>{TYPE_LABELS[entry.type] ?? entry.type}</span>
                    <span style={{ fontSize: 10, padding: "1px 7px", borderRadius: 999, background: "rgba(127,127,127,0.12)", opacity: 0.8 }}>{APP_LABELS[entry.appId] ?? entry.appId}</span>
                    {entry.read ? <span style={{ fontSize: 10, opacity: 0.45, alignSelf: "center" }}>已读</span> : null}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export default NotificationPanel;
