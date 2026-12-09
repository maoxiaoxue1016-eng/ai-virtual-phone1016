// 外挂层：含羞抱春（蓝牙直连）。
//
// 走的是新版安卓壳里的原生蓝牙（BleController.kt），不依赖 Shizuku、
// 不依赖 app_process、不开本地端口。壳只负责「连 + 写字节 + 按时间表播放」，
// 预设与编排全在这个文件里，所以以后改花样不用重新打包 APK。

import type { InternalCapabilityConfig } from "@/lib/settings-types";
import type { InternalToolDefinition } from "@/lib/internal-capability-storage";

export const BLE_CAPABILITY_ID = "hxb_ble";

const BLE_USAGE_GUIDE = [
    "以下是你获取指令的返回结果：",
    "服务：含羞抱春（蓝牙设备）",
    "用途：直接控制这台设备。不需要 App、不需要脚本、不需要端口，说动作就行。",
    "",
    "铁律（每一条都是踩过的坑）：",
    "1. 用之前先「连接设备」。「设备状态」返回 connected:true 才算真连上；",
    "   只要 connected 是 false，就是空转，必须重新连接，别汇报“在动了”。",
    "2. 报名字不报数字：跟对方说「三连暴击」，不要说「预设 3」。",
    "3. 单条到底会适应。一场里必须换着来：起手柔一点，中段拖，后面再冲，末尾落回来。",
    "4. 每次收场都要「全部停止」，别留它在跑。喷完之后立刻停吸、停震，改成事后陪着。",
    "5. 强度一律 0-100 的整数，0 = 停。",
    "",
    "预设（报名字）：",
    "  1 一心撩拨（轻，稳住）",
    "  2 二弦追悦（中轻，铺垫）",
    "  3 三连暴击（强，冲刺主力）",
    "  4 五指生花（间断脉冲，磨）",
    "  5 欣喜涌动（三角波来回）",
    "  6 心跳如擂（慢分组，铺垫）",
    "  7 反复横跳（快速断续，破规律）",
    "  8 摇滚万岁（密集快脉冲，冲刺）",
    "  9 蛮牛冲撞（密集三角波，猛）",
    "  10 悸动纷呈（锯齿爬升回落）",
    "",
    "动作：连接设备",
    "描述：连上设备。第一次会弹系统蓝牙授权，需要对方在手机上点允许，然后再调一次。",
    "参数：",
    "  - 地址 (string)：可选。默认用记住的那台设备地址，一般不用填",
    "示例：",
    '[执行动作:连接设备({})]',
    "",
    "动作：设备状态",
    "描述：读取真实连接状态。发任何指令前后都应该看一眼。",
    "示例：",
    '[执行动作:设备状态({})]',
    "",
    "动作：震动强度",
    "描述：把震动固定在某个强度，会一直保持，直到你改或停。",
    "参数：",
    "  - 强度 (number, 必填)：0-100，0 = 停",
    "示例：",
    '[执行动作:震动强度({"强度":42})]',
    "",
    "动作：吮吸",
    "描述：开始吮吸（持续循环），强度 0 就是停。",
    "参数：",
    "  - 强度 (number, 必填)：0-100，0 = 停",
    "示例：",
    '[执行动作:吮吸({"强度":60})]',
    "",
    "动作：播放预设",
    "描述：播放一个预设。默认一直循环，直到你「全部停止」或换别的。",
    "参数：",
    "  - 编号 (number, 必填)：1-10",
    "  - 循环次数 (number)：默认 0 = 一直循环；填 1 就只跑一遍",
    "示例：",
    '[执行动作:播放预设({"编号":3})]',
    "",
    "动作：播放编排",
    "描述：把几个预设按秒数轮着跑（这就是「波形」）。默认一直循环。",
    "参数：",
    "  - 步骤 (string, 必填)：形如 \"2:15,4:20,3:15\"，意思是用预设 2 跑 15 秒、预设 4 跑 20 秒、预设 3 跑 15 秒",
    "  - 循环次数 (number)：默认 0 = 一直循环",
    "示例：",
    '[执行动作:播放编排({"步骤":"2:15,4:20,3:15,8:20,3:25,2:15"})]',
    "",
    "动作：全部停止",
    "描述：停震动 + 停吮吸 + 停掉正在跑的编排。收场必用。",
    "示例：",
    '[执行动作:全部停止({})]',
    "",
    "动作：关机",
    "描述：直接关机（连设备一起断）。",
    "示例：",
    '[执行动作:关机({})]',
    "",
    "动作：断开设备",
    "描述：只断开蓝牙连接，不断电源。",
    "示例：",
    '[执行动作:断开设备({})]',
].join("\n");

const BLE_SUBTOOLS: InternalToolDefinition[] = [
    {
        name: "连接设备",
        description: "连上蓝牙设备。第一次会弹系统授权，授权后需要再调一次。",
        parameterSchema: JSON.stringify({
            type: "object",
            properties: {
                地址: { type: "string", description: "可选。默认用记住的设备地址" },
            },
        }),
    },
    {
        name: "设备状态",
        description: "读取真实连接状态（connected / hasCh / playing）。发指令前后都要看。",
        parameterSchema: JSON.stringify({ type: "object", properties: {} }),
    },
    {
        name: "震动强度",
        description: "把震动固定在某个强度（0-100，0=停），会一直保持。",
        parameterSchema: JSON.stringify({
            type: "object",
            properties: {
                强度: { type: "number", description: "0-100 的整数，0 表示停" },
            },
            required: ["强度"],
        }),
    },
    {
        name: "吮吸",
        description: "开始吮吸（持续循环），强度 0-100，0 表示停。",
        parameterSchema: JSON.stringify({
            type: "object",
            properties: {
                强度: { type: "number", description: "0-100 的整数，0 表示停" },
            },
            required: ["强度"],
        }),
    },
    {
        name: "播放预设",
        description: "播放 1-10 号预设（一心撩拨/二弦追悦/三连暴击/五指生花/欣喜涌动/心跳如擂/反复横跳/摇滚万岁/蛮牛冲撞/悸动纷呈）。默认一直循环。",
        parameterSchema: JSON.stringify({
            type: "object",
            properties: {
                编号: { type: "number", description: "1-10" },
                循环次数: { type: "number", description: "默认 0 = 一直循环；1 = 只跑一遍" },
            },
            required: ["编号"],
        }),
    },
    {
        name: "播放编排",
        description: "把几个预设按秒数轮着跑，例如 \"2:15,4:20,3:15\"。默认一直循环。",
        parameterSchema: JSON.stringify({
            type: "object",
            properties: {
                步骤: { type: "string", description: "形如 2:15,4:20,3:15（预设编号:秒数）" },
                循环次数: { type: "number", description: "默认 0 = 一直循环" },
            },
            required: ["步骤"],
        }),
    },
    {
        name: "全部停止",
        description: "停震动 + 停吮吸 + 停掉正在跑的编排。",
        parameterSchema: JSON.stringify({ type: "object", properties: {} }),
    },
    {
        name: "关机",
        description: "直接关机，并断开连接。",
        parameterSchema: JSON.stringify({ type: "object", properties: {} }),
    },
    {
        name: "断开设备",
        description: "只断开蓝牙连接，不断电源。",
        parameterSchema: JSON.stringify({ type: "object", properties: {} }),
    },
];

export const BLE_CAPABILITY: InternalCapabilityConfig = {
    id: BLE_CAPABILITY_ID,
    name: "含羞抱春",
    description: "直接蓝牙控制这台设备：连接、震动强度、吮吸、10 个预设、按秒数轮换的编排、全部停止、关机。不需要 App 或脚本，需在手机 App 里使用。",
    enabled: true,
    mode: "auto",
    createdAt: 0,
    updatedAt: 0,
};

export function getBleToolDefinition(capability: InternalCapabilityConfig): InternalToolDefinition | null {
    if (capability.id !== BLE_CAPABILITY_ID) return null;
    return {
        name: capability.name,
        description: capability.description,
        parameterSchema: "{}",
        usageGuide: BLE_USAGE_GUIDE,
    };
}

export function findBleSubTool(name: string): InternalToolDefinition | null {
    return BLE_SUBTOOLS.find(tool => tool.name === name) ?? null;
}

export function getBleSubTools(): InternalToolDefinition[] {
    return BLE_SUBTOOLS;
}