// lib/notification-center/types.ts
// 虚拟手机通知与消息中心 —— 类型定义

/** 通知类型 */
export type NotificationType =
  | "message"       // 聊天消息
  | "call"          // 来电
  | "friend_request"// 好友申请
  | "social"        // 社交/朋友圈动态
  | "shopping"      // 购物
  | "life"          // 生活事件（日记/作息/日程）
  | "system";       // 系统通知

/** 通知关联的内置应用 id（对应 desktop-config 的 IconId / 业务 appId） */
export type NotificationAppId =
  | "chat"
  | "moments"
  | "shopping"
  | "checkphone"
  | "calendar"
  | "diary"
  | "music"
  | "reading"
  | "xiaohongshu"
  | "dwelling"
  | "game"
  | "story"
  | "cocreate"
  | "settings"
  | "mall"
  | "fooddelivery";

/** 单条通知 */
export type NotificationEntry = {
  id: string;
  /** 归属角色；undefined/空 = 用户模式 */
  characterId?: string;
  appId: NotificationAppId;
  type: NotificationType;
  title: string;
  content: string;
  /** 头像（角色头像/应用图标地址） */
  avatar?: string | null;
  /** 关联聊天会话（点击通知可跳转） */
  sessionId?: string;
  /** 关联的聊天消息 id（消息撤回时同步更新对应通知） */
  messageId?: string;
  read: boolean;
  createdAt: string; // ISO
};

/** 通知管理设置（按设备/用户维度，角色隔离不适用于开关本身） */
export type NotificationSettings = {
  chatEnabled: boolean;      // 聊天通知
  lifeEnabled: boolean;      // 生活通知（日记/日程/作息）
  shoppingEnabled: boolean;  // 购物通知
  socialEnabled: boolean;    // 社交/朋友圈通知
  systemEnabled: boolean;    // 系统通知
  popupEnabled: boolean;     // 顶部弹窗
  keepUnreadDays: number;    // 未读保留天数（默认 7）
};

export const NOTIFICATION_SETTINGS_KEY = "ai_phone_notification_settings_v1";

export function createDefaultNotificationSettings(): NotificationSettings {
  return {
    chatEnabled: true,
    lifeEnabled: true,
    shoppingEnabled: true,
    socialEnabled: true,
    systemEnabled: true,
    popupEnabled: true,
    keepUnreadDays: 7,
  };
}