"use client";

import { useEffect, useState } from "react";
import { Info, ShieldAlert, Github } from "lucide-react";
import { typeset } from "@/lib/cjk-typeset";
import { getChatHydrationMetrics } from "@/lib/chat-storage";

const AI_CONTENT_TEXT = typeset("本应用内的所有角色对话、动态内容均为人工智能模型自动生成。生成内容不代表本平台的立场与观点，亦不对应任何现实中的人物、事件。用户应当自行辨别并承担使用风险。");
const PRIVACY_TEXT = typeset("您的日记、聊天记录及身份预设等敏感数据默认保存在本地浏览器中（LocalStorage/IndexedDB）。清理浏览器缓存可能会导致数据丢失，请注意妥善备份。");
const DEPLOY_TEXT = typeset("本项目仅供个人及亲友使用，GitHub 仓库为 xiaolongbao0709/ai-virtual-phone。如果你并非从该 GitHub 仓库自行部署，而是从其他小手机或网站进入，那么你被骗了，请自己前往仓库部署，不要使用别人未获授权的网站。");
const REPO_URL = typeset("https://github.com/xiaolongbao0709/ai-virtual-phone");
const BUILD_STAMP = process.env.NEXT_PUBLIC_BUILD_STAMP || "";

function formatMs(ms: number): string {
    if (!Number.isFinite(ms) || ms < 0) return "未知";
    return ms >= 1000 ? `${(ms / 1000).toFixed(1)} 秒` : `${Math.round(ms)} 毫秒`;
}

function formatBytes(value: number): string {
    if (!Number.isFinite(value) || value <= 0) return "0 MB";
    return `${(value / 1024 / 1024).toFixed(1)} MB`;
}

export function AboutDeclaration() {
    const [snapshotAt, setSnapshotAt] = useState<number | null>(null);
    const [storage, setStorage] = useState<{ usage: number; quota: number } | null>(null);
    const metrics = getChatHydrationMetrics();
    const bridge = typeof window !== "undefined"
        ? (window as unknown as { AndroidShell?: { snapshotSavedAt?: () => number } }).AndroidShell
        : undefined;
    const snapshotMs = snapshotAt ?? (typeof bridge?.snapshotSavedAt === "function" ? bridge.snapshotSavedAt() : 0);

    useEffect(() => {
        if (typeof bridge?.snapshotSavedAt === "function") {
            setSnapshotAt(bridge.snapshotSavedAt() || 0);
        }
        if (typeof navigator !== "undefined" && navigator.storage?.estimate) {
            void navigator.storage.estimate().then((value) => {
                setStorage({ usage: Number(value.usage) || 0, quota: Number(value.quota) || 0 });
            }).catch(() => undefined);
        }
    }, []); // eslint-disable-line react-hooks/exhaustive-deps

    const healthText = metrics
        ? `本次载入 ${metrics.messages.toLocaleString()} 条（每个会话最近一段，完整记录仍在手机里）· 会话 ${metrics.sessions} 个 · 读取 ${formatMs(metrics.readMs)} · 整理 ${formatMs(metrics.normalizeMs)} · 合计 ${formatMs(metrics.totalMs)}`
        : "本次还没读取聊天记录，或当前不是手机 App 环境。";
    const snapshotText = snapshotMs > 0
        ? `最后一次自动备份：${new Date(snapshotMs).toLocaleString()}`
        : "还没有自动备份记录（首次进入后约 4 秒会写第一份）。";
    const storageText = storage
        ? `已用 ${formatBytes(storage.usage)}${storage.quota > 0 ? ` / 可用 ${formatBytes(storage.quota)}` : ""}`
        : "当前环境无法读取占用。";

    return (
        <div className="flex flex-col gap-5 h-full">
            <p className="card-section-label m-0 mx-2">免责声明</p>

            <div className="g-card">
                <div className="flex items-start gap-3">
                    <ShieldAlert size={20} className="shrink-0 mt-0.5 text-[var(--c-warning)]" />
                    <div className="flex flex-col gap-2">
                        <span className="menu-label font-semibold">AI 生成内容声明</span>
                        <span className="menu-desc ts-13 leading-relaxed !mt-0">{AI_CONTENT_TEXT}</span>
                    </div>
                </div>
                <div className="ui-row-divider !mx-0" />
                <div className="flex items-start gap-3">
                    <Info size={20} className="shrink-0 mt-0.5 text-[var(--c-icon-active)]" />
                    <div className="flex flex-col gap-2">
                        <span className="menu-label font-semibold">隐私与数据安全</span>
                        <span className="menu-desc ts-13 leading-relaxed !mt-0">{PRIVACY_TEXT}</span>
                    </div>
                </div>
            </div>

            <p className="card-section-label m-0 mx-2">相关信息</p>

            <div className="g-card">
                <div className="flex items-start gap-3">
                    <Github size={20} className="shrink-0 mt-0.5 text-[var(--c-icon-rose)]" />
                    <div className="flex flex-col gap-2 min-w-0">
                        <span className="menu-label font-semibold">使用与部署声明</span>
                        <span className="menu-desc ts-13 leading-relaxed !mt-0">{DEPLOY_TEXT}</span>
                        <a
                            href={REPO_URL}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="menu-desc ts-13 !mt-0 break-all underline text-[var(--c-icon-active)]"
                        >
                            {REPO_URL}
                        </a>
                    </div>
                </div>
            </div>

            <p className="card-section-label m-0 mx-2">本机数据体检</p>

            <div className="g-card">
                <div className="flex flex-col gap-2">
                    <span className="menu-label font-semibold">启动读取</span>
                    <span className="menu-desc ts-13 leading-relaxed !mt-0">{healthText}</span>
                </div>
                <div className="ui-row-divider !mx-0" />
                <div className="flex flex-col gap-2">
                    <span className="menu-label font-semibold">自动备份</span>
                    <span className="menu-desc ts-13 leading-relaxed !mt-0">{snapshotText}</span>
                </div>
                <div className="ui-row-divider !mx-0" />
                <div className="flex flex-col gap-2">
                    <span className="menu-label font-semibold">本机占用</span>
                    <span className="menu-desc ts-13 leading-relaxed !mt-0">{storageText}</span>
                </div>
            </div>

            {BUILD_STAMP && (
                <p className="menu-desc ts-12 m-0 mx-2" style={{ opacity: 0.45 }}>
                    当前页面版本：{BUILD_STAMP}
                </p>
            )}

        </div>
    );
}
