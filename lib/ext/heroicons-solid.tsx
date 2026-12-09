// 本地实现，替代 npm 包 `@heroicons/react/24/solid`（离线环境装不上）。
//
// 只补项目实际用到的六个图标。画法与项目里已有的手写实心图标保持一致：
// 统一 24x24 视框，颜色跟随 currentColor，尺寸走 width / height。

import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement>;

function SolidBase({ children, ...props }: IconProps & { children: React.ReactNode }) {
  const size = props.width ?? props.height ?? 24;
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="currentColor"
      aria-hidden="true"
      {...props}
    >
      {children}
    </svg>
  );
}

export function XMarkIcon(props: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={props.width ?? 24}
      height={props.height ?? 24}
      fill="none"
      stroke="currentColor"
      strokeWidth={2.6}
      strokeLinecap="round"
      aria-hidden="true"
      {...props}
    >
      <path d="M6.5 6.5 17.5 17.5M17.5 6.5 6.5 17.5" />
    </svg>
  );
}

export function StopIcon(props: IconProps) {
  return (
    <SolidBase {...props}>
      <rect x="5.5" y="5.5" width="13" height="13" rx="2.4" />
    </SolidBase>
  );
}

export function PaperAirplaneIcon(props: IconProps) {
  return (
    <SolidBase {...props}>
      <path d="M21.4 2.9c.5-.2 1 .3.8.8l-6.6 17c-.2.5-.9.5-1.1.1l-2.8-6.1a.9.9 0 0 0-.4-.4L4.6 11a.6.6 0 0 1 .1-1.1l16.7-7Z" />
    </SolidBase>
  );
}

export function BookOpenIcon(props: IconProps) {
  return (
    <SolidBase {...props}>
      <path d="M11 6.2v13.9c-1.6-1-3.7-1.6-6-1.6-.8 0-1.5.1-2.2.2V4.6c.7-.1 1.5-.2 2.2-.2 2.3 0 4.4.6 6 1.8Z" />
      <path d="M13 6.2c1.6-1.2 3.7-1.8 6-1.8.8 0 1.5.1 2.2.2v14.1c-.7-.1-1.5-.2-2.2-.2-2.3 0-4.4.6-6 1.6V6.2Z" />
    </SolidBase>
  );
}

export function PaintBrushIcon(props: IconProps) {
  return (
    <SolidBase {...props}>
      <path d="M20.4 3.6a2.4 2.4 0 0 0-3.4 0l-6.4 6.4 3.4 3.4 6.4-6.4a2.4 2.4 0 0 0 0-3.4Z" />
      <path d="M9.4 11.5c-1.5-.2-3 .4-4.1 1.5-1.1 1.1-1.4 2.9-1.6 4.3-.1.7-.6 1.3-1.3 1.6-.6.2-.7.9-.2 1.3 1.5 1.1 3.7 1.7 5.9 1.2 2.1-.4 3.9-1.7 4.9-3.4.6-1 .8-2.1.5-3.1l-4.1-3.4Z" />
    </SolidBase>
  );
}

export function LanguageIcon(props: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={props.width ?? 24}
      height={props.height ?? 24}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      aria-hidden="true"
      {...props}
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M3.2 12h17.6" />
      <path d="M12 3c2.6 2.6 2.6 15.4 0 18" />
      <path d="M12 3c-2.6 2.6-2.6 15.4 0 18" />
    </svg>
  );
}