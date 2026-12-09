// 外挂层：角色自己操作真实网页的那套工具（打开网页 / 快照 / 点击 / 输入 / 滚动 /
// 截图 / 上传 / 等待 / JS 执行）。小红书发帖就是靠这套在手机里真操作网页。
//
// 依赖手机 App 里的原生 InAppBrowser 插件；网页版会返回 not_available。
// 作者更新时，tool-executor.ts 里只需要保留一行调用。

import type { ToolCall, ToolExecutionContext, ToolResult } from "@/lib/tool-executor";
import { getInternalCapability } from "@/lib/internal-capability-storage";
import {
    clickInAppBrowser,
    closeInAppBrowser,
    evaluateInAppBrowser,
    getInAppBrowserSnapshot,
    getInAppBrowserState,
    goInAppBrowserBack,
    goInAppBrowserForward,
    isInAppBrowserAvailable,
    openInAppBrowser,
    scrollInAppBrowser,
    takeInAppBrowserScreenshot,
    typeInAppBrowser,
    uploadInAppBrowserFile,
    waitInAppBrowser,
} from "@/lib/in-app-browser";
import { INAPP_BROWSER_CAPABILITY_ID } from "./browser-capability";

/** 与作者原版 isSupportedChatToolContext 等价：只允许聊天/群聊场景调用。 */
function isChatContext(
    context?: ToolExecutionContext,
): context is ToolExecutionContext & { characterId: string } {
    return Boolean(
        context?.characterId
        && (
            (context.appId === "chat" && context.sourceEngine === "chat")
            || (context.appId === "group_chat" && context.sourceEngine === "group_chat")
        ),
    );
}
export function isExtBrowserToolName(name: string): boolean {
    return name === "打开网页"
        || name === "网页快照"
        || name === "点击网页"
        || name === "输入到网页"
        || name === "滚动网页"
        || name === "网页返回"
        || name === "网页前进"
        || name === "网页截图"
        || name === "网页状态"
        || name === "关闭浏览器"
        || name === "上传文件"
        || name === "等待网页"
        || name === "网页JS执行";
}

export async function executeExtBrowserTool(call: ToolCall, context?: ToolExecutionContext): Promise<ToolResult> {
    const capability = getInternalCapability(INAPP_BROWSER_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") {
        return {
            name: call.name,
            success: false,
            error: "内置浏览器能力未启用",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "内置浏览器能力未启用",
        };
    }
    if (!isChatContext(context)) {
        return {
            name: call.name,
            success: false,
            error: "当前场景暂不支持内置浏览器",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "当前场景暂不支持内置浏览器",
        };
    }
    if (!isInAppBrowserAvailable()) {
        return {
            name: call.name,
            success: false,
            error: "内置浏览器只在手机 App（最新 APK）里可用，网页版没有这个能力",
            continueConversation: true,
            persistToHistory: true,
            userNotice: "网页版没有内置浏览器，请用最新手机 App",
        };
    }
    const args = call.args && typeof call.args === "object" ? call.args : {};
    try {
        switch (call.name) {
            case "打开网页": {
                const url = String(args.url ?? "").trim();
                if (!url) {
                    return {
                        name: call.name,
                        success: false,
                        error: "缺少网址 url",
                        continueConversation: false,
                        persistToHistory: false,
                        userNotice: "打开网页需要网址",
                    };
                }
                const r = await openInAppBrowser(url);
                return resultOf(call.name, r.ok, r.error || "已打开内置浏览器：" + url, r.error);
            }
            case "网页快照": {
                const r = await getInAppBrowserSnapshot();
                if (!r.ok || !r.data) return resultOf(call.name, false, r.error || "网页快照失败", r.error);
                const snap = r.data;
                const nodes = Array.isArray(snap.nodes) ? snap.nodes : [];
                const lines = [
                    "当前网址：" + (snap.url || ""),
                    "页面标题：" + (snap.title || ""),
                    "可操作元素 " + nodes.length + " 个：",
                ];
                for (const node of nodes.slice(0, 60)) {
                    const label = node.text || node.aria || node.placeholder || node.value || "";
                    const tag = node.tag || "";
                    const kind = node.type ? " [" + node.type + "]" : "";
                    const extra = node.clickable ? " 可点" : node.editable ? " 可输入" : "";
                    lines.push("- " + node.ref + "：" + tag + kind + "「" + String(label).slice(0, 60) + "」" + extra + " (" + node.x + "," + node.y + "," + node.w + "x" + node.h + ")");
                }
                if (nodes.length > 60) lines.push("（还有 " + (nodes.length - 60) + " 个元素未列出，先滚动页面再快照）");
                return {
                    name: call.name,
                    success: true,
                    data: lines.join("\n"),
                    continueConversation: true,
                    persistToHistory: true,
                    userNotice: "网页快照完成",
                };
            }
            case "点击网页": {
                const ref = String(args.ref ?? "").trim();
                if (!ref) {
                    return {
                        name: call.name,
                        success: false,
                        error: "缺少元素编号 ref",
                        continueConversation: false,
                        persistToHistory: false,
                        userNotice: "点击网页需要元素编号 ref",
                    };
                }
                const r = await clickInAppBrowser(ref);
                return resultOf(call.name, r.ok, r.error || "已点击 " + ref, r.error);
            }
            case "输入到网页": {
                const ref = String(args.ref ?? "").trim();
                const text = String(args.text ?? "");
                if (!ref) {
                    return {
                        name: call.name,
                        success: false,
                        error: "缺少元素编号 ref",
                        continueConversation: false,
                        persistToHistory: false,
                        userNotice: "输入到网页需要元素编号 ref",
                    };
                }
                const r = await typeInAppBrowser(ref, text);
                return resultOf(call.name, r.ok, r.error || "已输入内容", r.error);
            }
            case "滚动网页": {
                const direction = String(args.direction ?? "down");
                const r = await scrollInAppBrowser(direction as "up" | "down" | "left" | "right");
                return resultOf(call.name, r.ok, r.error || "已向下滚动", r.error);
            }
            case "网页返回": {
                const r = await goInAppBrowserBack();
                return resultOf(call.name, r.ok, r.error || "已返回上一页", r.error);
            }
            case "网页前进": {
                const r = await goInAppBrowserForward();
                return resultOf(call.name, r.ok, r.error || "已前进一页", r.error);
            }
            case "网页截图": {
                const r = await takeInAppBrowserScreenshot();
                if (!r.ok || !r.data) return resultOf(call.name, false, r.error || "截图失败", r.error);
                const shot = r.data;
                if (!shot.base64) return resultOf(call.name, false, shot.error || "截图为空", shot.error);
                const mime = shot.mime || "image/jpeg";
                const dataUrl = "data:" + mime + ";base64," + shot.base64;
                return {
                    name: call.name,
                    success: true,
                    data: "已截取浏览器当前画面（见下图）",
                    continueConversation: true,
                    persistToHistory: true,
                    userNotice: "已截取浏览器画面",
                    mediaAttachments: [{ type: "image", url: dataUrl, title: "内置浏览器截图" }],
                };
            }
            case "网页状态": {
                const r = await getInAppBrowserState();
                if (!r.ok || !r.data) return resultOf(call.name, false, r.error || "读取状态失败", r.error);
                const st = r.data;
                const lines = [
                    "当前网址：" + (st.url || ""),
                    "页面标题：" + (st.title || ""),
                    "能否后退：" + (st.canGoBack ? "是" : "否"),
                    "能否前进：" + (st.canGoForward ? "是" : "否"),
                ];
                if (st.hasPendingFileChooser) lines.push("文件选择器已弹出：请{{user}}选图，选完再继续");
                if (Array.isArray(st.dialogs) && st.dialogs.length > 0) lines.push("最近弹窗：" + st.dialogs.slice(-3).join(" ｜ "));
                return {
                    name: call.name,
                    success: true,
                    data: lines.join("\n"),
                    continueConversation: true,
                    persistToHistory: true,
                    userNotice: "已读取浏览器状态",
                };
            }
            case "关闭浏览器": {
                const r = await closeInAppBrowser();
                return resultOf(call.name, r.ok, r.error || "浏览器已关闭", r.error);
            }
            case "上传文件": {
                const r = await uploadInAppBrowserFile();
                if (!r.ok) return resultOf(call.name, false, r.error || "上传失败", r.error);
                return {
                    name: call.name,
                    success: true,
                    data: "已弹出系统文件选择器：请{{user}}在手机弹出的选择器里选图片（发小红书配图）。选完后用「等待网页」+「网页快照」确认图片已上传。",
                    continueConversation: true,
                    persistToHistory: true,
                    userNotice: "请在弹出的文件选择器里选图片",
                };
            }
            case "等待网页": {
                const ms = Number(args.ms ?? args.timeoutMs ?? 3000);
                const selector = String(args.selector ?? "").trim();
                const wait = await waitInAppBrowser({ ms, selector });
                if (!wait.ok) return resultOf(call.name, false, wait.error || "等待失败", wait.error);
                if (selector) {
                    return {
                        name: call.name,
                        success: true,
                        data: wait.found
                            ? "已等到元素：" + selector
                            : "等待 " + wait.waitedMs + "ms 后元素未出现：" + selector + "，继续用「网页快照」确认当前界面",
                        continueConversation: true,
                        persistToHistory: true,
                        userNotice: wait.found ? "已等到页面元素" : "等待超时，继续确认界面",
                    };
                }
                return {
                    name: call.name,
                    success: true,
                    data: "已等待 " + wait.waitedMs + "ms，可以继续操作",
                    continueConversation: true,
                    persistToHistory: true,
                    userNotice: "等待完成",
                };
            }
            case "网页JS执行": {
                const js = String(args.js ?? "").trim();
                if (!js) {
                    return {
                        name: call.name,
                        success: false,
                        error: "缺少 JS 代码",
                        continueConversation: false,
                        persistToHistory: false,
                        userNotice: "网页JS执行需要 js 参数",
                    };
                }
                const r = await evaluateInAppBrowser(js);
                if (!r.ok) return resultOf(call.name, false, r.error || "JS 执行失败", r.error);
                const text = String(r.data ?? "").slice(0, 1200);
                return {
                    name: call.name,
                    success: true,
                    data: "执行结果：\n" + text,
                    continueConversation: true,
                    persistToHistory: true,
                    userNotice: "JS 已执行",
                };
            }
            default:
                return {
                    name: call.name,
                    success: false,
                    error: "未知的浏览器动作：" + call.name,
                    continueConversation: false,
                    persistToHistory: false,
                    userNotice: "未知的浏览器动作",
                };
        }
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return {
            name: call.name,
            success: false,
            error: message,
            continueConversation: true,
            persistToHistory: true,
            userNotice: "内置浏览器操作失败：" + message,
        };
    }
}

function resultOf(name: string, ok: boolean, okText: string, errText?: string): ToolResult {
    return {
        name,
        success: ok,
        data: ok ? okText : undefined,
        error: ok ? undefined : (errText || "操作失败"),
        continueConversation: true,
        persistToHistory: true,
        userNotice: ok ? okText.slice(0, 60) : (errText || "操作失败"),
    };
}
