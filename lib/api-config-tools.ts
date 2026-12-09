import { loadApiConfigs } from "./settings-storage";
import type { ApiConfig } from "./settings-types";

const MAX_RESPONSE_CHARS = 6000;

function maskKey(key: string): string {
    const trimmed = key.trim();
    if (!trimmed) return "未填写";
    if (trimmed.length <= 8) return `${trimmed.slice(0, 2)}***`;
    return `${trimmed.slice(0, 4)}***${trimmed.slice(-4)}`;
}

export function describeApiConfigs(): string {
    const configs = loadApiConfigs();
    if (configs.length === 0) return "还没有保存任何接口配置。";
    const lines: string[] = [];
    configs.forEach((config, index) => {
        lines.push(`${index + 1}. ${config.name?.trim() || config.provider || "未命名"}`);
        lines.push(`   id: ${config.id}`);
        lines.push(`   provider: ${config.provider || "-"}`);
        lines.push(`   baseUrl: ${config.baseUrl?.trim() || "官方默认"}`);
        lines.push(`   model: ${config.defaultModel || "-"}`);
        const keyText = config.allowPlaintextKey === true && config.apiKey?.trim()
            ? `${config.apiKey.trim()}（已允许明文）`
            : maskKey(config.apiKey);
        lines.push(`   密钥: ${keyText}（${config.apiKey?.trim() ? "已配置" : "未填写"}）`);
    });
    return [
        "已保存的接口配置（默认只显示密钥前后几位；在设置里打开「允许查看明文」的配置会显示完整密钥）：",
        ...lines,
        "",
        "需要真正请求接口时，用「用配置调用接口」，config 填上面的名称或 id，系统会自动带上密钥。",
    ].join("\n");
}

function asString(value: unknown): string {
    return typeof value === "string" ? value : "";
}

function findConfig(configs: ApiConfig[], reference: string): ApiConfig | undefined {
    const ref = reference.trim();
    if (!ref) return configs[0];
    return configs.find(config => config.id === ref)
        || configs.find(config => (config.name || "").trim() === ref)
        || configs.find(config => (config.name || "").includes(ref));
}

function defaultAuthMode(config: ApiConfig): string {
    const provider = (config.provider || "").toLowerCase();
    if (provider === "anthropic") return "x-api-key";
    if (provider === "google" || provider === "gemini") return "query";
    return "bearer";
}

function resolveUrl(config: ApiConfig, rawUrl: string): string {
    const raw = rawUrl.trim();
    if (/^https?:\/\//i.test(raw)) return raw;
    const base = (config.baseUrl || "").trim().replace(/\/+$/, "");
    if (!base) throw new Error("这条配置没有 Base URL，请直接给完整 https:// 地址，或先在设置里补 Base URL");
    return `${base}/${raw.replace(/^\/+/, "")}`;
}

export async function callApiWithConfig(args: Record<string, unknown>): Promise<string> {
    const configs = loadApiConfigs();
    if (configs.length === 0) throw new Error("还没有保存任何接口配置");
    const reference = asString(args.config);
    const config = findConfig(configs, reference);
    if (!config) throw new Error(`找不到接口配置：${reference || "(空)"}`);

    const rawUrl = asString(args.url).trim();
    if (!rawUrl) throw new Error("缺少参数：url");
    let url = resolveUrl(config, rawUrl);
    if (!/^https?:\/\//i.test(url)) throw new Error("只支持 http/https 地址");

    const method = (asString(args.method) || "GET").toUpperCase();
    const key = (config.apiKey || "").trim();
    if (!key) throw new Error(`接口配置「${config.name || config.id}」还没有填写密钥`);

    const authMode = asString(args.auth).trim().toLowerCase() || defaultAuthMode(config);
    const headers: Record<string, string> = {};
    const extraHeaders = args.headers;
    if (extraHeaders && typeof extraHeaders === "object" && !Array.isArray(extraHeaders)) {
        for (const [name, value] of Object.entries(extraHeaders as Record<string, unknown>)) {
            if (typeof value === "string" && name.trim()) headers[name.trim()] = value;
        }
    }
    if (method === "GET" || method === "HEAD") {
        delete headers["Content-Type"];
        delete headers["content-type"];
    }

    if (authMode === "bearer") {
        headers.Authorization = headers.Authorization || `Bearer ${key}`;
    } else if (authMode === "x-api-key") {
        headers["x-api-key"] = headers["x-api-key"] || key;
    } else if (authMode === "query") {
        const parsed = new URL(url);
        parsed.searchParams.set("key", key);
        url = parsed.toString();
    }

    let body: string | undefined;
    if (args.body !== undefined && args.body !== null && args.body !== "") {
        body = typeof args.body === "string" ? args.body : JSON.stringify(args.body);
        if (!headers["Content-Type"] && !headers["content-type"]) headers["Content-Type"] = "application/json";
    }

    const response = await fetch(url, {
        method,
        headers,
        body: method === "GET" || method === "HEAD" ? undefined : body,
    });
    const text = await response.text().catch(() => "");
    const clipped = text.length > MAX_RESPONSE_CHARS
        ? `${text.slice(0, MAX_RESPONSE_CHARS)}\n...(已截断，共 ${text.length} 字符)`
        : text;
    return `HTTP ${response.status} ${response.statusText}\n${clipped}`;
}
