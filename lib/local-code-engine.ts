// lib/local-code-engine.ts
// 本地代码执行引擎：让角色写 JavaScript 直接在手机本地运行（不依赖电脑代码桥）。
// 与 Operit 的本地脚本体验对齐：写代码 -> 真跑 -> 返回结果。
// 沙箱级别：受限上下文注入 + 超时 + 日志收集 + 结果截断（与现有聊天插件同级别的宿主内执行）。

export type LocalCodeRunOptions = {
    /** 毫秒，默认 8000，最大 30000 */
    timeoutMs?: number;
    /** 注入给脚本的输入数据（JSON 可序列化） */
    input?: unknown;
    /** 最大结果字符数，默认 20000 */
    maxResultLength?: number;
};

export type LocalCodeRunResult = {
    ok: boolean;
    value?: unknown;
    /** 截断后的结果文本，供工具层直接使用 */
    resultText?: string;
    error?: string;
    timedOut?: boolean;
    logs: string[];
    durationMs: number;
};

const DEFAULT_TIMEOUT_MS = 8000;
const MAX_TIMEOUT_MS = 30000;
const DEFAULT_MAX_RESULT_LENGTH = 20000;
const MAX_LOG_LINES = 100;
const MAX_LOG_LINE_LENGTH = 2000;

type SafeFetchResponse = {
    ok: boolean;
    status: number;
    url: string;
    text: string;
    json(): unknown;
};

async function safeFetch(urlValue: unknown, init?: RequestInit): Promise<SafeFetchResponse> {
    const raw = String(urlValue ?? "").trim();
    if (!raw) throw new Error("fetch 需要 URL");
    const url = new URL(raw, "https://local.invalid");
    if (url.protocol !== "https:" && url.protocol !== "http:") {
        throw new Error("fetch 只允许 http/https 地址");
    }
    const res = await fetch(url.href, init);
    const text = await res.text();
    let parsedJson: unknown;
    const json = (): unknown => {
        if (parsedJson === undefined) parsedJson = JSON.parse(text);
        return parsedJson;
    };
    return { ok: res.ok, status: res.status, url: url.href, text, json };
}

function truncateText(text: string, maxLength: number): string {
    if (text.length <= maxLength) return text;
    return text.slice(0, maxLength) + `\n…（结果过长，已截断，共 ${text.length} 字符）`;
}

function stringifyValue(value: unknown, maxLength: number): string {
    if (typeof value === "string") return truncateText(value, maxLength);
    try {
        return truncateText(JSON.stringify(value, null, 2), maxLength);
    } catch {
        return truncateText(String(value), maxLength);
    }
}

export async function runLocalJavaScript(code: string, options: LocalCodeRunOptions = {}): Promise<LocalCodeRunResult> {
    const startedAt = Date.now();
    const logs: string[] = [];
    const timeoutMs = Math.min(Math.max(Number(options.timeoutMs) || DEFAULT_TIMEOUT_MS, 100), MAX_TIMEOUT_MS);
    const maxResultLength = Number(options.maxResultLength) || DEFAULT_MAX_RESULT_LENGTH;

    const log = (...args: unknown[]): void => {
        if (logs.length >= MAX_LOG_LINES) return;
        const line = args.map(arg => {
            if (typeof arg === "string") return arg;
            try { return JSON.stringify(arg); } catch { return String(arg); }
        }).join(" ");
        logs.push(line.length > MAX_LOG_LINE_LENGTH ? line.slice(0, MAX_LOG_LINE_LENGTH) + "…" : line);
    };

    const ctx = {
        input: options.input,
        log,
        fetch: safeFetch,
        JSON,
        Math,
        Date,
        Promise,
        Map,
        Set,
        Array,
        Object,
        String,
        Number,
        Boolean,
        RegExp,
        Error,
        TypeError,
        RangeError,
        SyntaxError,
        parseInt,
        parseFloat,
        isNaN,
        isFinite,
        encodeURIComponent,
        decodeURIComponent,
    };

    const body = String(code ?? "").trim();
    if (!body) {
        return { ok: false, error: "代码为空", logs, durationMs: Date.now() - startedAt };
    }

    let fn: (ctxValue: typeof ctx) => Promise<unknown>;
    const INJECTED_NAMES = ["input", "log", "fetch", "JSON", "Math", "Date", "Promise", "Map", "Set", "Array", "Object", "String", "Number", "Boolean", "RegExp", "Error", "TypeError", "RangeError", "SyntaxError", "parseInt", "parseFloat", "isNaN", "isFinite", "encodeURIComponent", "decodeURIComponent"];

    try {
        // 统一包成 async IIFE：支持顶层 await、支持 return 返回值。
                const params = INJECTED_NAMES.join(", ");
        fn = new Function("__ctx__", `"use strict"; return (async ({ ${params} }) => {\n${body}\n})(__ctx__);`) as (ctxValue: typeof ctx) => Promise<unknown>;
    } catch (err) {
        return { ok: false, error: "代码语法错误：" + (err instanceof Error ? err.message : String(err)), logs, durationMs: Date.now() - startedAt };
    }

    const execute = async (): Promise<LocalCodeRunResult> => {
        try {
            const raw = await fn(ctx);
            return { ok: true, value: raw, resultText: stringifyValue(raw, maxResultLength), logs, durationMs: Date.now() - startedAt };
        } catch (err) {
            return { ok: false, error: err instanceof Error ? (err.stack || err.message) : String(err), logs, durationMs: Date.now() - startedAt };
        }
    };

    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<LocalCodeRunResult>(resolve => {
        timer = setTimeout(() => {
            resolve({
                ok: false,
                error: `脚本运行超时（${timeoutMs}ms），请简化逻辑或把 timeoutMs 调大（最大 ${MAX_TIMEOUT_MS}）`,
                timedOut: true,
                logs,
                durationMs: Date.now() - startedAt,
            });
        }, timeoutMs);
    });

    try {
        return await Promise.race([execute(), timeout]);
    } finally {
        if (timer) clearTimeout(timer);
    }
}

export { stringifyValue };
