// lib/op-bridge-types.ts
// 接入 OP（Operit/星潮）后端：小手机当前端，OP 当后端生成聊天。

export type OpChatBinding = {
    chatId: string;
    opCardName: string;
};

export type OpBridgeSettings = {
    /** 总开关：开启后聊天走 OP 后端 */
    enabled: boolean;
    /** OP 外部调用服务地址，如 http://127.0.0.1:8094 */
    baseUrl: string;
    /** OP 外部调用服务的 Bearer Token */
    token: string;
    /** 是否按名字自动匹配：小手机角色名 = OP 角色卡名 */
    autoMatch: boolean;
    /** 手动映射：小手机角色 id → OP 角色卡名 */
    roleMap: Record<string, string>;
    /** 每个小手机角色对应的 OP 会话（避免每次新建导致历史分裂） */
    opChatByCharacter: Record<string, OpChatBinding>;
};

export type OpCharacterCard = {
    id: string;
    name: string;
    description: string;
    avatarUrl: string | null;
};

export const OP_BRIDGE_STORAGE_KEY = "ai_phone_op_bridge_v1";

export const DEFAULT_OP_BRIDGE_SETTINGS: OpBridgeSettings = {
    enabled: false,
    baseUrl: "http://127.0.0.1:8094",
    token: "",
    autoMatch: true,
    roleMap: {},
    opChatByCharacter: {},
};
