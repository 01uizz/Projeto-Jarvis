import type { SVGProps } from "react";

/** Ícones de linha (24x24, traço 1.75). Herdam a cor do texto (currentColor). */
export type IconName = "home" | "chat" | "check" | "calendar" | "more" | "mic" | "send" | "volume" | "volume-off" | "plus" | "activity" | "sparkle";

const PATHS: Record<IconName, React.ReactNode> = {
  home: <><path d="M3 11.5 12 4l9 7.5" /><path d="M5.5 10v9.5h13V10" /></>,
  chat: <path d="M4 5.5h16v10.5H9.5L5 19.5V16H4z" />,
  check: <><circle cx="12" cy="12" r="8.5" /><path d="m8.5 12.3 2.4 2.4 4.6-5" /></>,
  calendar: <><rect x="4" y="5.5" width="16" height="14" rx="2.5" /><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4" /></>,
  more: <><circle cx="6" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="18" cy="12" r="1" /></>,
  mic: <><rect x="9" y="3.5" width="6" height="11" rx="3" /><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v2.5" /></>,
  send: <path d="M12 19V5m0 0-5.5 5.5M12 5l5.5 5.5" />,
  volume: <><path d="M4 10v4h3.5L12 18V6L7.5 10z" /><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" /></>,
  "volume-off": <><path d="M4 10v4h3.5L12 18V6L7.5 10z" /><path d="m16 9.5 4 5m0-5-4 5" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  activity: <path d="M3 12h4l2.5-6 4 12 2.5-6H21" />,
  sparkle: <path d="M12 4v5M12 15v5M4 12h5M15 12h5" />,
};

export function Icon({ name, size = 20, ...rest }: { name: IconName; size?: number } & Omit<SVGProps<SVGSVGElement>, "name">) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden {...rest}>
      {PATHS[name]}
    </svg>
  );
}
