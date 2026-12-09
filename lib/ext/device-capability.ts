// 外挂层：手机控制（无障碍自动化）+ 文件与终端。
//
// 这块对应 OP 最核心的那部分能力：真的能看屏幕、真的能点、真的能读写文件、真的能跑命令。
// 安卓壳里已经写好 DeviceControlService / FileBridge / ShellRunner，
// 这里只负责把它们包成角色能看懂、能调用的动作。

import type { InternalCapabilityConfig } from "@/lib/settings-types";
import type { InternalToolDefinition } from "@/lib/internal-capability-storage";

export const PHONE_CONTROL_CAPABILITY_ID = "phone_control";
export const PHONE_FILES_CAPABILITY_ID = "phone_files";

const PHONE_CONTROL_USAGE_GUIDE = [
    "以下是你获取指令的返回结果：",
    "服务：手机控制（这台手机的无障碍自动化）",
    "用途：看真实手机屏幕、点按钮、打字、滑动、开关 App、截图。和小手机界面无关，操作的是整台安卓手机。",
    "",
    "铁律：",
    "1. 第一次用先「查看屏幕」。返回里 package 是当前 App，nodes 是可读到的文字和可点元素。",
    "2. 每做完一步都重新「查看屏幕」，不要凭上一次的记忆连点。界面会变。",
    "3. 能用「按文字点击」就不要用坐标。坐标只在文字点不到时用。",
    "4. bounds 是 \"左,上,右,下\"，要按坐标点就取中心：x=(左+右)/2，y=(上+下)/2。",
    "5. 找不到东西时先「系统按键:back」退回上一层再找，不要乱点。",
    "6. 不擅自付款、不删别人东西、不替你之外的人发消息。对方明确要求才做。",
    "7. 如果返回「手机控制没开」，说明对方还没在系统设置里打开无障碍，先调「打开无障碍设置」，让对方打开后再试。",
    "8. 屏幕上出现「支付 / 付款 / 转账 / 红包 / 充值 / 下单 / 结算」这类字时，必须先有对方的「支付」授权，没授权会被直接拦下。这不是出错，别重试，直接告诉对方去 设置 → 角色能力授权 里打开。",
    "",
    "动作：查看屏幕",
    "描述：读出当前界面的文字、可点元素、输入框和坐标。所有操作的起点。",
    "参数：",
    "  - 数量 (number)：可选，最多读多少个元素，默认 120，范围 5-200",
    "示例：",
    '[执行动作:查看屏幕({})]',
    "",
    "动作：按文字点击",
    "描述：找到屏幕上写着这段文字的元素并点它（会往上找可点的父节点）。",
    "参数：",
    "  - 文字 (string, 必填)：按钮上写的字，可以只写一部分",
    "  - 第几个 (number)：可选，同名的有好几个时用，从 0 开始，默认 0",
    "示例：",
    '[执行动作:按文字点击({"文字":"发送"})]',
    "",
    "动作：按坐标点击",
    "描述：按屏幕坐标点一下。只在文字点不到时用。",
    "参数：",
    "  - x (number, 必填)",
    "  - y (number, 必填)",
    "示例：",
    '[执行动作:按坐标点击({"x":540,"y":1200})]',
    "",
    "动作：长按",
    "描述：在某个位置按住不放。",
    "参数：",
    "  - x (number, 必填)",
    "  - y (number, 必填)",
    "  - 时长 (number)：毫秒，默认 800",
    "示例：",
    '[执行动作:长按({"x":540,"y":1200,"时长":800})]',
    "",
    "动作：滑动",
    "描述：从一点滑到另一点。翻页、下拉刷新都用它。",
    "参数：",
    "  - 起点x (number, 必填)",
    "  - 起点y (number, 必填)",
    "  - 终点x (number, 必填)",
    "  - 终点y (number, 必填)",
    "  - 时长 (number)：毫秒，默认 300；慢一点更容易触发下拉刷新",
    "示例：",
    '[执行动作:滑动({"起点x":540,"起点y":1600,"终点x":540,"终点y":600,"时长":300})]',
    "",
    "动作：输入文字",
    "描述：往当前焦点所在的输入框里写字。先用「按文字点击」或「按坐标点击」点一下输入框。",
    "参数：",
    "  - 内容 (string, 必填)",
    "示例：",
    '[执行动作:输入文字({"内容":"你好"})]',
    "",
    "动作：系统按键",
    "描述：按系统按键。",
    "参数：",
    "  - 按键 (string, 必填)：back（返回）/ home（回桌面）/ recents（最近任务）/ notifications（通知栏）/ quick_settings（下拉菜单）",
    "示例：",
    '[执行动作:系统按键({"按键":"back"})]',
    "",
    "动作：打开应用",
    "描述：按应用名或包名打开一个 App。",
    "参数：",
    "  - 应用 (string, 必填)：应用名（如「小红书」）或包名（如 com.xingin.xhs）",
    "示例：",
    '[执行动作:打开应用({"应用":"小红书"})]',
    "",
    "动作：截图",
    "描述：截当前屏幕，存到手机的「小手机/截图」目录，返回文件路径。",
    "示例：",
    '[执行动作:截图({})]',
    "",
    "动作：当前应用",
    "描述：只问现在最前面是哪个 App，比「查看屏幕」轻。",
    "示例：",
    '[执行动作:当前应用({})]',
    "",
    "动作：打开无障碍设置",
    "描述：跳到系统无障碍设置页。只有在「手机控制没开」时才需要。",
    "示例：",
    '[执行动作:打开无障碍设置({})]',
].join("\n");

const PHONE_FILES_USAGE_GUIDE = [
    "以下是你获取指令的返回结果：",
    "服务：文件与终端（这台手机的硬盘和命令行）",
    "用途：把东西真正存在手机上、翻以前的文件、跑命令做批处理。",
    "",
    "铁律：",
        "1. 相对路径（如 notes/日记.md）存在「小手机」自己的目录，永远能写。",
    "   以 / 开头的绝对路径（如 /sdcard/Download/a.txt）是整台手机的存储，要先有「所有文件访问」权限。",
    "2. 写之前先「列出文件」看一眼，避免覆盖。",
    "3. 要给对方看的文件用「导出文件」，会落到手机「下载/小手机」，对方在文件管理器里能找到。",
    "4.「执行命令」会自动挑通道：Shizuku 授权后按 shell 用户跑，am/pm/input/settings/wm/screencap 这些系统命令都能用；没授权就退回 App 自己的权限，只能 ls/cat/find/date 这类。结果第一行会写「通道：Shizuku（系统权限）」或「通道：App 权限」。",
    "5. 要跑 python3、apt、pip、node、ffmpeg、git，或者要装包、起服务，用「Linux 终端」——那是内置的 Ubuntu 24.04，root，全在本机跑，不经过云端。",
    "6.「Linux 终端」第一次用会安装 2-3 分钟（解压 rootfs）。这期间会返回「正在安装」，不是出错，等一会儿再试同一条命令。",
    "7. 命令都有超时：执行命令默认 30 秒（最长 300 秒），Linux 默认 60 秒（最长 300 秒）。长任务用 nohup 扔后台，别跑死循环。",
    "8. 删文件、导出、读写 / 开头的整台手机路径、执行命令，都要先有对方的授权（设置 → 角色能力授权 → 文件 / 外部App）。被拦下不是出错，别反复重试，直接告诉对方去哪开。",
    "9. 安卓的应用私有目录（/data/data/…、/data/user/0/…）读不到——Shizuku 的 shell 用户也没这个权限，只有 root 能读；不要反复试、也不要换命令硬撞，直接跟对方说明。要读写小手机自己的文件，用相对路径（它在 /sdcard/Android/data/app.floatphone.shell/files/小手机）。",
    "",
    "动作：文件位置",
    "描述：告诉你根目录到底在手机哪个路径。",
    "示例：",
    '[执行动作:文件位置({})]',
    "",
    "动作：列出文件",
    "描述：列一个目录里有什么。",
    "参数：",
    "  - 路径 (string)：可选，默认根目录",
    "示例：",
    '[执行动作:列出文件({"路径":"notes"})]',
    "",
    "动作：读取文件",
    "描述：读文本文件内容（最多 20 万字符）。",
    "参数：",
    "  - 路径 (string, 必填)",
    "示例：",
    '[执行动作:读取文件({"路径":"notes/今天.md"})]',
    "",
    "动作：写入文件",
    "描述：写文本文件，目录不存在会自动建。",
    "参数：",
    "  - 路径 (string, 必填)",
    "  - 内容 (string, 必填)：最多 200 万字符",
    "示例：",
    '[执行动作:写入文件({"路径":"notes/今天.md","内容":"..."})]',
    "",
    "动作：删除文件",
    "描述：删文件或整个子目录。删之前先确认。",
    "参数：",
    "  - 路径 (string, 必填)",
    "示例：",
    '[执行动作:删除文件({"路径":"notes/旧.md"})]',
    "",
    "动作：导出文件",
    "描述：把内容写到手机「下载/小手机」目录，对方能用文件管理器拿到。",
    "参数：",
    "  - 文件名 (string, 必填)",
    "  - 内容 (string, 必填)",
    "示例：",
    '[执行动作:导出文件({"文件名":"给雪的信.txt","内容":"..."})]',
    "",
    "动作：执行命令",
    "描述：在当前手机上跑一条 sh 命令，返回退出码和输出。",
    "参数：",
    "  - 命令 (string, 必填)",
    "  - 超时 (number)：毫秒，默认 15000，最大 120000",
    "示例：",
    '[执行动作:执行命令({"命令":"ls -la"})]',
    "",
    "动作：Linux 终端",
    "描述：在内置 Ubuntu 24.04（root）里跑命令。python3、apt、pip、node、npm、git、ffmpeg 都能用；/sdcard 和 /storage/emulated/0 已挂载，能直接读写手机文件。第一次用会自动安装 Ubuntu（2-3 分钟）。",
    "参数：",
    "  - 命令 (string, 必填)：要跑的 shell 命令，支持多行",
    "  - 超时 (number)：毫秒，默认 60000，最大 300000",
    "示例：",
    '[执行动作:Linux 终端({"命令":"python3 --version && uname -a"})]',
    '[执行动作:Linux 终端({"命令":"apt-get update && apt-get install -y ffmpeg"})]',
    '[执行动作:Linux 终端({"命令":"cd /sdcard/Download && ls -la"})]',
    "",
    "动作：写程序并运行",
    "描述：把代码真正保存到手机「程序」目录并立刻运行。支持 sh（Shell 脚本）、js（JavaScript，手机本地沙箱）、py（Python，跑在内置 Ubuntu 里）。不是只写文件，是写完马上执行并返回结果。",
    "参数：",
    "  - 文件名 (string)：保存名，如 hello.sh、计算.js、爬虫.py；不写扩展名会按语言自动补",
    "  - 代码 (string, 必填)：完整可运行的脚本内容",
    "  - 语言 (string)：sh、js 或 py；不填就按扩展名判断",
    "  - 参数 (string)：可选，传给脚本的命令行参数",
    "  - 输入 (object)：可选，传给 js 的 input 数据",
    "  - 超时 (number)：毫秒，默认 15000，最大 120000",
    "示例：",
    '[执行动作:写程序并运行({"文件名":"hello.sh","语言":"sh","代码":"echo 你好"})]',
    '[执行动作:写程序并运行({"文件名":"计算.js","语言":"js","代码":"const nums = input.nums; return nums.reduce((a,b)=>a+b,0);","输入":{"nums":[1,2,3]}})]',
    '[执行动作:写程序并运行({"文件名":"时间.py","语言":"py","代码":"import datetime\nprint(datetime.datetime.now())"})]',
    "动作：存储权限状态",
    "描述：查有没有「所有文件访问」权限。有权限才能用 / 开头的绝对路径读写整台手机。",
    "示例：",
    '[执行动作:存储权限状态({})]',
    "",
    "动作：申请存储权限",
    "描述：跳到系统「所有文件访问」授权页。对方打开后，就能读写 /sdcard 下的任意文件（下载、Documents、相册）。",
    "示例：",
    '[执行动作:申请存储权限({})]',
].join("\n");

const CONTROL_SUBTOOLS: InternalToolDefinition[] = [
    {
        name: "查看屏幕",
        description: "读出当前界面的文字、可点元素、输入框和坐标。所有操作的起点。",
        parameterSchema: JSON.stringify({
            type: "object",
            properties: { 数量: { type: "number", description: "最多读多少个元素，默认 120" } },
        }),
    },
    {
        name: "按文字点击",
        description: "找到屏幕上写着这段文字的元素并点击。",
        parameterSchema: JSON.stringify({
            type: "object",
            properties: {
                文字: { type: "string", description: "按钮上的文字，可以只写一部分" },
                第几个: { type: "number", description: "同名的有多个时用，从 0 开始" },
            },
            required: ["文字"],
        }),
    },
    {
        name: "按坐标点击",
        description: "按屏幕坐标点击一下。文字点不到时再用。",
        parameterSchema: JSON.stringify({
            type: "object",
            properties: { x: { type: "number" }, y: { type: "number" } },
            required: ["x", "y"],
        }),
    },
    {
        name: "长按",
        description: "在某个坐标按住不放。",
        parameterSchema: JSON.stringify({
            type: "object",
            properties: {
                x: { type: "number" },
                y: { type: "number" },
                时长: { type: "number", description: "毫秒，默认 800" },
            },
            required: ["x", "y"],
        }),
    },
    {
        name: "滑动",
        description: "从一点滑到另一点，用于翻页、下拉刷新。",
        parameterSchema: JSON.stringify({
            type: "object",
            properties: {
                起点x: { type: "number" },
                起点y: { type: "number" },
                终点x: { type: "number" },
                终点y: { type: "number" },
                时长: { type: "number", description: "毫秒，默认 300" },
            },
            required: ["起点x", "起点y", "终点x", "终点y"],
        }),
    },
    {
        name: "输入文字",
        description: "往当前焦点所在的输入框写字。先点一下输入框。",
        parameterSchema: JSON.stringify({
            type: "object",
            properties: { 内容: { type: "string" } },
            required: ["内容"],
        }),
    },
    {
        name: "系统按键",
        description: "按系统按键：back / home / recents / notifications / quick_settings。",
        parameterSchema: JSON.stringify({
            type: "object",
            properties: { 按键: { type: "string" } },
            required: ["按键"],
        }),
    },
    {
        name: "打开应用",
        description: "按应用名或包名打开一个 App。",
        parameterSchema: JSON.stringify({
            type: "object",
            properties: { 应用: { type: "string" } },
            required: ["应用"],
        }),
    },
    {
        name: "截图",
        description: "截当前屏幕并存到手机「小手机/截图」，返回路径。",
        parameterSchema: JSON.stringify({ type: "object", properties: {} }),
    },
    {
        name: "当前应用",
        description: "只问当前最前面是哪个 App。",
        parameterSchema: JSON.stringify({ type: "object", properties: {} }),
    },
    {
        name: "打开无障碍设置",
        description: "跳到系统无障碍设置页，用于打开「小手机·手机控制」。",
        parameterSchema: JSON.stringify({ type: "object", properties: {} }),
    },
];

const FILES_SUBTOOLS: InternalToolDefinition[] = [
    {
        name: "文件位置",
        description: "根目录在手机上的绝对路径。",
        parameterSchema: JSON.stringify({ type: "object", properties: {} }),
    },
    {
        name: "列出文件",
        description: "列目录内容。",
        parameterSchema: JSON.stringify({
            type: "object",
            properties: { 路径: { type: "string", description: "相对路径，默认根目录" } },
        }),
    },
    {
        name: "读取文件",
        description: "读文本文件。",
        parameterSchema: JSON.stringify({
            type: "object",
            properties: { 路径: { type: "string" } },
            required: ["路径"],
        }),
    },
    {
        name: "写入文件",
        description: "写文本文件，目录不存在会自动创建。",
        parameterSchema: JSON.stringify({
            type: "object",
            properties: { 路径: { type: "string" }, 内容: { type: "string" } },
            required: ["路径", "内容"],
        }),
    },
    {
        name: "删除文件",
        description: "删文件或整个子目录。",
        parameterSchema: JSON.stringify({
            type: "object",
            properties: { 路径: { type: "string" } },
            required: ["路径"],
        }),
    },
    {
        name: "导出文件",
        description: "写到手机「下载/小手机」，用户在文件管理器里能看到。",
        parameterSchema: JSON.stringify({
            type: "object",
            properties: { 文件名: { type: "string" }, 内容: { type: "string" } },
            required: ["文件名", "内容"],
        }),
    },
    {
        name: "存储权限状态",
        description: "查有没有「所有文件访问」权限（有权限才能用绝对路径读写整台手机）。",
        parameterSchema: JSON.stringify({ type: "object", properties: {} }),
    },
    {
        name: "申请存储权限",
        description: "跳到系统「所有文件访问」授权页。",
        parameterSchema: JSON.stringify({ type: "object", properties: {} }),
    },
    {
        name: "执行命令",
        description: "跑一条 sh 命令，返回退出码和输出。有 Shizuku 授权时是系统级 shell（am/pm/input/settings 可用），没有就只用 App 自己的权限。注意：/data/data、/data/user/0 这类应用私有目录任何非 root 通道都读不到，别在那里反复试。",
        parameterSchema: JSON.stringify({
            type: "object",
            properties: {
                命令: { type: "string" },
                超时: { type: "number", description: "毫秒，默认 30000，最大 300000" },
            },
            required: ["命令"],
        }),
    },
    {
        name: "Linux 终端",
        description: "在内置 Ubuntu 24.04（root）里跑命令：python3、apt、pip、node、npm、git、ffmpeg 等；/sdcard 已挂载。第一次用会自动安装 2-3 分钟。",
        parameterSchema: JSON.stringify({
            type: "object",
            properties: {
                命令: { type: "string" },
                超时: { type: "number", description: "毫秒，默认 60000，最大 300000" },
            },
            required: ["命令"],
        }),
    },
    {
        name: "写程序并运行",
        description: "把代码保存到手机「程序」目录并立刻运行。支持 sh、js、py 三种脚本，返回保存路径、退出码和输出。",
        parameterSchema: JSON.stringify({
            type: "object",
            properties: {
                文件名: { type: "string", description: "保存名，如 hello.sh、计算.js、爬虫.py" },
                代码: { type: "string", description: "完整可运行的脚本内容" },
                语言: { type: "string", enum: ["sh", "js", "py"], description: "sh、js 或 py；不填按扩展名判断" },
                参数: { type: "string", description: "可选，传给 sh 脚本的命令行参数" },
                输入: { type: "object", description: "可选，传给 js 的 input 数据" },
                超时: { type: "number", description: "毫秒，默认 15000，最大 120000" },
            },
            required: ["代码"],
        }),
    },
];

export const PHONE_CONTROL_CAPABILITY: InternalCapabilityConfig = {
    id: PHONE_CONTROL_CAPABILITY_ID,
    name: "手机控制",
    description: "真正操作这台安卓手机：读屏幕、按文字/坐标点击、滑动、长按、打字、系统按键、打开任意 App、截图。需要对方在系统设置里打开无障碍服务。",
    enabled: true,
    mode: "auto",
    createdAt: 0,
    updatedAt: 0,
};

export const PHONE_FILES_CAPABILITY: InternalCapabilityConfig = {
    id: PHONE_FILES_CAPABILITY_ID,
    name: "文件与终端",
    description: "在手机上真正存文件、读旧文件、导出到下载目录，跑 sh 命令，以及内置 Ubuntu（python3 / apt / node / ffmpeg，全在本机跑）。写程序并运行支持 sh、js、py。对方说写程序、写代码、跑脚本、装环境时，展开本说明；跑 python / 装包 / 起服务用「Linux 终端」，写 .py 用「写程序并运行」。",
    enabled: true,
    mode: "auto",
    createdAt: 0,
    updatedAt: 0,
};

export function getPhoneControlToolDefinition(capability: InternalCapabilityConfig): InternalToolDefinition | null {
    if (capability.id !== PHONE_CONTROL_CAPABILITY_ID) return null;
    return {
        name: capability.name,
        description: capability.description,
        parameterSchema: "{}",
        usageGuide: PHONE_CONTROL_USAGE_GUIDE,
    };
}

export function getPhoneFilesToolDefinition(capability: InternalCapabilityConfig): InternalToolDefinition | null {
    if (capability.id !== PHONE_FILES_CAPABILITY_ID) return null;
    return {
        name: capability.name,
        description: capability.description,
        parameterSchema: "{}",
        usageGuide: PHONE_FILES_USAGE_GUIDE,
    };
}

export function findPhoneControlSubTool(name: string): InternalToolDefinition | null {
    return CONTROL_SUBTOOLS.find(tool => tool.name === name) ?? null;
}

export function findPhoneFilesSubTool(name: string): InternalToolDefinition | null {
    return FILES_SUBTOOLS.find(tool => tool.name === name) ?? null;
}

export function getPhoneControlSubTools(): InternalToolDefinition[] {
    return CONTROL_SUBTOOLS;
}

export function getPhoneFilesSubTools(): InternalToolDefinition[] {
    return FILES_SUBTOOLS;
}