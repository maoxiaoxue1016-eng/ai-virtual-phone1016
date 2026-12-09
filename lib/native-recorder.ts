// lib/native-recorder.ts — 安卓壳原生录音兜底
// 华为 ArkWeb 等 WebView 可能拒绝 getUserMedia（即使 App 已拿到 RECORD_AUDIO），
// 这时改走 AndroidShell.recordStart：原生录 16k 单声道 PCM，回传 WAV。
// 浏览器里 hasNativeRecorder() 恒为 false，行为不变。

type NativeRecorderBridge = {
    recordSupported?: () => boolean;
    recordStart?: (callbackId: string) => boolean;
    recordStop?: () => void;
    recordCancel?: () => void;
    micPermissionGranted?: () => boolean;
};

type RecorderPayload = {
    type?: string;
    index?: number;
    data?: string;
    chunks?: number;
    mime?: string;
    durationMs?: number;
    code?: string;
    message?: string;
};

type RecorderWindow = Window & {
    AndroidShell?: NativeRecorderBridge;
    __AndroidRecorderResult?: (id: string, json: string) => void;
};

const handlers = new Map<string, (payload: RecorderPayload) => void>();
let callbackInstalled = false;

function getBridge(): NativeRecorderBridge | null {
    if (typeof window === "undefined") return null;
    const bridge = (window as RecorderWindow).AndroidShell;
    return bridge && typeof bridge.recordStart === "function" ? bridge : null;
}

function ensureCallback() {
    if (typeof window === "undefined" || callbackInstalled) return;
    callbackInstalled = true;
    (window as RecorderWindow).__AndroidRecorderResult = (id, json) => {
        const handler = handlers.get(id);
        if (!handler) return;
        try {
            handler(JSON.parse(json) as RecorderPayload);
        } catch {
            handler({ type: "error", message: "录音返回内容无法解析" });
        }
    };
}

export function hasNativeRecorder(): boolean {
    const bridge = getBridge();
    if (!bridge || typeof bridge.recordSupported !== "function") return false;
    try {
        return !!bridge.recordSupported();
    } catch {
        return false;
    }
}

/** 原生侧是否已授予 RECORD_AUDIO；非壳环境返回 null。 */
export function nativeMicPermissionGranted(): boolean | null {
    const bridge = getBridge();
    if (!bridge || typeof bridge.micPermissionGranted !== "function") return null;
    try {
        return !!bridge.micPermissionGranted();
    } catch {
        return null;
    }
}

export type NativeRecording = {
    stop: () => Promise<Blob | null>;
    cancel: () => void;
};

function decodeBase64(base64: string): ArrayBuffer {
    const binary = atob(base64);
    const buffer = new ArrayBuffer(binary.length);
    const bytes = new Uint8Array(buffer);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return buffer;
}

/** 开始原生录音。resolve 时录音线程已经在跑（或在等系统授权）。 */
export function startNativeRecording(): Promise<NativeRecording> {
    const bridge = getBridge();
    if (!bridge) return Promise.reject(new Error("当前环境不支持原生录音"));
    ensureCallback();

    const id = `native-rec-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    const parts: string[] = [];
    let settled = false;
    let cancelled = false;
    let resolveStop: ((blob: Blob | null) => void) | null = null;
    let rejectStart: ((error: Error) => void) | null = null;

    const cleanup = () => handlers.delete(id);

    const finish = (blob: Blob | null, error?: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (error) {
            if (rejectStart) rejectStart(error);
            resolveStop?.(null);
            return;
        }
        resolveStop?.(blob);
    };

    handlers.set(id, payload => {
        switch (payload.type) {
            case "chunk":
                if (typeof payload.data === "string") parts.push(payload.data);
                break;
            case "done": {
                if (cancelled) { finish(null); return; }
                try {
                    const buffer = decodeBase64(parts.join(""));
                    finish(new Blob([buffer], { type: payload.mime || "audio/wav" }));
                } catch (error) {
                    finish(null, error instanceof Error ? error : new Error("录音数据无法解码"));
                }
                break;
            }
            case "error":
                finish(null, new Error(payload.message || "原生录音失败"));
                break;
            default:
                break;
        }
    });

    const started = (() => {
        try {
            return bridge.recordStart?.(id) ?? false;
        } catch {
            return false;
        }
    })();
    if (!started) {
        cleanup();
        return Promise.reject(new Error("原生录音启动失败"));
    }

    return new Promise<NativeRecording>((resolve, reject) => {
        rejectStart = reject;
        // 录音线程真正启动没有单独的 ack；给桥一个微任务循环后视为已开始。
        setTimeout(() => {
            if (settled) return;
            resolve({
                stop: () => new Promise<Blob | null>(resolveBlob => {
                    resolveStop = resolveBlob;
                    if (settled) { resolveBlob(null); return; }
                    bridge.recordStop?.();
                }),
                cancel: () => {
                    cancelled = true;
                    bridge.recordCancel?.();
                    finish(null);
                },
            });
        }, 0);
    });
}