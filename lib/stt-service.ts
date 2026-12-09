// lib/stt-service.ts — 语音识别服务（浏览器 Web Speech / 小手机原生识别）

export type STTCallbacks = {
    onInterim: (text: string) => void;
    onFinal: (text: string) => void;
    onError: (error: string) => void;
    onEnd: () => void;         // 没有识别到任何内容就结束了
    onNoSpeech: () => void;    // 没检测到语音（用于自动重试）
};

type NativeSpeechBridge = {
    speechSupported?: () => boolean;
    speechStart?: (callbackId: string) => boolean;
    speechStop?: () => void;
    speechCancel?: () => void;
};

type NativeSpeechPayload = {
    type?: string;
    text?: string;
    code?: string;
    message?: string;
};

type NativeShellWindow = Window & {
    AndroidShell?: NativeSpeechBridge;
    __AndroidSpeechResult?: (id: string, json: string) => void;
};

const nativeSpeechHandlers = new Map<string, (payload: NativeSpeechPayload) => void>();
let nativeSpeechCallbackInstalled = false;

function getNativeSpeechBridge(): NativeSpeechBridge | null {
    if (typeof window === "undefined") return null;
    const bridge = (window as NativeShellWindow).AndroidShell;
    return bridge && typeof bridge.speechStart === "function" ? bridge : null;
}

function ensureNativeSpeechCallback() {
    if (typeof window === "undefined" || nativeSpeechCallbackInstalled) return;
    nativeSpeechCallbackInstalled = true;
    (window as NativeShellWindow).__AndroidSpeechResult = (id, json) => {
        const handler = nativeSpeechHandlers.get(id);
        if (!handler) return;
        try {
            handler(JSON.parse(json) as NativeSpeechPayload);
        } catch {
            handler({ type: "error", message: "语音识别返回内容无法解析" });
        }
    };
}

export function hasBrowserSpeechRecognition(): boolean {
    if (typeof window === "undefined") return false;
    return !!((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
}

export function hasNativeSpeechRecognition(): boolean {
    const bridge = getNativeSpeechBridge();
    if (!bridge || typeof bridge.speechSupported !== "function") return false;
    try {
        return !!bridge.speechSupported();
    } catch {
        return false;
    }
}

/** 通话可用：浏览器识别或小手机原生识别，任意一个能用即可。 */
export function hasSpeechRecognition(): boolean {
    return hasBrowserSpeechRecognition() || hasNativeSpeechRecognition();
}

export type STTSession = {
    start: () => void;
    stop: () => void;
    abort: () => void;
    isSupported: boolean;
};

function createNativeSTTSession(callbacks: STTCallbacks): STTSession {
    ensureNativeSpeechCallback();
    const bridge = getNativeSpeechBridge();
    if (!bridge) {
        return {
            start: () => callbacks.onError("当前环境不支持语音识别"),
            stop: () => {},
            abort: () => {},
            isSupported: false,
        };
    }

    const id = `native-stt-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    let finished = false;
    let aborted = false;

    const cleanup = () => nativeSpeechHandlers.delete(id);

    nativeSpeechHandlers.set(id, payload => {
        if (aborted || finished) return;
        switch (payload.type) {
            case "partial":
                callbacks.onInterim(payload.text || "");
                break;
            case "final": {
                finished = true;
                cleanup();
                const text = (payload.text || "").trim();
                if (text) callbacks.onFinal(text);
                else callbacks.onEnd();
                break;
            }
            case "no-speech":
                finished = true;
                cleanup();
                callbacks.onNoSpeech();
                break;
            case "error":
                finished = true;
                cleanup();
                callbacks.onError(payload.message || "语音识别失败");
                break;
            case "end":
                finished = true;
                cleanup();
                callbacks.onEnd();
                break;
        }
    });

    return {
        start: () => {
            aborted = false;
            const started = bridge.speechStart?.(id);
            if (!started) {
                finished = true;
                cleanup();
                callbacks.onError("系统语音识别启动失败");
            }
        },
        stop: () => {
            if (!finished) bridge.speechStop?.();
        },
        abort: () => {
            aborted = true;
            finished = true;
            cleanup();
            bridge.speechCancel?.();
        },
        isSupported: true,
    };
}

/**
 * Create an STT session using browser Web Speech API.
 * Kept for voice-message recording, where a native recognizer would compete
 * with MediaRecorder for the same microphone.
 */
export function createSTTSession(
    callbacks: STTCallbacks,
    lang = "zh-CN",
): STTSession {
    const SpeechRecognition =
        typeof window !== "undefined"
            ? ((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition)
            : null;

    if (!SpeechRecognition) {
        return {
            start: () => callbacks.onError("浏览器不支持语音识别"),
            stop: () => {},
            abort: () => {},
            isSupported: false,
        };
    }

    const recognition = new SpeechRecognition();
    recognition.lang = lang;
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;

    let aborted = false;
    let finalText = "";
    let hadNoSpeech = false;

    recognition.onresult = (event: any) => {
        if (aborted) return;

        let interim = "";
        finalText = "";
        for (let i = 0; i < event.results.length; i++) {
            const transcript = event.results[i][0].transcript;
            if (event.results[i].isFinal) {
                finalText += transcript;
            } else {
                interim += transcript;
            }
        }

        callbacks.onInterim(finalText + interim);
    };

    recognition.onerror = (event: any) => {
        if (aborted) return;
        if (event.error === "aborted") return;

        if (event.error === "no-speech") {
            hadNoSpeech = true;
            return;
        }

        const errorMap: Record<string, string> = {
            "audio-capture": "无法访问麦克风",
            "not-allowed": "麦克风权限被拒绝",
            "network": "网络错误",
        };
        callbacks.onError(errorMap[event.error] || `语音识别错误: ${event.error}`);
    };

    recognition.onend = () => {
        if (aborted) return;

        if (finalText.trim()) {
            callbacks.onFinal(finalText.trim());
        } else if (hadNoSpeech) {
            hadNoSpeech = false;
            callbacks.onNoSpeech();
        } else {
            callbacks.onEnd();
        }
    };

    return {
        start: () => {
            aborted = false;
            finalText = "";
            hadNoSpeech = false;
            try {
                recognition.start();
            } catch {
                // Already started — ignore
            }
        },
        stop: () => {
            try {
                recognition.stop();
            } catch {
                // Already stopped — ignore
            }
        },
        abort: () => {
            aborted = true;
            try {
                recognition.abort();
            } catch {
                // Already aborted — ignore
            }
        },
        isSupported: true,
    };
}

/** 通话使用：优先手机原生识别，没有时再回退浏览器识别。 */
export function createCallSTTSession(
    callbacks: STTCallbacks,
    lang = "zh-CN",
): STTSession {
    if (hasNativeSpeechRecognition()) return createNativeSTTSession(callbacks);
    return createSTTSession(callbacks, lang);
}
