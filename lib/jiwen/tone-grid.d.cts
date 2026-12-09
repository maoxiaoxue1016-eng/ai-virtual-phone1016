// 语调网格类型声明（tone-grid.cjs 的 TypeScript 视图）
export type ToneGridState = {
  connection: number;
  pride: number;
  valence: number;
  arousal: number;
  [key: string]: unknown;
};

export type ToneGridMode = "proactive" | "reactive";

export type ToneGridInstance = {
  getUnifiedGuidance(state: ToneGridState, mode: ToneGridMode): string;
  getStyleGuidance(state: ToneGridState): string;
  getPromptContext(state: ToneGridState): string;
  config: { profiles: Record<string, unknown>; urgency: Record<string, unknown> };
};

export type CreateToneGridOptions = {
  profiles?: Record<string, unknown>;
  urgencyBoost?: Record<string, unknown>;
};

export function createToneGrid(opts?: CreateToneGridOptions): ToneGridInstance;
export const DEFAULT_PROFILES: unknown;
export const DEFAULT_URGENCY: unknown;
