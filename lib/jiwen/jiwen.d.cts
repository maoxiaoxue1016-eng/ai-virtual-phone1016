// 积温引擎类型声明（jiwen.cjs 的 TypeScript 视图）
export type JiwenState = {
  connection: number;
  pride: number;
  valence: number;
  arousal: number;
  immersion: number;
  lastActivity: { type: string; label?: string; at: string } | null;
  lastTick: string | null;
  lastChatAnalysis: string | null;
  lastChatMessageId: string | null;
  lastBotMessageId: string | null;
  userStatus: string;
};

export type JiwenTriggerAction = "contact" | "find_activity" | "observation";

export type JiwenTrigger = {
  action: JiwenTriggerAction;
  urgency?: number;
  reason?: string;
  forced?: boolean;
};

export type JiwenDelta = Partial<Record<"connection" | "pride" | "valence" | "arousal" | "immersion" | "mood", number>>;

export type JiwenLastMessage = { id?: string; content?: string; timestamp?: string } | null;

export type JiwenInstance = {
  load(): Promise<void>;
  save(): Promise<void>;
  tick(minutesElapsed: number): Promise<JiwenTrigger[]>;
  applyDelta(delta: JiwenDelta): Promise<void>;
  getState(): Promise<JiwenState>;
  getPromptContext(): string;
  getStyleGuidance(): string;
  resetConnection(): Promise<void>;
  setActivity(type: string, label?: string): Promise<void>;
  checkThresholds(): JiwenTrigger[];
  setLastChatMessageId(id: string): Promise<void>;
  getLastChatMessageId(): Promise<string | null>;
  setLastBotMessageId(id: string): Promise<void>;
  getLastBotMessageId(): Promise<string | null>;
  setUserStatus(status: string): Promise<void>;
  getUserStatus(): string;
  getStateSummary(): string;
  config: {
    axes: Record<string, [number, number]>;
    rates: Record<string, unknown>;
    thresholds: Record<string, number>;
    immersionMap: Record<string, number>;
    persona: Record<string, string>;
  };
};

export type CreateJiwenOptions = {
  initialState?: Partial<JiwenState>;
  axes?: Record<string, [number, number]>;
  rates?: Record<string, unknown>;
  thresholds?: Partial<Record<"observation" | "considerContact" | "forceContact" | "prideBlock" | "valenceActivity" | "arousalAgitation", number>>;
  immersionMap?: Record<string, number>;
  connectionRateFn?: (lastMessage: JiwenLastMessage) => number;
  onSave?: (state: JiwenState) => void | Promise<void>;
  onLoad?: () => JiwenState | null | Promise<JiwenState | null>;
  getLastMessage?: () => JiwenLastMessage;
  getSagaBias?: () => Partial<JiwenState> | null | Promise<Partial<JiwenState> | null>;
  getPromptContext?: (state: JiwenState) => string;
  getStyleGuidance?: (state: JiwenState) => string;
  persona?: { subjectName: string; selfName: string; subjectPronoun: string };
  verbose?: boolean;
  onLog?: (msg: string) => void;
};

export function createJiwen(opts: CreateJiwenOptions): JiwenInstance;
