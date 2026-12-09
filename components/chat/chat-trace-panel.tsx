"use client";

import { useEffect, useState } from "react";
import { Brain, Check, ChevronDown, ChevronRight, Wrench, X } from "lucide-react";
import type { ChatMessage } from "@/lib/chat-storage";
import { findTextToolDirectiveSpans } from "@/lib/text-tool-protocol";

export type TraceStep = {
    id: string;
    kind: "thought" | "call" | "result";
    title: string;
    body: string;
    ok?: boolean;
};

/** 这一条消息是不是“过程”消息（工具调用 / 工具结果 / 隐藏的原生调用轮次） */
export function isTraceMessage(msg: ChatMessage): boolean {
    if (msg.role === "tool") return true;
    if (msg.mediaType === "tool_call") return true;
    if (msg.mediaType === "tool_notice") return true;
    if (msg.nativeToolCalls?.length && !msg.content.trim() && !msg.mediaType) return true;
    return false;
}

function prettyJson(value: unknown): string {
    try {
        return JSON.stringify(value, null, 2);
    } catch {
        return String(value ?? "");
    }
}

function prettyArgsText(raw: string): string {
    const text = raw.trim();
    if (!text) return "";
    try {
        return JSON.stringify(JSON.parse(text), null, 2);
    } catch {
        return text;
    }
}

function parseDirective(raw: string): { name: string; args: string } | null {
    const text = raw.trim();
    if (!text.startsWith("[") || !text.endsWith("]")) return null;
    let inner = text.slice(1, -1).trim().replace(/^(?:执行动作|工具调用)\s*[:：]\s*/, "");
    const open = inner.search(/[（(]/);
    if (open < 0) return inner ? { name: inner, args: "" } : null;
    const name = inner.slice(0, open).trim();
    const args = inner.slice(open + 1).replace(/[)）]\s*$/, "").trim();
    if (!name) return null;
    return { name, args };
}

function parseResult(content: string): { name: string; body: string; ok?: boolean } {
    const raw = content.trim();
    const match = raw.match(/<action_result\b([^>]*)>([\s\S]*?)<\/action_result>/i);
    if (match) {
        const attrs = match[1] || "";
        const name = attrs.match(/\bname="([^"]*)"/i)?.[1] || "";
        const success = attrs.match(/\bsuccess="(true|false)"/i)?.[1] || "";
        const body = match[2].replace(/工具结果已经返回给你[\s\S]*$/m, "").trim();
        return { name, body: body || "（没有返回内容）", ok: success ? success === "true" : undefined };
    }
    return { name: "", body: raw || "（没有返回内容）" };
}

export function buildTraceSteps(messages: ChatMessage[]): TraceStep[] {
    const steps: TraceStep[] = [];
    let serial = 0;
    for (const msg of messages) {
        const thought = (msg.nativeToolReasoning || "").trim();
        if (thought) {
            steps.push({ id: `${msg.id}-think-${serial++}`, kind: "thought", title: "当时的想法", body: thought });
        }
        if (msg.nativeToolCalls?.length) {
            for (const call of msg.nativeToolCalls) {
                steps.push({
                    id: `${msg.id}-call-${call.id || serial++}`,
                    kind: "call",
                    title: call.name,
                    body: prettyJson(call.args),
                });
            }
        }
        if (msg.mediaType === "tool_call") {
            for (const span of findTextToolDirectiveSpans(msg.content)) {
                const parsed = parseDirective(span.raw);
                if (!parsed) continue;
                steps.push({
                    id: `${msg.id}-directive-${serial++}`,
                    kind: "call",
                    title: parsed.name,
                    body: prettyArgsText(parsed.args),
                });
            }
        }
        if (msg.mediaType === "tool_notice") {
            const notice = msg.content.trim();
            if (notice) {
                steps.push({
                    id: `${msg.id}-notice-${serial++}`,
                    kind: "result",
                    title: "工具提示",
                    body: notice,
                    ok: !/(失败|错误|不可用|未安装|拒绝)/.test(notice),
                });
            }
        } else if (msg.role === "tool" || msg.mediaType === "tool_result" || msg.nativeToolResult) {
            const content = msg.nativeToolResult?.content || msg.content;
            const parsed = parseResult(content);
            steps.push({
                id: `${msg.id}-result-${serial++}`,
                kind: "result",
                title: parsed.name || msg.nativeToolResult?.name || "工具",
                body: parsed.body,
                ok: parsed.ok,
            });
        }
    }
    return steps;
}

function TraceStepRow({ step }: { step: TraceStep }) {
    const [expanded, setExpanded] = useState(false);
    const long = step.body.length > 120 || step.body.includes("\n");
    return (
        <div className={`chat-trace-step${expanded ? " is-open" : ""}`} data-kind={step.kind}>
            <div className="chat-trace-step-head">
                {step.kind === "thought" ? (
                    <Brain size={13} strokeWidth={1.8} className="chat-trace-step-icon" />
                ) : step.kind === "call" ? (
                    <Wrench size={13} strokeWidth={1.8} className="chat-trace-step-icon" />
                ) : step.ok === false ? (
                    <X size={13} strokeWidth={2} className="chat-trace-step-icon is-bad" />
                ) : (
                    <Check size={13} strokeWidth={2} className="chat-trace-step-icon is-good" />
                )}
                <span className="chat-trace-step-kind">
                    {step.kind === "thought" ? "想法" : step.kind === "call" ? "调用" : "结果"}
                </span>
                <span className="chat-trace-step-name">{step.title}</span>
            </div>
            <div
                className="chat-trace-step-body"
                onClick={() => { if (long) setExpanded(value => !value); }}
            >
                {step.body || "（空）"}
            </div>
            {long && !expanded && <span className="chat-trace-step-more">点击展开完整内容</span>}
        </div>
    );
}

export function ChatTracePanel({
    steps,
    live = false,
    senderName,
}: {
    steps: TraceStep[];
    live?: boolean;
    senderName?: string;
}) {
    const [open, setOpen] = useState(true);
    useEffect(() => {
        if (live) setOpen(true);
    }, [live]);

    const calls = steps.filter(step => step.kind === "call").length;
    const results = steps.filter(step => step.kind === "result").length;
    const thoughts = steps.filter(step => step.kind === "thought").length;
    const actions = Math.max(calls, results);
    const summary = [
        actions > 0 ? `${actions} 个动作` : "",
        thoughts > 0 ? `${thoughts} 段想法` : "",
    ].filter(Boolean).join(" · ") || `${steps.length} 步`;

    return (
        <div className={`chat-trace${open ? " is-open" : ""}`}>
            <button type="button" className="chat-trace-head" onClick={() => setOpen(value => !value)} aria-label="查看完整过程">
                {open ? <ChevronDown size={14} strokeWidth={1.8} /> : <ChevronRight size={14} strokeWidth={1.8} />}
                {live && <span className="chat-trace-live-dot" aria-hidden="true" />}
                <span className="chat-trace-title">{live ? "正在做事" : "过程"}</span>
                {senderName && <span className="chat-trace-sender">{senderName}</span>}
                <span className="chat-trace-sub">{summary}</span>
            </button>
            {open && (
                <div className="chat-trace-body">
                    {steps.map(step => <TraceStepRow key={step.id} step={step} />)}
                </div>
            )}
        </div>
    );
}
