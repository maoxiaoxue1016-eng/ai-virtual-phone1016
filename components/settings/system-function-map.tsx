"use client";

// 系统功能地图（开发检查页）：设置 -> 关于/系统状态
// 列出桌面每个图标 -> 页面组件 -> 功能模块 的对应关系与连接状态。
import { useMemo } from "react";
import { ICONS, type IconId } from "@/lib/desktop-config";

type MapStatus = "connected" | "warn" | "missing";

type Entry = {
  id: IconId;
  module: string; // 功能模块名称
  target: string; // 打开后的真实页面/组件
  status: MapStatus;
  note?: string;
};

// 与 components/desktop-shell.tsx 的 activeApp 渲染分支保持同步
const ENTRIES: Entry[] = [
  { id: "chat", module: "聊天", target: "PhoneChatApp（消息列表 tab）", status: "connected" },
  { id: "group_chat", module: "群聊", target: "PhoneChatApp（群聊列表 tab，含创建群聊/群管理）", status: "connected", note: "本次修复：直达群聊列表" },
  { id: "diary", module: "手记", target: "DiaryApp", status: "connected" },
  { id: "music", module: "音乐", target: "MusicApp", status: "connected" },
  { id: "reading", module: "阅读", target: "ReadingApp", status: "connected" },
  { id: "calendar", module: "日历", target: "PhoneCalendarApp", status: "connected", note: "占位标记已清除" },
  { id: "checkphone", module: "查手机", target: "CheckPhoneApp", status: "connected" },
  { id: "shopping", module: "购物", target: "ShoppingApp", status: "connected" },
  { id: "moments", module: "朋友圈", target: "PhoneChatApp（动态 tab）", status: "connected" },
  { id: "xiaohongshu", module: "小红书", target: "XiaohongshuApp（常驻挂载）", status: "connected" },
  { id: "game", module: "游戏", target: "GameHubApp", status: "connected" },
  { id: "story", module: "剧情", target: "StoryApp", status: "connected" },
  { id: "vnmode", module: "漫卷", target: "VnApp（选角 -> 章节 -> 播放）", status: "connected" },
  { id: "vnplay", module: "漫卷播放", target: "VnApp（直接进入播放器）", status: "connected", note: "本次修复：直达播放页" },
  { id: "vnchapters", module: "章节", target: "VnApp（直接进入章节管理）", status: "connected", note: "本次修复：直达章节页" },
  { id: "mapmode", module: "冒险", target: "MapApp", status: "connected" },
  { id: "cocreate", module: "共创", target: "CoCreateApp", status: "connected" },
  { id: "dwelling", module: "栖所", target: "DwellingApp（常驻挂载）", status: "connected" },
  { id: "worldbuilder", module: "世界构建", target: "/world-builder 路由页面", status: "connected" },
  { id: "appmarket", module: "应用市场", target: "AppMarketApp", status: "connected" },
  { id: "settings", module: "设置", target: "PhoneSettingsApp", status: "connected" },
  { id: "theme", module: "主题", target: "PhoneThemeApp", status: "connected", note: "占位标记已清除" },
  { id: "resources", module: "资源库", target: "PhoneResourcesApp", status: "connected" },
  { id: "characters", module: "角色", target: "PhoneCharacterApp（另有 /characters 路由）", status: "connected" },
  { id: "interview_magazine", module: "在场", target: "InterviewMagazineApp", status: "connected" },
];

const STATUS_ICON: Record<MapStatus, string> = {
  connected: "✅",
  warn: "⚠️",
  missing: "❌",
};

const STATUS_LABEL: Record<MapStatus, string> = {
  connected: "已连接",
  warn: "有入口但未连接",
  missing: "缺失",
};

export function SystemFunctionMap() {
  const rows = useMemo(() => ENTRIES, []);
  const stats = useMemo(() => {
    const connected = rows.filter((r) => r.status === "connected").length;
    const warn = rows.filter((r) => r.status === "warn").length;
    const missing = rows.filter((r) => r.status === "missing").length;
    return { connected, warn, missing };
  }, [rows]);

  return (
    <div className="flex flex-col gap-4 h-full overflow-y-auto p-1">
      <div className="g-card">
        <div className="menu-label font-semibold mb-1">系统功能地图（开发检查）</div>
        <div className="menu-desc ts-13 leading-relaxed !mt-0">
          桌面图标 → 页面组件 → 功能模块 对应关系。共 {rows.length} 个入口：
          已连接 {stats.connected}，⚠️ {stats.warn}，❌ {stats.missing}。
        </div>
      </div>

      <div className="flex flex-col gap-2">
        {rows.map((row) => {
          const meta = ICONS[row.id];
          return (
            <div key={row.id} className="g-card flex-row items-center gap-3">
              <span className="shrink-0" style={{ width: 20, textAlign: "center" }}>
                {STATUS_ICON[row.status]}
              </span>
              <div className="flex flex-col min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="menu-label font-semibold">{row.module}</span>
                  {meta && <span className="menu-desc !mt-0">（桌面图标：{meta.label}）</span>}
                </div>
                <div className="menu-desc ts-13 !mt-0">入口：{row.target}</div>
                {row.note && <div className="menu-desc ts-12 !mt-0" style={{ color: "var(--c-icon-amber)" }}>备注：{row.note}</div>}
              </div>
              <span className="menu-desc !mt-0 shrink-0">{STATUS_LABEL[row.status]}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}