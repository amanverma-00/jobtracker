import type { CSSProperties } from "react";

const paths = {
  account: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M4 21v-1a8 6 0 0 1 16 0v1",
  grid: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  chart: "M4 20V4 M4 20h17 M9 16v-5 M14 16V7 M19 16v-9",
  archive: "M3 4h18v5H3z M5 9v11h14V9 M10 13h4",
  search: "M10.5 18a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15 M16 16l5 5",
  arrow: "M5 12h14 M13 6l6 6-6 6",
  external: "M14 3h7v7 M21 3L10 14 M10 3H4v17h17v-6",
  refresh: "M20 8a8 8 0 1 0 0 8 M20 3v5h-5",
  close: "M6 6l12 12 M6 18L18 6",
  left: "M15 5l-7 7 7 7",
  right: "M9 5l7 7-7 7",
  plus: "M12 5v14 M5 12h14",
  logout: "M10 4H4v16h6 M9 12h12 M16 7l5 5-5 5",
  puzzle: "M4 4h6a3 3 0 1 1 6 0h4v6a3 3 0 1 0 0 6v4h-6a3 3 0 1 0-6 0H4z",
  check: "M5 12l4 4L19 6",
  briefcase: "M3 7h18v13H3z M8 7V4h8v3 M3 11l9 4 9-4 M10 13h4",
  pin: "M12 22s8-8 8-13A8 8 0 1 0 4 9c0 5 8 13 8 13z M12 12a3 3 0 1 0 0-6 3 3 0 0 0 0 6",
  clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18 M12 7v5l3 2",
  menu: "M4 6h16 M4 12h16 M4 18h16",
  mail: "M3 5h18v14H3z M3 5l9 7 9-7",
  link: "M10 14l4-4 M8 16l-1 1a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0 M16 8l1-1a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0",
} as const;
export function Icon({
  name,
  size = 20,
  className = "",
  style,
}: {
  name: keyof typeof paths;
  size?: number;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
      style={style}
    >
      <path d={paths[name]} />
    </svg>
  );
}
export function Mark() {
  return (
    <span className="brand-mark">
      <Icon name="check" size={22} />
    </span>
  );
}
