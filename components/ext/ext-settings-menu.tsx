"use client";

// 外挂层：本项目自己加的设置项全部收在这里，和作者原版的设置页解耦。
//
// phone-settings-app.tsx 里只需要保留两处挂钩：
//   1) 菜单数组展开  ...EXT_SETTINGS_MENU
//   2) 渲染分支      renderExtSettingsPage(currentPage, ...)
// 作者更新设置页时，这两行之外都不用管。

import type { ReactNode } from "react";
import {
  AudioWaveform,
  Bell,
  CalendarDays,
  Eye,
  Headphones,
  Heart,
  Images,
  KeySquare,
  Map,
  ShieldCheck,
  Smile,
  Sparkles,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { AutonomousPanel } from "@/components/settings/autonomous-panel";
import { CapabilityPermissionPanel } from "@/components/settings/capability-permission-panel";
import { JiwenStatePanel } from "@/components/settings/jiwen-state-panel";
import { MediaAlbumPanel } from "@/components/settings/media-album-panel";
import { NotificationPanel } from "@/components/settings/notification-panel";
import { PermissionPanel } from "@/components/settings/permission-panel";
import { SensoryAudioSettings } from "@/components/settings/sensory-audio-settings";
import { SystemFunctionMap } from "@/components/settings/system-function-map";
import { VisionBridgeSettings } from "@/components/settings/vision-bridge-settings";
import { VoiceEmotionPanel } from "@/components/settings/voice-emotion-panel";
import { VoiceProfilePanel } from "@/components/settings/voice-profile-panel";
import { BINDING_ACCENTS, CONTENT_APP_ACCENTS } from "@/lib/ui-accent-colors";

export type ExtSettingsPageId =
  | "voiceProfile"
  | "voiceEmotion"
  | "visionBridge"
  | "audioSense"
  | "permission"
  | "mediaAlbum"
  | "autonomous"
  | "jiwen"
  | "capabilityPermission"
  | "notification"
  | "systemMap";

export type ExtSettingsMenuItem = {
  id: ExtSettingsPageId;
  icon: LucideIcon;
  label: string;
  desc: string;
  iconColor: string;
  glass: string;
};

/** 一组「角色」相关设置，挂在设置主页的 Extras 分组下。 */
export const EXT_SETTINGS_MENU: readonly ExtSettingsMenuItem[] = [
  { id: "jiwen", icon: Heart, label: "积温状态", desc: "想联系程度、自尊防御与情绪指标", iconColor: BINDING_ACCENTS.memory, glass: "" },
  { id: "autonomous", icon: Sparkles, label: "角色自主行为", desc: "按时间、情绪与记忆自主行动", iconColor: BINDING_ACCENTS.memory, glass: "" },
  { id: "capabilityPermission", icon: KeySquare, label: "角色能力授权", desc: "外部能力的统一授权层", iconColor: BINDING_ACCENTS.api, glass: "" },
  { id: "permission", icon: ShieldCheck, label: "权限与隐私", desc: "角色独立权限中心", iconColor: BINDING_ACCENTS.identity, glass: "" },
  { id: "notification", icon: Bell, label: "通知与消息中心", desc: "桌面红点与未读消息", iconColor: CONTENT_APP_ACCENTS.chat, glass: "" },
  { id: "mediaAlbum", icon: Images, label: "角色相册", desc: "每个角色的图片空间", iconColor: BINDING_ACCENTS.memory, glass: "" },
  { id: "voiceProfile", icon: AudioWaveform, label: "角色声音", desc: "每个角色的独立声音配置", iconColor: BINDING_ACCENTS.voice, glass: "" },
  { id: "voiceEmotion", icon: Smile, label: "角色声音状态", desc: "按角色控制语音情绪", iconColor: BINDING_ACCENTS.voice, glass: "" },
  { id: "visionBridge", icon: Eye, label: "看图模型", desc: "独立看图接口，主模型不接触原图", iconColor: BINDING_ACCENTS.api, glass: "" },
  { id: "audioSense", icon: Headphones, label: "听声模型", desc: "独立听声接口，角色能听到语音", iconColor: BINDING_ACCENTS.api, glass: "" },
  { id: "systemMap", icon: Map, label: "系统功能地图", desc: "桌面入口与功能模块对应状态", iconColor: BINDING_ACCENTS.memory, glass: "" },
];

const EXT_SETTINGS_ID_SET: ReadonlySet<string> = new Set(EXT_SETTINGS_MENU.map(item => item.id));

/** 判断某个设置页 id 是否属于外挂层。 */
export function isExtSettingsId(id: string): boolean {
  return EXT_SETTINGS_ID_SET.has(id);
}
export type ExtSettingsRenderContext = {
  onClose: () => void;
  onNotice: (message: string) => void;
};

/** 渲染外挂设置页；不是外挂页时返回 null，交回作者原版分支。 */
export function renderExtSettingsPage(page: string, ctx: ExtSettingsRenderContext): ReactNode | null {
  switch (page as ExtSettingsPageId) {
    case "jiwen":
      return <JiwenStatePanel onClose={ctx.onClose} />;
    case "autonomous":
      return <AutonomousPanel onClose={ctx.onClose} />;
    case "capabilityPermission":
      return <CapabilityPermissionPanel onClose={ctx.onClose} />;
    case "permission":
      return <PermissionPanel onClose={ctx.onClose} />;
    case "notification":
      return <NotificationPanel onClose={ctx.onClose} />;
    case "mediaAlbum":
      return <MediaAlbumPanel onClose={ctx.onClose} />;
    case "voiceProfile":
      return <VoiceProfilePanel onClose={ctx.onClose} />;
    case "voiceEmotion":
      return <VoiceEmotionPanel onClose={ctx.onClose} />;
    case "visionBridge":
      return <VisionBridgeSettings />;
    case "audioSense":
      return <SensoryAudioSettings />;
    case "systemMap":
      return <SystemFunctionMap />;
    default:
      return null;
  }
}