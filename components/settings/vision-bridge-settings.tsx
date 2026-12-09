"use client";

import { useCallback, useEffect, useState } from "react";
import { Eye } from "lucide-react";
import {
    DEFAULT_VISION_BRIDGE_CONFIG,
    loadVisionBridgeConfig,
    saveVisionBridgeConfig,
    type VisionBridgeConfig,
} from "@/lib/vision-bridge";
import { Input, Toggle } from "@/components/ui/form";
import { Alert } from "@/components/ui/feedback";

export function VisionBridgeSettings() {
    const [config, setConfig] = useState<VisionBridgeConfig>({ ...DEFAULT_VISION_BRIDGE_CONFIG });
    const [saved, setSaved] = useState(false);

    useEffect(() => {
        setConfig(loadVisionBridgeConfig());
    }, []);

    const update = useCallback(<K extends keyof VisionBridgeConfig>(key: K, value: VisionBridgeConfig[K]) => {
        setConfig(prev => ({ ...prev, [key]: value }));
        setSaved(false);
    }, []);

    const handleSave = () => {
        saveVisionBridgeConfig(config);
        setSaved(true);
    };

    const ready = Boolean(config.baseUrl.trim() && config.apiKey.trim() && config.model.trim());

    return (
        <div className="flex flex-col gap-4">
            <div className="ui-group-card">
                <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                        <Eye size={16} className="shrink-0" style={{ "--icon-color": "#0EA5E9" } as React.CSSProperties} />
                        <span className="menu-label">启用独立看图模型</span>
                    </div>
                    <Toggle checked={config.enabled} onChange={value => update("enabled", value)} />
                </div>
                <p className="menu-desc !mt-2">
                    开启后，用户发送的图片会先交给「看图模型」识别成文字描述，再由聊天主模型继续对话。
                    聊天主模型全程不接触原图——主模型用 Claude 也不会触发图片风控，看图能力完全独立。
                </p>
            </div>

            <div className="ui-group-card">
                <span className="menu-label">接口地址</span>
                <Input
                    value={config.baseUrl}
                    placeholder="https://ark.cn-beijing.volces.com/api/v3（豆包）或 https://api.x.ai/v1（Grok）"
                    onChange={e => update("baseUrl", e.target.value)}
                />
                <p className="menu-desc !mt-2">
                    填写 OpenAI 兼容视觉接口的根地址（系统会自动拼接 /chat/completions）。
                    豆包：填火山方舟地址，Key 用方舟 ARK Key，模型选 doubao-vision-pro-32k；
                    也可以填你中转站的地址 + 支持视觉的模型名。
                </p>
            </div>

            <div className="ui-group-card">
                <span className="menu-label">API Key</span>
                <Input
                    value={config.apiKey}
                    placeholder="看图接口密钥（豆包填火山方舟 ARK Key）"
                    onChange={e => update("apiKey", e.target.value)}
                />
            </div>

            <div className="ui-group-card">
                <span className="menu-label">模型名</span>
                <Input
                    value={config.model}
                    placeholder="doubao-vision-pro-32k / grok-4-vision / qwen2.5-vl"
                    onChange={e => update("model", e.target.value)}
                />
                <p className="menu-desc !mt-2">
                    豆包选 doubao-vision-pro-32k（或你方舟控制台里的接入点 ep-xxx）；Grok 选视觉模型；
                    本地（Ollama）可选 qwen2.5-vl、llava 等。
                    选择能处理你所需内容尺度的模型。
                </p>
            </div>

            {!ready && config.enabled && (
                <Alert variant="warning">已开启但配置不完整：请填写接口地址、API Key 和模型名。</Alert>
            )}

            <button className="btn btn-primary w-full" disabled={!ready && config.enabled} onClick={handleSave}>
                保存设置
            </button>
            {saved && <p className="text-center text-sm text-emerald-400">已保存</p>}
        </div>
    );
}