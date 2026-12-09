// 本地实现，替代 npm 包 `remark-cjk-friendly`（离线环境装不上）。
//
// 问题：CommonMark 的 flanking 规则会让 `**「加粗」**` 这类紧贴全角标点的写法
// 解析失败（`**` 后面是标点时，要求前面必须是空白或标点；中文里前面通常是汉字）。
//
// 做法：把这些全角 / 中文标点登记为可充当 attention 边界的字符，让 micromark
// 在判定 `**` / `*` 能否开合时把它们也算作标点。解析器本身不动，行为可预期。

import type { Processor } from "unified";

const ATTENTION_MARKER_CODES: number[] = [
  // 西文标点里中文常用的几个
  0x00b7, 0x00ab, 0x00bb, 0x2013, 0x2014, 0x2018, 0x2019, 0x201c, 0x201d, 0x2026,
];

// CJK 标点（、。「」『』【】〜 等）
for (let code = 0x3000; code <= 0x303f; code += 1) ATTENTION_MARKER_CODES.push(code);
// 全角 ASCII 标点
for (let code = 0xff01; code <= 0xff0f; code += 1) ATTENTION_MARKER_CODES.push(code);
for (let code = 0xff1a; code <= 0xff20; code += 1) ATTENTION_MARKER_CODES.push(code);
for (let code = 0xff3b; code <= 0xff40; code += 1) ATTENTION_MARKER_CODES.push(code);
for (let code = 0xff5b; code <= 0xff65; code += 1) ATTENTION_MARKER_CODES.push(code);

type MicromarkData = { micromarkExtensions?: unknown[] };

export default function remarkCjkFriendly(this: Processor) {
  const data = this.data() as MicromarkData;
  const extensions = data.micromarkExtensions ?? (data.micromarkExtensions = []);
  extensions.push({ attentionMarkers: { null: ATTENTION_MARKER_CODES } });
}