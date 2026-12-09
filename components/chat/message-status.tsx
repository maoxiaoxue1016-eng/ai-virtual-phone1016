"use client";

/**
 * 微信风格消息状态勾选（纯展示组件）。
 * 仅根据消息状态字段渲染视觉反馈，不修改任何聊天状态逻辑。
 *
 * 状态 → 视觉：
 * - sent:      灰色单勾 ✓（消息已发送）
 * - delivered: 灰色双勾 ✓✓（消息已送达角色设备）
 * - read:      蓝色双勾 ✓✓（角色已阅读；已读未回复时同样显示蓝色双勾，无任何文字）
 * - replied:   蓝色双勾 ✓✓（角色已读并已回复）
 * - sending:   灰色时钟（发送中）
 * - failed:    红色感叹号（发送失败）
 *
 * incoming 模式（角色发来的消息）：只显示“发送中/发送失败”等需要反馈的状态，
 * 正常送达的消息不显示勾选，与微信“只对自己发出的消息显示勾选”的惯例一致。
 */
import type { ReactNode } from "react";

export type MessageStatusTicksProps = {
    /** 消息状态：sending | sent | delivered | read | replied | failed */
    status?: string;
    /** 角色回复时间（read 状态下无 repliedAt 表示已读未回复，视觉不变） */
    repliedAt?: string;
    /** 对齐方向：用户消息靠右，角色消息靠左 */
    align?: "left" | "right";
    /** 是否为角色发来的消息（只显示发送中/失败） */
    incoming?: boolean;
    className?: string;
};

const TICK_GRAY = "var(--c-text-2, rgba(0,0,0,.45))";
const TICK_BLUE = "#34b7f1";

function SingleTick({ color }: { color: string }) {
    return (
        <svg viewBox="0 0 16 12" width="15" height="11" fill="none" aria-hidden="true" style={{ display: "block" }}>
            <path d="M1.8 6.4 5.2 9.8 14.2 1.8" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
    );
}

function DoubleTick({ color }: { color: string }) {
    return (
        <svg viewBox="0 0 20 12" width="19" height="11" fill="none" aria-hidden="true" style={{ display: "block" }}>
            <path d="M2 6.4 5.4 9.8 13.6 2.2" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" opacity="0.5" />
            <path d="M7.4 6.4 10.8 9.8 19 2.2" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
    );
}

function SendingClock({ color }: { color: string }) {
    return (
        <svg viewBox="0 0 14 14" width="12" height="12" fill="none" aria-hidden="true" style={{ display: "block" }}>
            <circle cx="7" cy="7" r="5.6" stroke={color} strokeWidth="1.6" />
            <path d="M7 4.2V7l2.2 1.3" stroke={color} strokeWidth="1.6" strokeLinecap="round" />
        </svg>
    );
}

function FailedExclamation() {
    return (
        <svg viewBox="0 0 14 14" width="12" height="12" aria-hidden="true" style={{ display: "block" }}>
            <circle cx="7" cy="7" r="5.6" fill="#e64340" />
            <path d="M7 4.2v3" stroke="#fff" strokeWidth="1.7" strokeLinecap="round" />
            <circle cx="7" cy="10" r="0.9" fill="#fff" />
        </svg>
    );
}

export function MessageStatusTicks(props: MessageStatusTicksProps) {
    const { status, align = "right", incoming = false, className } = props;
    let content: ReactNode = null;

    if (incoming) {
        // 角色发来的消息：只有发送中/失败需要视觉反馈，正常送达不显示勾选
        if (status === "sending") content = <SendingClock color={TICK_GRAY} />;
        else if (status === "failed") content = <FailedExclamation />;
    } else {
        switch (status) {
            case "sending":
                content = <SendingClock color={TICK_GRAY} />;
                break;
            case "failed":
                content = <FailedExclamation />;
                break;
            case "sent":
                content = <SingleTick color={TICK_GRAY} />;
                break;
            case "delivered":
                content = <DoubleTick color={TICK_GRAY} />;
                break;
            case "read":
            case "replied":
                // read 且无 repliedAt（已读未回复）：同样显示蓝色双勾，不出现任何文字
                content = <DoubleTick color={TICK_BLUE} />;
                break;
            default:
                content = null;
        }
    }

    if (!content) return null;

    return (
        <div
            className={className}
            style={{
                display: "flex",
                alignItems: "center",
                justifyContent: align === "left" ? "flex-start" : "flex-end",
                lineHeight: 1,
                minHeight: 13,
                padding: "2px 6px 0",
                userSelect: "none",
            }}
            data-status-label="chat-behavior"
        >
            {content}
        </div>
    );
}