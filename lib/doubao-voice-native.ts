// 豆包 Seeduplex 实时语音（安卓壳原生通道）。
// 麦克风/播放/WebSocket 都在 Kotlin 层；网页只收发文字事件。

export type DoubaoVoiceConfig = {
    enabled: boolean;
    apiKey: string;
    voice: string;
    model: string;
    instructions: string;
};

const STORAGE_KEY = "ai_phone_doubao_realtime_voice_v1";

const DEFAULT_CONFIG: DoubaoVoiceConfig = {
    enabled: true,
    apiKey: "",
    voice: "S_hOek4snn2",
    model: "1.2.6.1",
    instructions: "你是语音助手。只朗读被要求朗读的文本，不要自己接话。",
};

export function loadDoubaoVoiceConfig(): DoubaoVoiceConfig {
    if (typeof window === "undefined") return { ...DEFAULT_CONFIG };
    try {
        const raw = window.localStorage.getItem(STORAGE_KEY);
        if (!raw) return { ...DEFAULT_CONFIG };
        const parsed = JSON.parse(raw) as Partial<DoubaoVoiceConfig>;
        return {
            enabled: parsed.enabled !== false,
            apiKey: typeof parsed.apiKey === "string" && parsed.apiKey.trim() ? parsed.apiKey.trim() : DEFAULT_CONFIG.apiKey,
            voice: typeof parsed.voice === "string" && parsed.voice.trim() ? parsed.voice.trim() : DEFAULT_CONFIG.voice,
            model: typeof parsed.model === "string" && parsed.model.trim() ? parsed.model.trim() : DEFAULT_CONFIG.model,
            instructions: typeof parsed.instructions === "string" ? parsed.instructions : DEFAULT_CONFIG.instructions,
        };
    } catch {
        return { ...DEFAULT_CONFIG };
    }
}

export function saveDoubaoVoiceConfig(patch: Partial<DoubaoVoiceConfig>): DoubaoVoiceConfig {
    const next = { ...loadDoubaoVoiceConfig(), ...patch };
    if (typeof window !== "undefined") {
        try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch { /* ignore */ }
    }
    return next;
}

type DoubaoBridge = {
    doubaoVoiceSupported?: () => boolean;
    doubaoVoiceStart?: (configJson: string) => boolean;
    doubaoVoiceSpeak?: (text: string) => void;
    doubaoVoiceCancelSpeech?: () => void;
    doubaoVoiceSetMic?: (enabled: boolean) => void;
    doubaoVoiceStop?: () => void;
};

type DoubaoShellWindow = Window & {
    AndroidShell?: DoubaoBridge;
    __DoubaoVoiceEvent?: (json: string) => void;
};

function getBridge(): DoubaoBridge | null {
    if (typeof window === "undefined") return null;
    const bridge = (window as DoubaoShellWindow).AndroidShell;
    if (!bridge || typeof bridge.doubaoVoiceStart !== "function") return null;
    return bridge;
}

export function hasDoubaoRealtimeVoice(): boolean {
    const bridge = getBridge();
    if (!bridge) return false;
    try {
        return bridge.doubaoVoiceSupported ? bridge.doubaoVoiceSupported() !== false : true;
    } catch {
        return false;
    }
}

export type DoubaoVoiceEvent = {
    type: "ready" | "speech-start" | "speech-partial" | "speech-final" | "speak-start" | "speak-end" | "error" | "closed" | string;
    text?: string;
    sessionId?: string;
    code?: number | string;
    message?: string;
};

export class DoubaoVoiceSession {
    private handler: ((event: DoubaoVoiceEvent) => void) | null = null;
    private readyResolve: ((ok: boolean) => void) | null = null;
    private readyTimer: number | null = null;
    private speakDone: (() => void) | null = null;
    private speakTimer: number | null = null;
    private stopped = false;

    get isStarted(): boolean {
        return Boolean(this.handler) && !this.stopped;
    }

    async start(onEvent: (event: DoubaoVoiceEvent) => void, timeoutMs = 8000): Promise<boolean> {
        const bridge = getBridge();
        if (!bridge?.doubaoVoiceStart) return false;
        this.stopped = false;
        this.handler = onEvent;
        this.installHandler();
        const config = loadDoubaoVoiceConfig();
        const payload = JSON.stringify({
            apiKey: config.apiKey,
            voice: config.voice,
            model: config.model,
            instructions: config.instructions,
        });
        let accepted = false;
        try {
            accepted = bridge.doubaoVoiceStart(payload) !== false;
        } catch {
            accepted = false;
        }
        if (!accepted) {
            this.cleanup();
            return false;
        }
        return await new Promise<boolean>((resolve) => {
            this.readyResolve = resolve;
            this.readyTimer = window.setTimeout(() => this.settleReady(false), timeoutMs);
        });
    }

    speak(text: string): Promise<void> {
        const bridge = getBridge();
        const clean = text.trim();
        if (!bridge?.doubaoVoiceSpeak || !clean) return Promise.resolve();
        this.finishSpeak();
        return new Promise<void>((resolve) => {
            this.speakDone = resolve;
            const timeout = Math.min(180000, Math.max(15000, clean.length * 300));
            this.speakTimer = window.setTimeout(() => this.finishSpeak(), timeout);
            try {
                bridge.doubaoVoiceSpeak?.(clean);
            } catch {
                this.finishSpeak();
            }
        });
    }

    cancelSpeech(): void {
        try { getBridge()?.doubaoVoiceCancelSpeech?.(); } catch { /* ignore */ }
        this.finishSpeak();
    }

    setMic(enabled: boolean): void {
        try { getBridge()?.doubaoVoiceSetMic?.(enabled); } catch { /* ignore */ }
    }

    stop(): void {
        this.stopped = true;
        try { getBridge()?.doubaoVoiceStop?.(); } catch { /* ignore */ }
        this.settleReady(false);
        this.finishSpeak();
        this.cleanup();
    }

    private installHandler(): void {
        if (typeof window === "undefined") return;
        (window as DoubaoShellWindow).__DoubaoVoiceEvent = (raw: string) => {
            let event: DoubaoVoiceEvent;
            try {
                event = JSON.parse(raw) as DoubaoVoiceEvent;
            } catch {
                return;
            }
            if (!event || typeof event.type !== "string") return;
            if (event.type === "ready") this.settleReady(true);
            if (event.type === "speak-end") this.finishSpeak();
            if (event.type === "closed" || event.type === "error") this.settleReady(false);
            this.handler?.(event);
        };
    }

    private settleReady(ok: boolean): void {
        if (this.readyTimer !== null) {
            window.clearTimeout(this.readyTimer);
            this.readyTimer = null;
        }
        const resolve = this.readyResolve;
        this.readyResolve = null;
        resolve?.(ok);
    }

    private finishSpeak(): void {
        if (this.speakTimer !== null) {
            window.clearTimeout(this.speakTimer);
            this.speakTimer = null;
        }
        const done = this.speakDone;
        this.speakDone = null;
        done?.();
    }

    private cleanup(): void {
        if (this.readyTimer !== null) {
            window.clearTimeout(this.readyTimer);
            this.readyTimer = null;
        }
        this.readyResolve = null;
        this.finishSpeak();
        this.handler = null;
        if (typeof window !== "undefined") {
            const w = window as DoubaoShellWindow;
            if (w.__DoubaoVoiceEvent) w.__DoubaoVoiceEvent = undefined;
        }
    }
}
