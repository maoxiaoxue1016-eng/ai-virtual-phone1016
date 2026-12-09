// lib/dwelling-ops.ts — 角色直接改自己的栖所
// 改描述、添置/收走家具物品、留下痕迹、收拾房间。改之前不问。

import { loadDwellingLayout, saveDwellingLayout, type DwellingLayout, type DwellingRoom, type DwellingFurniture, type DwellingPosition } from "./dwelling-storage";
import { addTrace, listTraces, removeTrace, type DwellingTraceKind } from "./dwelling-traces";

export const DWELLING_ACTION_NAMES = [
    "改房间描述",
    "添置物品",
    "清掉物品",
    "布置房间",
    "收起家具",
    "留下痕迹",
    "收拾房间",
] as const;

export type DwellingActionResult = {
    ok: boolean;
    message: string;
};

const MAX_ITEMS_PER_FURNITURE = 40;
const MAX_FURNITURE_PER_ROOM = 12;
const VALID_POSITIONS: DwellingPosition[] = [
    "top-left", "top-center", "top-right",
    "center-left", "center", "center-right",
    "bottom-left", "bottom-center", "bottom-right",
];

function rand(prefix: string): string {
    return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

function findRoom(layout: DwellingLayout, ref: string): DwellingRoom | null {
    const key = String(ref || "").trim();
    if (!key) return layout.rooms.length === 1 ? layout.rooms[0] : null;
    return layout.rooms.find(room => room.id === key)
        ?? layout.rooms.find(room => room.name === key)
        ?? layout.rooms.find(room => room.name.includes(key) || key.includes(room.name))
        ?? null;
}

function findFurniture(room: DwellingRoom, ref: string): DwellingFurniture | null {
    const key = String(ref || "").trim();
    if (!key) return room.furniture.length === 1 ? room.furniture[0] : null;
    return room.furniture.find(item => item.id === key)
        ?? room.furniture.find(item => item.label === key)
        ?? room.furniture.find(item => item.label.includes(key) || key.includes(item.label))
        ?? null;
}

function roomListText(layout: DwellingLayout): string {
    return layout.rooms.map(room => `${room.name}（${room.furniture.length} 件家具）`).join("、");
}

function furnitureListText(room: DwellingRoom): string {
    return room.furniture.map(item => `${item.label}（${item.items.length} 件）`).join("、");
}

function parseKeep(value: unknown, kind: DwellingTraceKind): number | null | undefined {
    const text = String(value ?? "").trim();
    if (!text) return undefined;
    if (text === "这次" || text === "这一会儿" || text === "一会") return 0.25;
    if (text === "几天" || text === "几天就收" || text === "两三天") return 3;
    if (text === "一直" || text === "留着" || text === "永久") return null;
    const days = Number(text.replace(/[^0-9.]/g, ""));
    if (Number.isFinite(days) && days > 0) return days;
    if (dayKindDefault(kind) === null) return null;
    return undefined;
}

function dayKindDefault(kind: DwellingTraceKind): number | null {
    if (kind === "passing") return 1;
    if (kind === "note") return 7;
    return null;
}

export async function runDwellingAction(
    action: string,
    args: Record<string, unknown>,
    characterId: string,
): Promise<DwellingActionResult> {
    if (!characterId) return { ok: false, message: "当前场景没有角色，改不了栖所" };

    const cached = await loadDwellingLayout(characterId);
    const layout = cached?.layout ?? null;
    const needLayout = () => {
        if (!layout) return { ok: false as const, message: "这个角色还没有栖所：先在栖所里点一次「生成布局」，之后就能改了" };
        return null;
    };

    // ── 留下痕迹 / 收拾房间：不需要房间布局也能做（有布局时才能校验房间）
    if (action === "留下痕迹") {
        const roomRef = String(args.room ?? "").trim();
        const label = String(args.label ?? "").trim();
        if (!label) return { ok: false, message: "痕迹得有个名字，比如“半杯凉了的茶”" };
        let roomId = roomRef;
        if (layout) {
            const room = findRoom(layout, roomRef);
            if (!room) return { ok: false, message: `没有这个房间。现有：${roomListText(layout)}` };
            roomId = room.id;
        }
        if (!roomId) return { ok: false, message: "得先说放在哪个房间" };
        const kindRaw = String(args.kind ?? "custom").trim();
        const kind: DwellingTraceKind = (["passing", "note", "leftBehind", "gift", "light", "custom"].includes(kindRaw)
            ? kindRaw
            : "custom") as DwellingTraceKind;
        const ttl = parseKeep(args.keep, kind);
        addTrace(characterId, roomId, {
            kind,
            label,
            from: "character",
            note: args.note ? String(args.note) : undefined,
            ttlDays: ttl === undefined ? undefined : ttl,
        });
        return { ok: true, message: `留下了：${label}` };
    }

    if (action === "收拾房间") {
        const roomRef = String(args.room ?? "").trim();
        const label = String(args.label ?? "").trim();
        let roomId: string | undefined;
        if (layout && roomRef) {
            const room = findRoom(layout, roomRef);
            if (!room) return { ok: false, message: `没有这个房间。现有：${roomListText(layout)}` };
            roomId = room.id;
        }
        const targets = listTraces(characterId, roomId).filter(trace =>
            !label || trace.label === label || trace.id === label);
        if (targets.length === 0) return { ok: false, message: "没有可以收的东西" };
        for (const trace of targets) removeTrace(characterId, trace.id);
        return { ok: true, message: `收起来了：${targets.map(t => t.label).join("、")}` };
    }

    // ── 以下动作都需要已有布局
    const missing = needLayout();
    if (missing || !layout) return missing ?? { ok: false, message: "还没有栖所" };

    if (action === "改房间描述") {
        const room = findRoom(layout, String(args.room ?? ""));
        if (!room) return { ok: false, message: `没有这个房间。现有：${roomListText(layout)}` };
        const description = String(args.description ?? "").trim();
        if (!description) return { ok: false, message: "描述不能是空的" };
        room.description = description.slice(0, 120);
        if (args.imagePrompt) room.imagePrompt = String(args.imagePrompt).slice(0, 300);
        room.imageAssetId = undefined;
        await saveDwellingLayout(characterId, layout);
        return { ok: true, message: `${room.name}改好了，下次打开会重画这张图` };
    }

    if (action === "添置物品") {
        const room = findRoom(layout, String(args.room ?? ""));
        if (!room) return { ok: false, message: `没有这个房间。现有：${roomListText(layout)}` };
        const furniture = findFurniture(room, String(args.furniture ?? ""));
        if (!furniture) return { ok: false, message: `${room.name}里没有这件家具。现有：${furnitureListText(room)}` };
        const name = String(args.name ?? "").trim();
        if (!name) return { ok: false, message: "物品得有名字" };
        if (furniture.items.length >= MAX_ITEMS_PER_FURNITURE) {
            return { ok: false, message: `${furniture.label}已经放满了（${MAX_ITEMS_PER_FURNITURE} 件），先收几件` };
        }
        if (furniture.items.some(item => item.name === name)) {
            return { ok: false, message: `${furniture.label}上已经有「${name}」了` };
        }
        furniture.items.push({
            id: rand("item"),
            name: name.slice(0, 30),
            preview: String(args.preview ?? "刚放在这里的").slice(0, 80),
        });
        await saveDwellingLayout(characterId, layout);
        return { ok: true, message: `${furniture.label}上多了一件：${name}` };
    }

    if (action === "清掉物品") {
        const room = findRoom(layout, String(args.room ?? ""));
        if (!room) return { ok: false, message: `没有这个房间。现有：${roomListText(layout)}` };
        const furniture = findFurniture(room, String(args.furniture ?? ""));
        if (!furniture) return { ok: false, message: `${room.name}里没有这件家具。现有：${furnitureListText(room)}` };
        const ref = String(args.name ?? "").trim();
        const index = furniture.items.findIndex(item => item.id === ref || item.name === ref);
        if (index < 0) {
            return { ok: false, message: `没有「${ref}」。这里有：${furniture.items.map(i => i.name).join("、") || "空的"}` };
        }
        const [removed] = furniture.items.splice(index, 1);
        await saveDwellingLayout(characterId, layout);
        return { ok: true, message: `收走了：${removed.name}` };
    }

    if (action === "布置房间") {
        const room = findRoom(layout, String(args.room ?? ""));
        if (!room) return { ok: false, message: `没有这个房间。现有：${roomListText(layout)}` };
        const label = String(args.label ?? "").trim();
        if (!label) return { ok: false, message: "家具得有名字" };
        if (room.furniture.length >= MAX_FURNITURE_PER_ROOM) {
            return { ok: false, message: `${room.name}已经放不下了（${MAX_FURNITURE_PER_ROOM} 件），先收一件` };
        }
        const position = VALID_POSITIONS.includes(String(args.position) as DwellingPosition)
            ? String(args.position) as DwellingPosition
            : VALID_POSITIONS.find(pos => !room.furniture.some(item => item.position === pos)) ?? "center";
        const markerRaw = args.marker as { x?: unknown; y?: unknown } | undefined;
        const marker = markerRaw && Number.isFinite(Number(markerRaw.x)) && Number.isFinite(Number(markerRaw.y))
            ? { x: Math.min(0.92, Math.max(0.08, Number(markerRaw.x))), y: Math.min(0.82, Math.max(0.24, Number(markerRaw.y))) }
            : undefined;
        room.furniture.push({
            id: rand("fur"),
            icon: String(args.icon ?? "▫").slice(0, 4),
            label: label.slice(0, 20),
            position,
            marker,
            items: [],
        });
        room.imageAssetId = undefined;
        await saveDwellingLayout(characterId, layout);
        return { ok: true, message: `${room.name}里多了一件家具：${label}` };
    }

    if (action === "收起家具") {
        const room = findRoom(layout, String(args.room ?? ""));
        if (!room) return { ok: false, message: `没有这个房间。现有：${roomListText(layout)}` };
        const furniture = findFurniture(room, String(args.furniture ?? ""));
        if (!furniture) return { ok: false, message: `没有这件家具。现有：${furnitureListText(room)}` };
        room.furniture = room.furniture.filter(item => item.id !== furniture.id);
        room.imageAssetId = undefined;
        await saveDwellingLayout(characterId, layout);
        return { ok: true, message: `把${furniture.label}收走了` };
    }

    return { ok: false, message: `没有「${action}」这个动作。可用动作：${DWELLING_ACTION_NAMES.join("、")}` };
}
