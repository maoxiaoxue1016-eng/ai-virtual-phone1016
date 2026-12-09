// lib/capability-permission/types.ts — 角色能力授权中心类型定义
// 角色想使用任何外部能力（购物/MCP/外部App/网络/支付/社交/设备权限）时，
// 必须经过用户授权：allow（允许）/ deny（拒绝）/ ask（询问，默认，未授权前拦截）。
// 角色之间完全隔离；无 characterId 时保持用户模式（不拦截）。

export type CapabilityKey =
    | "camera"          // 摄像头
    | "microphone"      // 麦克风
    | "photo_access"    // 照片
    | "file_access"     // 文件
    | "location"        // 定位
    | "shopping"        // 购物（仅虚拟购物车/收藏/计划）
    | "external_app"    // 外部App（自定义App/真实App连接）
    | "mcp"             // MCP 工具
    | "web"             // 网络访问/网页浏览
    | "payment"         // 支付
    | "social";         // 社交行为

export type CapabilityStatus = "allow" | "deny" | "ask";

export type CharacterCapabilityPermission = {
    characterId: string;
    capability: CapabilityKey;
    status: CapabilityStatus;
    updatedAt: string;
};

export type CapabilityCheckResult = {
    /** 是否允许使用该能力 */
    allowed: boolean;
    status: CapabilityStatus;
    characterId?: string;
    capability: CapabilityKey;
    /** 未授权时的提示（例如：等待用户授权） */
    reason?: string;
};

export type CapabilityLogAction = "request" | "grant" | "deny" | "ask" | "check" | "reset";
export type CapabilityLogResult = "allow" | "deny" | "ask" | "pending" | "granted" | "denied" | "reset";

export type CapabilityLogEntry = {
    id: string;
    characterId: string;
    capability: CapabilityKey;
    action: CapabilityLogAction;
    result: CapabilityLogResult;
    timestamp: string;
    detail?: string;
};

export const CAPABILITY_KEYS: CapabilityKey[] = [
    "camera", "microphone", "photo_access", "file_access", "location",
    "shopping", "external_app", "mcp", "web", "payment", "social",
];

export const CAPABILITY_LABELS: Record<CapabilityKey, string> = {
    camera: "摄像头",
    microphone: "麦克风",
    photo_access: "照片",
    file_access: "文件",
    location: "定位",
    shopping: "购物",
    external_app: "外部App",
    mcp: "MCP工具",
    web: "网络访问",
    payment: "支付",
    social: "社交",
};

export const CAPABILITY_DESCRIPTIONS: Record<CapabilityKey, string> = {
    camera: "角色是否可以使用摄像头（未来视觉能力）",
    microphone: "角色是否可以使用麦克风进行语音输入与通话",
    photo_access: "角色是否可以访问照片/相册",
    file_access: "角色是否可以访问本地文件",
    location: "角色是否可以获取定位信息",
    shopping: "角色是否可以执行购物行为（仅虚拟购物车/收藏/计划，不会真实下单）",
    external_app: "角色是否可以连接/调用外部 App",
    mcp: "角色是否可以调用 MCP 工具服务器",
    web: "角色是否可以进行网络访问/网页浏览",
    payment: "角色是否可以使用钱包进行支付",
    social: "角色是否可以发起社交行为",
};

/** 默认状态：外部能力默认「询问」；MCP 默认「允许」（个人使用场景，开箱即用，仍可单独设为拒绝） */
export const DEFAULT_CAPABILITY_STATUS: Record<CapabilityKey, CapabilityStatus> = {
    camera: "ask",
    microphone: "ask",
    photo_access: "ask",
    file_access: "ask",
    location: "ask",
    shopping: "ask",
    external_app: "ask",
    mcp: "allow",
    web: "ask",
    payment: "ask",
    social: "ask",
};

export const CAPABILITY_STATUS_LABELS: Record<CapabilityStatus, string> = {
    allow: "允许",
    deny: "拒绝",
    ask: "询问",
};

/** 未授权统一提示 */
export const CAPABILITY_PENDING_REASON = "等待用户授权";