// The site's icons (24 px grid, one stroke weight), the status marks and the NVIDIA logo. Decorative by default: the
// text or the button's accessible name says what it is.
import nvidiaLogo from "../assets/nvidia-logo.svg";

const PATHS = {
  search: <><circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/></>,
  console: <><rect x="3" y="4" width="18" height="12.5" rx="1.5"/><path d="M8.5 20h7M12 16.5V20"/></>,
  ssh: <path d="m5 7 5 5-5 5M12.5 17H19"/>,
  power: <path d="M12 3.5v8M6.6 7.2a7.7 7.7 0 1 0 10.8 0"/>,
  cycle: <path d="M20 11a8 8 0 0 0-14.3-4L3.5 9.2M3.5 4.5v4.7h4.7M4 13a8 8 0 0 0 14.3 4l2.2-2.2M20.5 19.5v-4.7h-4.7"/>,
  move: <path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"/>,
  swap: <path d="M4 8h14l-3.5-3.5M20 16H6l3.5 3.5"/>,
  edit: <path d="M4 20h4L19 9l-4-4L4 16zM13 7l4 4"/>,
  more: <><circle cx="5.5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="18.5" cy="12" r="1.2"/></>,
  plus: <path d="M12 5v14M5 12h14"/>,
  close: <path d="m6 6 12 12M18 6 6 18"/>,
  check: <path d="m5 12.5 4.5 4.5L19 7.5"/>,
  chevron: <path d="m9 6 6 6-6 6"/>,
  back: <path d="m15 6-6 6 6 6"/>,
  down: <path d="m6 9 6 6 6-6"/>,
  up: <path d="m6 15 6-6 6 6"/>,
  external: <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>,
  scan: <path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M8 8v8M11 8v8M13.5 8v8M16 8v8"/>,
  user: <><circle cx="12" cy="8" r="3.5"/><path d="M5 20c.7-3.7 3.4-5.5 7-5.5s6.3 1.8 7 5.5"/></>,
  users: <><circle cx="9" cy="8.5" r="3.2"/><path d="M2.8 19.5c.6-3.400 3-5 6.200-5s5.600 1.600 6.200 5M15.500 5.600a3.200 3.200 0 0 1 0 5.800M17.500 14.800c2.100.6 3.400 2.200 3.800 4.700"/></>,
  tv: <><rect x="3" y="6" width="18" height="12" rx="1.5"/><path d="m8.5 2.500 3.500 3.500 3.500-3.500"/></>,
  chat: <path d="M4 5h16v11H10l-4.500 4V16H4z"/>,
  settings: <><circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.600 5.600l2.100 2.100M16.300 16.300l2.100 2.100M5.600 18.400l2.100-2.100M16.300 7.700l2.100-2.100"/></>,
  racks: <><rect x="4" y="3.5" width="16" height="7" rx="1"/><rect x="4" y="13.5" width="16" height="7" rx="1"/><path d="M7.500 7h.01M7.500 17h.01M11 7h5.500M11 17h5.500"/></>,
  server: <><rect x="3.500" y="7" width="17" height="10" rx="1.500"/><path d="M7 12h.01M10 12h.01M14 12h3.500"/></>,
  box: <path d="m12 3 8 4.300v9.400L12 21l-8-4.300V7.300zM4 7.300 12 12l8-4.700M12 12v9"/>,
  bolt: <path d="M13 3 5 13.500h6L10 21l8.500-11h-6.300z"/>,
  pulse: <path d="M3 12h4l3-7 4.500 14L17.500 12H21"/>,
  install: <path d="M12 4v11M7.500 11l4.500 4.500L16.500 11M4 20h16"/>,
  download: <path d="M12 4v11M7.500 11l4.500 4.500L16.500 11M4 20h16"/>,
  history: <path d="M4 12a8 8 0 1 0 2.600-5.900L4 8.500M4 4v4.500h4.500M12 8v4.500l3 2"/>,
  label: <path d="M4 4h8l8 8-8 8-8-8zM8.500 8.500h.01"/>,
  filter: <path d="M4 6h16M7 12h10M10 18h4"/>,
  columns: <><rect x="3.500" y="4" width="17" height="16" rx="1"/><path d="M9.200 4v16M14.800 4v16"/></>,
  table: <><rect x="3.500" y="4.500" width="17" height="15" rx="1"/><path d="M3.500 9.500h17M3.500 14.500h17M9.500 9.500v10"/></>,
  map: <path d="M4 4h4.500v7H4zM9.800 4h4.500v7H9.800zM15.600 4H20v7h-4.400zM4 13h4.500v7H4zM9.800 13h4.500v7H9.800zM15.600 13H20v7h-4.400z"/>,
  warn: <path d="M12 4 2.800 20h18.400zM12 10v4.500M12 17.300h.01"/>,
  info: <><circle cx="12" cy="12" r="8.500"/><path d="M12 11v5M12 8h.01"/></>,
  grip: <path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01"/>,
  link: <path d="M10 14a4 4 0 0 0 5.700 0l3-3a4 4 0 0 0-5.700-5.700l-1 1M14 10a4 4 0 0 0-5.700 0l-3 3a4 4 0 0 0 5.700 5.700l1-1"/>,
  expand: <path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7"/>,
  shrink: <path d="M20 10h-6V4M4 14h6v6M14 10l7-7M10 14l-7 7"/>,
  menu: <path d="M4 7h16M4 12h16M4 17h16"/>,
  snow: <path d="M12 3v18M4.200 7.500l15.600 9M19.800 7.500l-15.600 9"/>,
  plug: <path d="M9 3v5M15 3v5M6.500 8h11v3.500a5.500 5.500 0 0 1-11 0zM12 17v4"/>,
  trash: <path d="M4.500 7h15M9.500 7V4.500h5V7M6.500 7l1 13h9l1-13M10 11v5.500M14 11v5.500"/>,
  restore: <path d="M4 12a8 8 0 1 0 2.600-5.900L4 8.500M4 4v4.500h4.500"/>,
  print: <path d="M7 9V4h10v5M7 17H4.500V9h15v8H17M7 14h10v6H7z"/>,
  signout: <path d="M14 4H6a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h8M10 12h10M16.500 8.500 20 12l-3.500 3.500"/>,
  help: <><circle cx="12" cy="12" r="8.500"/><path d="M9.700 9.500a2.400 2.400 0 1 1 3.600 2.100c-.9.500-1.300 1-1.300 2M12 16.500h.01"/></>,
  mail: <path d="M3.500 6h17v12h-17zM4 6.500l8 6.500 8-6.500"/>,
  key: <><circle cx="8" cy="15" r="3.800"/><path d="m11 12.500 8-8M15.500 8l3 3"/></>,
  pause: <path d="M8.500 5v14M15.500 5v14"/>,
  play: <path d="M7 4.500v15l12-7.500z"/>,
  tool: <path d="M20 7.500a5 5 0 0 1-6.700 5.500L7 19.300a1.900 1.900 0 0 1-2.700-2.700L10.700 10.300A5 5 0 0 1 16.500 4l-3 3 .5 2.500 2.500.5z"/>,
  mic: <><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3M8 21h8"/></>,
  speaker: <><path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/></>,
  stop: <rect x="6.5" y="6.5" width="11" height="11" rx="1.5" fill="currentColor"/>,
};
export const iconNames = Object.keys(PATHS);

export function Icon({ name, size = 16, className = "" }) {
  return <svg className={`k-i ${className}`} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{PATHS[name] || null}</svg>;
}

// Status marks differ in shape as well as in colour (colour-blind safe): dot, cross, triangle, dashed ring, ring, bar.
const MARKS = {
  up: <circle cx="6" cy="6" r="3.2" fill="var(--ok)"/>,
  down: <><circle cx="6" cy="6" r="5.5" fill="var(--bad)"/><path d="m3.900 3.900 4.200 4.200M8.100 3.900 3.900 8.100" stroke="var(--on-bad)" strokeWidth="1.6" strokeLinecap="round"/></>,
  error: <><path d="M6 .9 11.500 11H.5z" fill="var(--warn)"/><path d="M6 4.500v3" stroke="var(--on-warn)" strokeWidth="1.4" strokeLinecap="round"/><circle cx="6" cy="9.200" r=".8" fill="var(--on-warn)"/></>,
  noaddr: <circle cx="6" cy="6" r="4.300" fill="none" stroke="var(--warn)" strokeWidth="1.6" strokeDasharray="2.300 1.700"/>,
  off: <circle cx="6" cy="6" r="4.300" fill="none" stroke="var(--ink-3)" strokeWidth="1.6"/>,
  none: <path d="M2.500 6h7" stroke="var(--ink-3)" strokeWidth="1.8" strokeLinecap="round"/>,
};
export function Mark({ kind, size = 12, className = "" }) {
  return <svg className={`k-mark ${className}`} width={size} height={size} viewBox="0 0 12 12" aria-hidden="true" focusable="false">{MARKS[kind] || MARKS.none}</svg>;
}

export function Logo({ height = 18 }) {
  return <img src={nvidiaLogo} alt="NVIDIA" height={height} style={{ display: "block", height, width: "auto" }}/>;
}
