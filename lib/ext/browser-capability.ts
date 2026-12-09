// 外挂层：内置浏览器（角色自己逛/搜/发小红书的那套工具）的能力定义。
//
// 作者新版删掉了这部分，这里按旧版原样保留，并通过 internal-capability-storage
// 里的三个小钩子接回能力注册表。作者更新时不用动这个文件。

import type { InternalCapabilityConfig } from "@/lib/settings-types";
import type { InternalToolDefinition } from "@/lib/internal-capability-storage";

export const INAPP_BROWSER_CAPABILITY_ID = "inapp_browser";
const INAPP_BROWSER_USAGE_GUIDE = [
    "以下是你获取指令的返回结果：",
    "服务：内置浏览器（你的专属浏览器）",
    "用途：在手机 App 里打开真实网页（小红书等），读取页面、点击、输入、滚动、截图，像真人一样操作。逛/搜/评论/发布小红书都用它，不再依赖电脑桥。",
    "",
    "重要说明：",
    "- 必须用下面的动作名，不要输出“内置浏览器”本身。",
    "- 打开后{{user}}能在手机上实时看到浏览器画面。",
    "- 首次用小红书网页版需要{{user}}在浏览器里登录一次（扫码或账号密码），之后自动保持登录。",
    "- 发评论、发笔记等对外发布动作，操作前必须先跟{{user}}确认。",
    "- 在网页版（浏览器打开网站）没有这个能力，必须用最新 APK。",
    "",
    "动作：打开网页",
    "描述：打开内置浏览器并加载网址。已打开时直接跳转新网址。",
    "参数：",
    "  - url (string, 必填)：要打开的网址，如 https://www.xiaohongshu.com",
    "示例：",
    '[执行动作:打开网页({"url":"https://www.xiaohongshu.com"})]',
    "",
    "动作：网页快照",
    "描述：读取当前网页的可操作元素列表（带编号 ref、文字、类型、坐标）。每个操作前先快照确认界面。",
    "示例：",
    '[执行动作:网页快照({})]',
    "",
    "动作：点击网页",
    "描述：按快照里的 ref 点击网页元素（按钮/链接/输入框）。",
    "参数：",
    "  - ref (string, 必填)：快照里的元素编号，如 r1",
    "示例：",
    '[执行动作:点击网页({"ref":"r12"})]',
    "",
    "动作：输入到网页",
    "描述：向网页输入框输入文字。先「点击网页」点中输入框，再输入；输入后点页面上的搜索/发送/发布按钮。",
    "参数：",
    "  - ref (string, 必填)：输入框编号",
    "  - text (string, 必填)：要输入的内容",
    "示例：",
    '[执行动作:输入到网页({"ref":"r5","text":"奶油蛋糕"})]',
    "",
    "动作：滚动网页",
    "描述：滚动页面。浏览列表/评论区用 down，回顶部用 up。",
    "参数：",
    "  - direction (string)：up/down/left/right",
    "示例：",
    '[执行动作:滚动网页({"direction":"down"})]',
    "",
    "动作：网页返回 / 网页前进",
    "描述：浏览器后退/前进一页。",
    "示例：",
    '[执行动作:网页返回({})]',
    '[执行动作:网页前进({})]',
    "",
    "动作：网页截图",
    "描述：截取浏览器当前画面给{{user}}看，也帮你确认图片/布局。",
    "示例：",
    '[执行动作:网页截图({})]',
    "",
    "动作：网页状态",
    "描述：读取当前网址、标题、能否前进后退。",
    "示例：",
    '[执行动作:网页状态({})]',
    "",
    "动作：关闭浏览器",
    "描述：关掉浏览器回到聊天。",
    "示例：",
    '[执行动作:关闭浏览器({})]',
    "",
    "动作：上传文件",
    "描述：让浏览器弹出系统文件选择器，选择图片/文件（发小红书配图时用）。点「网页快照」里的文件上传框（type=file）也会弹出选择器。",
    "示例：",
    '[执行动作:上传文件({})]',
    "",
    "动作：等待网页",
    "描述：等待页面加载/跳转完成，或等某个元素出现后再继续操作。点击后没反应、内容还没加载出来时用。",
    "参数：",
    "  - ms (number, 可选)：最多等多少毫秒，默认 3000，最大 30000",
    "  - selector (string, 可选)：要等待出现的 CSS 选择器，如 .search-input",
    "示例：",
    '[执行动作:等待网页({"ms":5000})]',
    "",
    "动作：网页JS执行",
    "描述：在网页里执行一段 JavaScript 并返回结果（谨慎使用；常规操作优先用快照/点击/输入/滚动）。",
    "参数：",
    "  - js (string, 必填)：要执行的 JS 代码",
    "示例：",
    '[执行动作:网页JS执行({"js":"document.title"})]',
    "",
    "小红书发布流程（示例）：",
    "1. 打开网页({\"url\":\"https://www.xiaohongshu.com\"}) → 网页快照确认已登录",
    "2. 未登录：请{{user}}在浏览器里登录；页面弹窗（登录确认等）会由浏览器自动处理，「网页状态」可看到弹窗记录",
    "3. 发布：点页面上的“发布/＋” → 选图文 → 网页快照 → 点击标题框 → 输入到网页 → 点击正文框 → 输入到网页",
    "4. 配图：「上传文件」弹出系统文件选择器，请{{user}}选图片（或点快照里的文件上传框，也会弹出选择器）；选完用「等待网页」+「网页快照」确认图片已上传",
    "5. 每步操作后必要时用「等待网页」等页面加载，再用「网页快照」确认界面",
    "6. 发布前必须先把内容和标题告诉{{user}}并得到确认；发布后「等待网页」确认发布成功",
].join("\n");

const INAPP_BROWSER_SUBTOOLS: InternalToolDefinition[] = [
    {
        name: "打开网页",
        description: "打开内置浏览器并加载网址（已打开时跳转新网址）。逛/搜/发小红书等真实网页操作的第一步。",
        parameterSchema: JSON.stringify({
            type: "object",
            properties: {
                url: { type: "string", description: "要打开的网址，如 https://www.xiaohongshu.com" },
            },
            required: ["url"],
        }),
    },
    {
        name: "网页快照",
        description: "读取内置浏览器当前网页的可操作元素列表（ref 编号、文字、类型、坐标），是每个网页操作前确认界面的第一步。",
        parameterSchema: JSON.stringify({ type: "object", properties: {} }),
    },
    {
        name: "点击网页",
        description: "按网页快照里的 ref 点击网页元素（按钮/链接/输入框）。",
        parameterSchema: JSON.stringify({
            type: "object",
            properties: {
                ref: { type: "string", description: "网页快照返回的元素编号，如 r1" },
            },
            required: ["ref"],
        }),
    },
    {
        name: "输入到网页",
        description: "向网页输入框输入文字。先「点击网页」点中输入框，再输入。",
        parameterSchema: JSON.stringify({
            type: "object",
            properties: {
                ref: { type: "string", description: "输入框编号" },
                text: { type: "string", description: "要输入的内容" },
            },
            required: ["ref", "text"],
        }),
    },
    {
        name: "滚动网页",
        description: "滚动内置浏览器当前页面：down 往下滑看更多，up 回顶部，left/right 左右。",
        parameterSchema: JSON.stringify({
            type: "object",
            properties: {
                direction: { type: "string", description: "up/down/left/right", enum: ["up", "down", "left", "right"] },
            },
            required: ["direction"],
        }),
    },
    {
        name: "网页返回",
        description: "内置浏览器后退一页。",
        parameterSchema: JSON.stringify({ type: "object", properties: {} }),
    },
    {
        name: "网页前进",
        description: "内置浏览器前进一页。",
        parameterSchema: JSON.stringify({ type: "object", properties: {} }),
    },
    {
        name: "网页截图",
        description: "截取内置浏览器当前画面，显示给{{user}}看，也帮你确认图片/布局。",
        parameterSchema: JSON.stringify({ type: "object", properties: {} }),
    },
    {
        name: "网页状态",
        description: "读取内置浏览器当前网址、标题、能否前进后退。",
        parameterSchema: JSON.stringify({ type: "object", properties: {} }),
    },
    {
        name: "关闭浏览器",
        description: "关闭内置浏览器，回到聊天界面。",
        parameterSchema: JSON.stringify({ type: "object", properties: {} }),
    },
    {
        name: "上传文件",
        description: "让内置浏览器弹出系统文件选择器，选择图片/文件（发小红书配图时用）。也可直接在「网页快照」里点文件上传框（type=file），同样会弹出选择器。选完图片后用「等待网页」+「网页快照」确认图片已上传。",
        parameterSchema: JSON.stringify({ type: "object", properties: {} }),
    },
    {
        name: "等待网页",
        description: "等待内置浏览器页面加载/跳转完成，或等某个 CSS 选择器元素出现（传 selector），然后再「网页快照」继续操作。点击后没反应、内容没加载出来、登录跳转中时使用。",
        parameterSchema: JSON.stringify({
            type: "object",
            properties: {
                ms: { type: "number", description: "最多等多少毫秒，默认 3000，最大 30000" },
                selector: { type: "string", description: "可选：要等待出现的 CSS 选择器，如 .search-input" },
            },
        }),
    },
    {
        name: "网页JS执行",
        description: "在内置浏览器当前网页里执行一段 JavaScript 并返回结果（谨慎使用；常规操作优先用网页快照/点击网页/输入到网页/滚动网页）。",
        parameterSchema: JSON.stringify({
            type: "object",
            properties: {
                js: { type: "string", description: "要执行的 JavaScript 代码" },
            },
            required: ["js"],
        }),
    },
];
export const INAPP_BROWSER_CAPABILITY: InternalCapabilityConfig = {
    id: INAPP_BROWSER_CAPABILITY_ID,
    name: "内置浏览器",
    description: "你专属的浏览器（需在手机 App 里）：可以在手机里打开小红书等真实网页，读取页面内容、点击、输入、滚动、截图、上传图片、等待页面，像真人一样逛/搜/发笔记。打开后{{user}}能实时看到浏览器画面。网页版（浏览器打开网站）没有此能力。",
    enabled: true,
    mode: "auto",
    createdAt: 0,
    updatedAt: 0,
};

export function getInAppBrowserToolDefinition(capability: InternalCapabilityConfig): InternalToolDefinition | null {
    if (capability.id !== INAPP_BROWSER_CAPABILITY_ID) return null;
    return {
        name: capability.name,
        description: capability.description,
        parameterSchema: "{}",
        usageGuide: INAPP_BROWSER_USAGE_GUIDE,
    };
}

export function findInAppBrowserSubTool(name: string): InternalToolDefinition | null {
    return INAPP_BROWSER_SUBTOOLS.find(tool => tool.name === name) ?? null;
}

export function getInAppBrowserSubTools(): InternalToolDefinition[] {
    return INAPP_BROWSER_SUBTOOLS;
}