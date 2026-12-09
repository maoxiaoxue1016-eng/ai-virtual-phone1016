// lib/dwelling-gift.ts — 把他带回来的东西放进他的栖所
import { loadDwellingLayout, saveDwellingLayout, type DwellingLayout, type DwellingRoom } from "./dwelling-storage";
import { addTrace } from "./dwelling-traces";

export type DwellingGiftResult = { ok: boolean; message: string };

const ROOM_PREFER = ["客厅", "起居", "卧室", "书房"];
const FURNITURE_PREFER = ["桌", "柜", "架", "台面", "茶几"];

function pickRoom(layout: DwellingLayout): DwellingRoom | null {
    if (layout.rooms.length === 0) return null;
    for (const key of ROOM_PREFER) {
        const hit = layout.rooms.find(room => room.name.includes(key));
        if (hit) return hit;
    }
    return layout.rooms[0];
}

/**
 * 往角色的栖所里放一件东西：优先放到"桌/柜/架"上，没有就建一张桌面。
 * 同时留一条永久的礼物痕迹。
 */
export async function giftToDwelling(
    characterId: string,
    name: string,
    options?: { preview?: string; note?: string; from?: "user" | "gift" },
): Promise<DwellingGiftResult> {
    const label = String(name || "").trim();
    if (!characterId || !label) return { ok: false, message: "缺少角色或礼物名" };

    const cached = await loadDwellingLayout(characterId);
    const layout = cached?.layout;
    if (!layout) return { ok: false, message: "ta 还没有栖所，先让 ta 生成一次房间" };

    const room = pickRoom(layout);
    if (!room) return { ok: false, message: "ta 的栖所还是空的" };

    let furniture = room.furniture.find(item => FURNITURE_PREFER.some(key => item.label.includes(key)))
        ?? room.furniture[0];
    if (!furniture) {
        furniture = {
            id: `fur_gift_${Date.now().toString(36)}`,
            icon: "▫",
            label: "桌面",
            position: "center",
            items: [],
        };
        room.furniture.push(furniture);
        room.imageAssetId = undefined;
    }

    if (furniture.items.some(item => item.name === label)) {
        furniture.items = furniture.items.map(item =>
            item.name === label ? { ...item, preview: options?.preview || item.preview } : item);
    } else {
        furniture.items.push({
            id: `item_gift_${Date.now().toString(36)}`,
            name: label.slice(0, 30),
            preview: String(options?.preview || "你带回来的").slice(0, 80),
        });
    }

    await saveDwellingLayout(characterId, layout);
    addTrace(characterId, room.id, {
        kind: "gift",
        label: label.slice(0, 40),
        from: options?.from ?? "user",
        note: options?.note ? String(options.note).slice(0, 80) : "你带来的",
        ttlDays: null,
    });

    return { ok: true, message: `已经放到${room.name}的${furniture.label}上了：${label}` };
}
