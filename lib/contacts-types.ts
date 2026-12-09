// lib/contacts-types.ts
// 虚拟微信通讯录 —— 类型定义（每个角色独立通讯录）

/** 关系状态：陌生人 / 好友 / 亲密 / 情侣 */
export type ContactRelationship = "stranger" | "friend" | "close" | "partner";

/** 联系人身份类型 */
export type ContactIdentityType = "character" | "user" | "npc";

/** 通讯录联系人 */
export type ContactEntry = {
    /** 联系人唯一 id（角色 = characterId，用户 = "user"，NPC = npc id） */
    id: string;
    contactType: ContactIdentityType;
    /** 昵称 */
    name: string;
    /** 头像 */
    avatar?: string | null;
    /** 备注（用户自定义） */
    alias?: string;
    /** 关系状态 */
    relationship: ContactRelationship;
    /** 是否拉黑 */
    blocked: boolean;
    /** 最后互动时间（ISO） */
    lastInteractionAt?: string;
    /** 添加时间（ISO） */
    addedAt: string;
    /** 更新时间（ISO） */
    updatedAt: string;
};

export const CONTACT_STORAGE_PREFIX = "ai_phone_contacts_v1_";

export const RELATIONSHIP_LABELS: Record<ContactRelationship, string> = {
    stranger: "陌生人",
    friend: "好友",
    close: "亲密",
    partner: "情侣",
};

export const RELATIONSHIP_ORDER: ContactRelationship[] = ["stranger", "friend", "close", "partner"];

export function createDefaultContact(input: {
    id: string;
    contactType: ContactIdentityType;
    name: string;
    avatar?: string | null;
    relationship?: ContactRelationship;
}): ContactEntry {
    const now = new Date().toISOString();
    return {
        id: input.id,
        contactType: input.contactType,
        name: input.name,
        avatar: input.avatar ?? null,
        relationship: input.relationship ?? "stranger",
        blocked: false,
        addedAt: now,
        updatedAt: now,
    };
}
