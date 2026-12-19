import type { ReactNode } from "react";
import styles from "./Icon.module.css";

/*
 * The game's own icon set: 24×24 grid, rounded 2.4px strokes with filled accents,
 * drawn in currentColor so each icon takes the colour of the text beside it.
 * Icons are decorative (aria-hidden): the text next to them carries the meaning.
 */
const ICONS = {
  mic: (
    <>
      <rect x="8.5" y="2.5" width="7" height="12" rx="3.5" fill="currentColor" stroke="none" />
      <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3.5M8.5 21.5h7" />
    </>
  ),
  shuffle: <path d="M3 7h3c2.2 0 3.4 1 4.6 2.7l2.8 4.6C14.6 16 15.8 17 18 17h3M3 17h3c1.6 0 2.7-.5 3.6-1.5M14.4 8.5c.9-1 2-1.5 3.6-1.5h3M18 4l3 3-3 3M18 14l3 3-3 3" />,
  pause: (
    <>
      <rect x="6" y="4.5" width="4" height="15" rx="1.4" fill="currentColor" stroke="none" />
      <rect x="14" y="4.5" width="4" height="15" rx="1.4" fill="currentColor" stroke="none" />
    </>
  ),
  play: <path d="M7.5 5.2v13.6a1 1 0 0 0 1.5.86l11-6.8a1 1 0 0 0 0-1.72l-11-6.8a1 1 0 0 0-1.5.86z" fill="currentColor" stroke="none" />,
  next: <path d="M4 12h15M13 6l6 6-6 6" />,
  gavel: (
    <>
      <rect x="10.3" y="0.8" width="7.4" height="13" rx="1.8" fill="currentColor" stroke="none" transform="rotate(45 14 7.3)" />
      <path d="M11.4 10.6 3.8 18.2M13 21h8" />
    </>
  ),
  speaker: (
    <>
      <path d="M4.5 9.2H8l4.5-4v13.6L8 14.8H4.5a1 1 0 0 1-1-1V10.2a1 1 0 0 1 1-1z" fill="currentColor" stroke="none" />
      <path d="M16 9a4.2 4.2 0 0 1 0 6M18.8 6.2a8.2 8.2 0 0 1 0 11.6" />
    </>
  ),
  trophy: (
    <>
      <path d="M7 3.5h10v5.2a5 5 0 0 1-10 0z" fill="currentColor" stroke="none" />
      <path d="M7 5.5H4.6c0 2.6 1 4 3 4.3M17 5.5h2.4c0 2.6-1 4-3 4.3M12 14v4M8 20.5h8" />
    </>
  ),
  timer: <path d="M12 21a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15zM12 13.5V10M9.5 2.8h5M18.6 6.4l1.6-1.6" />,
  globe: <path d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 3c-2.6 2.5-3.8 5.5-3.8 9s1.2 6.5 3.8 9M12 3c2.6 2.5 3.8 5.5 3.8 9s-1.2 6.5-3.8 9M3.6 9h16.8M3.6 15h16.8" />,
  trash: <path d="M4 6.5h16M9.5 6.5V4h5v2.5M6.5 6.5l1 13a1.5 1.5 0 0 0 1.5 1.4h6a1.5 1.5 0 0 0 1.5-1.4l1-13M10 10.5v6M14 10.5v6" />,
  players: (
    <>
      <circle cx="9" cy="7.5" r="3.5" fill="currentColor" stroke="none" />
      <path d="M2.8 20c.5-3.6 2.9-5.8 6.2-5.8s5.7 2.2 6.2 5.8" />
      <circle cx="17" cy="8.5" r="2.6" />
      <path d="M17.5 13.6c2.2.3 3.5 2 3.8 4.6" />
    </>
  ),
  judge: (
    <>
      <rect x="4" y="7" width="16" height="12.5" rx="3.5" />
      <circle cx="9" cy="13" r="1.6" fill="currentColor" stroke="none" />
      <circle cx="15" cy="13" r="1.6" fill="currentColor" stroke="none" />
      <path d="M12 7V3.8M10 16.6h4M2 12v3M22 12v3" />
      <circle cx="12" cy="3.2" r="1.3" fill="currentColor" stroke="none" />
    </>
  ),
  cards: (
    <>
      <rect x="3.5" y="5.5" width="11" height="15" rx="2.2" transform="rotate(-10 9 13)" />
      <rect x="9.5" y="3.5" width="11" height="15" rx="2.2" fill="currentColor" stroke="none" transform="rotate(8 15 11)" />
    </>
  ),
  note: (
    <>
      <path d="M9 18V5.5l11-2.5v13" />
      <circle cx="6.4" cy="18" r="2.8" fill="currentColor" stroke="none" />
      <circle cx="17.4" cy="16" r="2.8" fill="currentColor" stroke="none" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  undo: <path d="M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />,
  install: (
    <>
      <rect x="6" y="2.5" width="12" height="19" rx="2.6" />
      <path d="M12 6.5v7M9 10.8l3 3 3-3M10.5 18h3" />
    </>
  ),
  restart: <path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3L4.5 9M4.5 4v5h5" />,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  cross: <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />,
  help: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.4 9.4a2.7 2.7 0 1 1 3.9 2.4c-.8.4-1.3 1-1.3 1.9v.6" />
      <circle cx="12" cy="17.2" r="1.3" fill="currentColor" stroke="none" />
    </>
  ),
  list: <path d="M9 6.5h11M9 12h11M9 17.5h11M4.5 6.5h.01M4.5 12h.01M4.5 17.5h.01" />,
  sliders: (
    <>
      <path d="M4 7h8M18 7h2M4 17h2M12 17h8" />
      <circle cx="15" cy="7" r="2.6" fill="currentColor" stroke="none" />
      <circle cx="9" cy="17" r="2.6" fill="currentColor" stroke="none" />
    </>
  ),
  ear: <path d="M7 9a5.5 5.5 0 0 1 11 0c0 3.2-2.4 4.4-3.4 6-1 1.7-.6 3.6-2.6 4.8-1.8 1-4-.1-4.3-2M10 9.4a2.5 2.5 0 0 1 5 0c0 1.3-1.2 1.8-1.7 2.6" />,
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof ICONS;

interface Props {
  name: IconName;
  /** Size relative to the surrounding text; the default suits buttons. */
  size?: "s" | "m" | "l" | "xl";
  className?: string;
}

export function Icon({ name, size = "m", className }: Props) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      className={[styles.icon, styles[size], className ?? ""].filter(Boolean).join(" ")}
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {ICONS[name]}
    </svg>
  );
}
