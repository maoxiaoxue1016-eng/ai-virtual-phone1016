// lib/contacts-storage.ts
// 虚拟微信通讯录 —— 角色隔离存储
// key: ai_phone_contacts_v1_{characterId}；无 characterId = 用户模式（user）
// 支持：添加/删除、备注、关系状态（陌生人/好友/亲密/情侣）、拉黑、最后互动时间

import {
    kvGet,
    kvSet,
    registerDynamicPrefix,
} from "./kv-db";
import {
    CONTACT_STORAGE_PREFIX,
    createDefaultContact,
    type ContactEntry,
    type ContactIdentityType,
    type ContactRelationship,
} from "./contacts-types";

export const CONTACTS_CHANGED_EVENT = "ai-phone-contacts-changed";

registerDynamicPrefix(CONTACT_STORAGE_PREFIX);

const MAX_CONTACTS = 500;

export function contactsOwnerKey(characterId?: string): string {
    const id = (characterId || "user").replace(/[^a-zA-Z0-9_-]+/g, "_").slice(0, 80) || "user";
    return CONTACT_STORAGE_PREFIX + id;
}

function dispatchChanged(): void {
    if (typeof window === "undefined") return;
    window.dispatchEvent(new CustomEvent(CONTACTS_CHANGED_EVENT));
}

function normalizeContact(value: unknown): ContactEntry | null {
    if (!value || typeof value !== "object") return null;
    const record = value as Partial<ContactEntry>;
    if (!record.id || !record.name) return null;
    const relationship: ContactRelationship =
        record.relationship === "stranger" || record.relationship === "friend" ||
        record.relationship === "close" || record.relationship === "partner"
            ? record.relationship
            : "stranger";
    return {
        id: String(record.id),
        contactType: (record.contactType ?? "character") as ContactIdentityType,
        name: String(record.name),
        avatar: record.avatar ?? null,
        alias: record.alias ? String(record.alias) : undefined,
        relationship,
        blocked: record.blocked === true,
        lastInteractionAt: record.lastInteractionAt ? String(record.lastInteractionAt) : undefined,
        addedAt: String(record.addedAt ?? new Date().toISOString()),
        updatedAt: String(record.updatedAt ?? new Date().toISOString()),
    };
}

/** 读取某身份的通讯录 */
export function loadContacts(characterId?: string): ContactEntry[] {
    if (typeof window === "undefined") return [];
    try {
        const raw = kvGet(contactsOwnerKey(characterId));
        if (!raw) return [];
        const parsed = JSON.parse(raw) as unknown[];
        return Array.isArray(parsed)
            ? parsed.map(normalizeContact).filter((c): c is ContactEntry => c !== null)
            : [];
    } catch {
        return [];
    }
}

function saveContacts(characterId: string | undefined, contacts: ContactEntry[]): void {
    if (typeof window === "undefined") return;
    kvSet(contactsOwnerKey(characterId), JSON.stringify(contacts.slice(0, MAX_CONTACTS)));
    dispatchChanged();
}

export function getContact(characterId: string | undefined, contactId: string): ContactEntry | null {
    return loadContacts(characterId).find(c => c.id === contactId) ?? null;
}

/** 添加/更新联系人（按 id 覆盖） */
export function upsertContact(
    characterId: string | undefined,
    contact: ContactEntry | Omit<ContactEntry, "updatedAt">,
): ContactEntry {
    const contacts = loadContacts(characterId);
    const idx = contacts.findIndex(c => c.id === contact.id);
    const now = new Date().toISOString();
    const normalized: ContactEntry = { ...contact, updatedAt: now } as ContactEntry;
    if (idx !== -1) {
        contacts[idx] = normalized;
    } else {
        contacts.push(normalized);
    }
    saveContacts(characterId, contacts);
    return normalized;
}

/** 快速添加（常用：接受好友申请/建立关系） */
export function addContact(
    characterId: string | undefined,
    input: { id: string; contactType: ContactIdentityType; name: string; avatar?: string | null; relationship?: ContactRelationship },
): ContactEntry {
    const existing = getContact(characterId, input.id);
    if (existing) {
        return upsertContact(characterId, {
            ...existing,
            name: input.name || existing.name,
            avatar: input.avatar ?? existing.avatar,
            relationship: input.relationship ?? existing.relationship,
        });
    }
    return upsertContact(characterId, createDefaultContact(input));
}

export function removeContact(characterId: string | undefined, contactId: string): boolean {
    const contacts = loadContacts(characterId);
    const next = contacts.filter(c => c.id !== contactId);
    if (next.length === contacts.length) return false;
    saveContacts(characterId, next);
    return true;
}

/** 修改备注 */
export function setContactAlias(characterId: string | undefined, contactId: string, alias: string | undefined): ContactEntry | null {
    const contact = getContact(characterId, contactId);
    if (!contact) return null;
    return upsertContact(characterId, { ...contact, alias: alias?.trim() ? alias.trim() : undefined });
}

/** 设置关系状态（陌生人/好友/亲密/情侣） */
export function setContactRelationship(characterId: string | undefined, contactId: string, relationship: ContactRelationship): ContactEntry | null {
    const contact = getContact(characterId, contactId);
    if (!contact) return null;
    return upsertContact(characterId, { ...contact, relationship });
}

/** 拉黑 / 解除拉黑 */
export function setContactBlocked(characterId: string | undefined, contactId: string, blocked: boolean): ContactEntry | null {
    const contact = getContact(characterId, contactId);
    if (!contact) return null;
    return upsertContact(characterId, { ...contact, blocked });
}

/** 记录互动时间（聊天/朋友圈互动时调用） */
export function touchContactInteraction(characterId: string | undefined, contactId: string): ContactEntry | null {
    const contact = getContact(characterId, contactId);
    if (!contact) return null;
    return upsertContact(characterId, { ...contact, lastInteractionAt: new Date().toISOString() });
}

/** 接受好友申请：联系人自动进入通讯录并标记为好友 */
export function acceptFriendAsContact(
    ownerCharacterId: string | undefined,
    contactId: string,
    input: { name: string; avatar?: string | null },
): ContactEntry {
    return addContact(ownerCharacterId, {
        id: contactId,
        contactType: "character",
        name: input.name,
        avatar: input.avatar ?? null,
        relationship: "friend",
    });
}
