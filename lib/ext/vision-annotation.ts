// 看图桥接的「描述」暂存层。
//
// 上游新版把 ChatMessage 里的 visionDescription 字段删掉了。这里用消息 id 做键
// 单独存一份，读的时候两个来源都认：优先消息自带字段（上游若恢复该字段就能直接用），
// 其次查这里的暂存。这样上游改类型我们不用跟着改。

import type { ChatMessage } from "@/lib/chat-storage";

const descriptions = new Map<string, string>();
const STORAGE_KEY = "ext.visionDescriptions.v1";

type MessageWithVision = ChatMessage & { visionDescription?: string };

function persist() {
  if (typeof window === "undefined") return;
  try {
    const entries = Array.from(descriptions.entries()).slice(-300);
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // 配额满 / 隐私模式：忽略即可，内存里还能用
  }
}

export function setVisionDescription(msg: ChatMessage, description: string): void {
  const trimmed = description.trim();
  if (!trimmed) return;
  (msg as MessageWithVision).visionDescription = trimmed;
  descriptions.set(msg.id, trimmed);
  persist();
}

export function getVisionDescription(msg: ChatMessage): string | undefined {
  const inline = (msg as MessageWithVision).visionDescription;
  if (inline && inline.trim()) return inline.trim();
  const cached = descriptions.get(msg.id);
  if (cached) return cached;
  if (typeof window !== "undefined") {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const entries = JSON.parse(raw) as Array<[string, string]>;
        for (const [id, value] of entries) descriptions.set(id, value);
        return descriptions.get(msg.id);
      }
    } catch {
      // 读不出来就当没有
    }
  }
  return undefined;
}