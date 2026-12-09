"use client";

import { useState, useEffect, useCallback } from "react";
import { RefreshCw, Plug, CheckCircle2, XCircle } from "lucide-react";
import { Toggle, Input } from "@/components/ui/form";
import { loadOpBridgeSettings, saveOpBridgeSettings } from "@/lib/op-bridge-storage";
import { opHealth, opFetchCharacterCards } from "@/lib/op-bridge-client";
import type { OpBridgeSettings, OpCharacterCard } from "@/lib/op-bridge-types";
import { loadCharacters } from "@/lib/character-storage";

/** 设置页里的「接入 OP 后端（星潮）」面板：小手机当前端，OP 当后端生成聊天。 */
export function OpBridgeSettingsPanel() {
    const [settings, setSettings] = useState<OpBridgeSettings>(() => loadOpBridgeSettings());
    const [testing, setTesting] = useState(false);
    const [testResult, setTestResult] = useState<{ success: boolean; message: string } | null>(null);
    const [fetchingCards, setFetchingCards] = useState(false);
    const [cards, setCards] = useState<OpCharacterCard[]>([]);
    const [cardError, setCardError] = useState<string | null>(null);

    const characters = loadCharacters();

    const persist = useCallback((patch: Partial<OpBridgeSettings>) => {
        setSettings((prev) => {
            const next = { ...prev, ...patch } as OpBridgeSettings;
            saveOpBridgeSettings(next);
            return next;
        });
    }, []);

    const handleTest = useCallback(async () => {
        setTesting(true);
        setTestResult(null);
        try {
            const ok = await opHealth(settings.baseUrl, settings.token);
            setTestResult(ok
                ? { success: true, message: "连接成功：OP 外部调用服务可用" }
                : { success: false, message: "连不上 OP 服务：请确认 OP 已开启「外部调用」、地址和 Token 正确" });
        } catch (err) {
            setTestResult({ success: false, message: err instanceof Error ? err.message : String(err) });
        } finally {
            setTesting(false);
        }
    }, [settings.baseUrl, settings.token]);

    const handleFetchCards = useCallback(async () => {
        setFetchingCards(true);
        setCardError(null);
        try {
            const list = await opFetchCharacterCards(settings.baseUrl, settings.token);
            setCards(list);
            if (list.length === 0) setCardError("OP 里没有角色卡，请先在 OP 里创建角色卡");
        } catch (err) {
            setCardError(err instanceof Error ? err.message : String(err));
        } finally {
            setFetchingCards(false);
        }
    }, [settings.baseUrl, settings.token]);

    const handleRoleMap = useCallback((characterId: string, opCardName: string) => {
        const nextMap = { ...settings.roleMap };
        if (opCardName) nextMap[characterId] = opCardName;
        else delete nextMap[characterId];
        persist({ roleMap: nextMap });
    }, [settings.roleMap, persist]);

    return (
        <div className="flex flex-col gap-4 rounded-[24px] border border-[var(--c-border,#e5e5ea)] bg-white/70 p-4 shadow-sm">
            <div className="flex items-center gap-2">
                <Plug size={18} className="shrink-0 text-[#FF2D55]" />
                <h3 className="m-0 flex-1 text-[calc(16px*var(--app-text-scale,1))] font-bold leading-tight text-black">接入 OP 后端（星潮）</h3>
                <Toggle
                    checked={settings.enabled}
                    onChange={(v) => persist({ enabled: v })}
                />
            </div>
            <p className="menu-desc m-0">开启后，聊天由 OP（星潮）的模型、角色卡、记忆和插件生成回复——小手机当前端，OP 当后端。未开启时一切照旧。</p>

            <div className="flex flex-col gap-1">
                <label className="menu-desc ml-1">OP 服务地址（OP 设置 → 外部调用）</label>
                <Input
                    type="text"
                    value={settings.baseUrl}
                    onChange={(e) => persist({ baseUrl: e.target.value })}
                    placeholder="http://127.0.0.1:8094"
                />
            </div>
            <div className="flex flex-col gap-1">
                <label className="menu-desc ml-1">Bearer Token（OP 外部调用里查看/重置）</label>
                <Input
                    type="password"
                    value={settings.token}
                    onChange={(e) => persist({ token: e.target.value })}
                    placeholder="粘贴 OP 的 Token"
                />
            </div>

            <div className="flex flex-wrap items-center gap-2">
                <button type="button" onClick={handleTest} disabled={testing} className="ui-btn ui-btn-secondary rounded-[16px] text-[13px]">
                    {testing ? "测试中…" : "测试连接"}
                </button>
                <button type="button" onClick={handleFetchCards} disabled={fetchingCards} className="ui-btn ui-btn-secondary rounded-[16px] text-[13px]">
                    {fetchingCards ? "拉取中…" : "拉取 OP 角色卡"}
                </button>
                <span className="menu-desc text-[12px]">{cards.length > 0 ? `已获取 ${cards.length} 张角色卡` : ""}</span>
            </div>
            {testResult && (
                <div className={`flex items-center gap-1.5 text-[13px] ${testResult.success ? "text-green-600" : "text-red-500"}`}>
                    {testResult.success ? <CheckCircle2 size={15} /> : <XCircle size={15} />}
                    <span>{testResult.message}</span>
                </div>
            )}
            {cardError && <div className="text-[13px] text-red-500">{cardError}</div>}

            <div className="flex items-center gap-2">
                <span className="menu-desc">按名字自动匹配角色卡</span>
                <Toggle
                    checked={settings.autoMatch}
                    onChange={(v) => persist({ autoMatch: v })}
                />
            </div>
            <p className="menu-desc m-0 text-[12px]">自动匹配：小手机角色名 = OP 角色卡名。下面的手动选择可覆盖单个角色。</p>

            <div className="flex flex-col gap-2">
                <span className="menu-desc ml-1">角色映射（小手机角色 → OP 角色卡）</span>
                {characters.length === 0 && <span className="menu-desc text-[12px]">还没有小手机角色。</span>}
                {characters.map((char) => {
                    const current = settings.roleMap[char.id] ?? (settings.autoMatch ? char.name : "");
                    return (
                        <div key={char.id} className="flex items-center gap-2">
                            <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-[var(--c-text-title)]">{char.name}</span>
                            <select
                                className="ui-select max-w-[160px]"
                                value={current}
                                onChange={(e) => handleRoleMap(char.id, e.target.value)}
                            >
                                <option value={char.name}>自动匹配：{char.name}</option>
                                {cards.map((card) => (
                                    <option key={card.id} value={card.name}>{card.name}</option>
                                ))}
                                <option value="">（不接入 OP，走本地模型）</option>
                            </select>
                        </div>
                    );
                })}
                {cards.length === 0 && characters.length > 0 && (
                    <span className="menu-desc text-[12px]">点「拉取 OP 角色卡」后，可在这里手动选择每个角色对应的 OP 角色卡。</span>
                )}
            </div>
        </div>
    );
}
