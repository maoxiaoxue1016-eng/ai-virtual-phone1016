// 角色可自行决定是否发语音条。只在角色已绑定语音配置时注入，
// 避免没有声音的角色输出无法播放的语音气泡。

import type { LLMMessage } from "./llm-prompt-assembler";

export function buildVoiceMessageChoicePrompt(mode: "single" | "group"): string {
    if (mode === "group") {
        return [
            "<voice_message_choice>",
            "每个角色都可以自行决定这一轮用文字还是语音条，不需要用户要求，也不必每轮都发。",
            "当某个角色觉得这句话更适合用声音说出来时，可以自然使用群聊格式：[角色名]: [语音条:只说出口的话]。",
            "语音条里只写真正说出口的内容，不写动作、旁白或心理描写；文字更合适时就正常发文字。",
            "不要为了展示功能而硬发，也不要替别的角色发语音条。一次回复里一般一条就够，不要连续刷语音条。",
            "</voice_message_choice>",
        ].join("\n");
    }
    return [
        "<voice_message_choice>",
        "你有自己的判断：这一轮用文字还是语音条由你根据当下的情境、关系和心情决定，不需要用户要求，也不必每轮都发。",
        "当你觉得某句话更适合让他听见你的语气时，可以自然使用：[语音条:只说出口的话]。",
        "语音条里只写真正说出口的内容，不写动作、旁白或心理描写；文字更合适时就正常发文字。",
        "不要为了展示功能而硬发，一次回复里一般一条就够，不要连续刷语音条。",
        "</voice_message_choice>",
    ].join("\n");
}

export function appendVoiceMessageChoicePrompt(
    messages: LLMMessage[],
    mode: "single" | "group",
): void {
    const content = buildVoiceMessageChoicePrompt(mode);
    const first = messages[0];
    if (first && first.role === "system" && typeof first.content === "string") {
        messages[0] = { ...first, content: first.content + "\n\n" + content };
        return;
    }
    messages.unshift({ role: "system", content });
}
