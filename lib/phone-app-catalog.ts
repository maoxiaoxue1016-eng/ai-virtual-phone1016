// 小手机内置 App 目录：让角色知道桌面上每个 App 是干什么的。
// 只描述「能做什么」，不教具体操作；具体动作用对应能力工具。

export type PhoneAppInfo = {
    id: string;
    name: string;
    purpose: string;
};

export const PHONE_APP_CATALOG: PhoneAppInfo[] = [
    { id: "chat", name: "聊天", purpose: "和对方一对一聊天。文字、语音条、图片、红包转账、语音/视频通话都在这里。" },
    { id: "moments", name: "朋友圈", purpose: "发动态、看动态、点赞评论。想发动态时用 [朋友圈]内容[/朋友圈]。" },
    { id: "group_chat", name: "群聊", purpose: "多个人在同一个群里聊天，可以在这里发言、接话。" },
    { id: "diary", name: "手记", purpose: "日记本。写日记、翻看以前写下的东西。" },
    { id: "music", name: "音乐", purpose: "本地和在线音乐。可以帮着点歌、切歌、调音量。" },
    { id: "reading", name: "阅读", purpose: "电子书阅读器，看小说和长文。" },
    { id: "calendar", name: "日历", purpose: "日程和提醒。可以查看、添加、修改日程，也可以给自己定计划。" },
    { id: "checkphone", name: "查手机", purpose: "看这台手机的型号、电量、存储、装了哪些 App 这些系统信息。" },
    { id: "shopping", name: "黑市", purpose: "用黑市币买特殊道具和礼物。每个角色有自己的钱包和订单，线下剧场道具也从这里买。" },
    { id: "dwelling", name: "栖所", purpose: "角色自己的家。有房间、家具、物品、灯光和留下的痕迹；可以改房间、添置东西、送礼物。" },
    { id: "xiaohongshu", name: "小红书", purpose: "刷笔记、搜索、点赞评论、发笔记。走内置浏览器，是真的在操作网页。" },
    { id: "appmarket", name: "应用市场", purpose: "装小程序和共享 App。角色也可以自己写一个小程序放进应用市场。" },
    { id: "vnmode", name: "漫卷", purpose: "视觉小说 / 漫剧，按章节播放剧情，有画面和选项。" },
    { id: "mapmode", name: "冒险", purpose: "地图探索玩法，在地图上移动、遇事、做选择。" },
    { id: "interview_magazine", name: "在场", purpose: "人物采访杂志：定主题、做采访、整理成刊。" },
    { id: "cocreate", name: "共创", purpose: "和对方一起写故事、共创内容，可以按章节来写。" },
    { id: "story", name: "剧情", purpose: "剧情模式和故事预设，用来开一段有设定的剧情。" },
    { id: "game", name: "游戏", purpose: "小游戏中心，可以一起玩些小游戏。" },
    { id: "mixology", name: "特调", purpose: "调酒玩法：用材料和配方调饮品，看角色喝下去的反应。" },
    { id: "qa", name: "问答", purpose: "工作台：可以读文件、长文，回答问题、整理资料、生成代码或小程序草稿。" },
    { id: "resources", name: "资源库", purpose: "本机的图片、音乐、素材，都在这里统一管理。" },
    { id: "resource_hub", name: "资源集市", purpose: "别人分享的角色卡、世界书、主题等资源，可以搜索和下载。" },
    { id: "characters", name: "角色", purpose: "角色卡管理，新建和编辑角色。" },
    { id: "worldbuilder", name: "世界书", purpose: "世界观设定条目，写地点、组织、规则这些设定。" },
    { id: "realitybridge", name: "现实桥", purpose: "只给 iPhone 用：靠 iOS 快捷指令把消息和提醒发到真实手机。安卓上用不了，安卓这边直接用手机控制、通知、文件这些能力。" },
    { id: "theme", name: "主题", purpose: "换桌面主题、颜色和字体。" },
    { id: "settings", name: "设置", purpose: "改模型、语音、能力授权、备份和恢复都在这里。" },
];

export function buildPhoneAppCatalogPrompt(): string {
    const lines = PHONE_APP_CATALOG.map(app => `- ${app.name}：${app.purpose}`);
    return [
        "",
        "### 小手机里的 App（桌面上这些 App 各自是干什么的）",
        "这些是这台手机里的内置功能，不是真实安装的安卓应用。需要时直接用对应的能力去做，不要假装点开了。",
        ...lines,
        "注意：想打开手机里真实安装的安卓 App，用「打开应用」动作；不确定某个 App 怎么玩，就先问对方或先看一眼，不要凭空编。",
    ].join("\n");
}
