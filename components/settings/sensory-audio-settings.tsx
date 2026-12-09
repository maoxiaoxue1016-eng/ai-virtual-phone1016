"use client";

import { useCallback, useEffect, useState } from "react";
import { Headphones } from "lucide-react";
import {
    DEFAULT_SENSORY_AUDIO_CONFIG,
    loadSensoryAudioConfig,
    saveSensoryAudioConfig,
    type SensoryAudioConfig,
} from "@/lib/sensory-audio-config";
import { Input, Toggle } from "@/components/ui/form";
import { Alert } from "@/components/ui/feedback";

export function SensoryAudioSettings() {
    const [config, setConfig] = useState<SensoryAudioConfig>({ ...DEFAULT_SENSORY_AUDIO_CONFIG });
    const [saved, setSaved] = useState(false);

    useEffect(() => {
        setConfig(loadSensoryAudioConfig());
    }, []);

    const update = useCallback(<K extends keyof SensoryAudioConfig>(key: K, value: SensoryAudioConfig[K]) => {
        setConfig(prev => ({ ...prev, [key]: value }));
        setSaved(false);
    }, []);

    const handleSave = () => {
        saveSensoryAudioConfig(config);
        setSaved(true);
    };

    const ready = Boolean(config.apiKey.trim() && config.model.trim());

    return (
        <div className="flex flex-col gap-4">
            <div className="ui-group-card">
                <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                        <Headphones size={16} className="shrink-0" style={{ "--icon-color": "#0EA5E9" } as React.CSSProperties} />
                        <span className="menu-label">启用独立听声模型</span>
                    </div>
                    <Toggle checked={config.enabled} onChange={value => update("enabled", value)} />
                </div>
                <p className="menu-desc !mt-2">
                    开启后，角色的「感知音频 / 感知音乐」会把语音条和音乐交给这个「听声模型」来听，
                    与聊天主模型无关——主模型用 Claude / deepseek 也能真正听到。
                </p>
            </div>

            <div className="ui-group-card">
                <span className="menu-label">接口地址（可选）</span>
                <Input
                    value={config.baseUrl}
                    placeholder="留空 = 官方 Gemini；或填 OpenAI 兼容音频接口根地址"
                    onChange={e => update("baseUrl", e.target.value)}
                />
                <p className="menu-desc !mt-2">
                    留空使用官方 Gemini（generativelanguage.googleapis.com，直接支持听音频）。
                    也可以填 OpenAI 兼容音频接口的根地址，例如：
                    豆包音频理解用 https://ark.cn-beijing.volces.com/api/v3（Key 填方舟 ARK Key，模型选 Doubao-Seed-2.0-lite 或你控制台的接入点）；
                    中转站填支持音频输入的模型（如 gpt-4o-audio）。注意：中转的 Gemini 只能传文字，听不了音频。
                </p>
            </div>

            <div className="ui-group-card">
                <span className="menu-label">API Key</span>
                <Input
                    value={config.apiKey}
                    placeholder="官方 Gemini Key 或火山方舟 ARK Key"
                    onChange={e => update("apiKey", e.target.value)}
                />
            </div>

            <div className="ui-group-card">
                <span className="menu-label">模型名</span>
                <Input
                    value={config.model}
                    placeholder="gemini-2.5-flash / Doubao-Seed-2.0-lite / gpt-4o-audio"
                    onChange={e => update("model", e.target.value)}
                />
                <p className="menu-desc !mt-2">
                    官方 Gemini 用 gemini-2.5-flash 即可；OpenAI 兼容接口填支持音频的模型名。
                    豆包音频理解模型名以火山方舟控制台为准（Doubao-Seed 系列或接入点 ep-xxx）。
                </p>
            </div>

            {!ready && config.enabled && (
                <Alert variant="warning">已开启但配置不完整：请至少填写 API Key 和模型名。</Alert>
            )}

            <button className="btn btn-primary w-full" disabled={!ready && config.enabled} onClick={handleSave}>
                保存设置
            </button>
            {saved && <p className="text-center text-sm text-emerald-400">已保存</p>}
        </div>
    );
}
