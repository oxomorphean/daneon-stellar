// Control labels belong on their buttons, including when a toolbar is compact.
const paths = {
  lend: "M12 4v10m0 0 4-4m-4 4-4-4M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3",
  borrow: "M12 14V4m0 0 4 4m-4-4L8 8M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3",
  swap: "M4 8h16l-3-3m3 3-3 3M20 16H4l3-3m-3 3 3 3",
  pool: "M12 3.500s6.500 6 6.500 10.500a6.500 6.500 0 0 1-13 0C5.500 9.500 12 3.500 12 3.500Z",
  dca: "M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM8 3v4m8-4v4M3 11h18",
  pay: "m4 12 16-7-5 15-3.500-6.500L4 12Zm7.500 1.500L20 5",
  reserve: "M12 3 5 6v5c0 4.500 3 8 7 10 4-2 7-5.500 7-10V6l-7-3Z",
  copy: "M9 9h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V10a1 1 0 0 1 1-1ZM16 6V4a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h1",
  external: "M14 4h6v6m0-6-9 9M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4",
  wallet: "M20 8H5a2 2 0 0 1-.2-4H18v4M3 6v12a2 2 0 0 0 2 2h15V8m0 4h-4a2 2 0 0 0 0 4h4",
  play: "M7 4.5 20 12 7 19.5Z",
  check: "m4.5 12 5 5 10-10",
  pause: "M9 5v14M15 5v14",
  panel: "M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM14.5 4v16",
  chat: "M7 19H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2h-7l-5 3ZM8 10h8M8 14h5",
  language: "M21 12a9 9 0 1 0-18 0 9 9 0 0 0 18 0ZM3 12h18M12 3c5 4 5 14 0 18-5-4-5-14 0-18Z",
  back: "m9 5-6 6 6 6M3 11h12a6 6 0 0 1 6 6v1",
  forward: "m15 5 6 6-6 6m6-6H9a6 6 0 0 0-6 6v1",
  refresh: "M20 11a8 8 0 1 0-2 6M20 5v6h-6",
  chevron: "m6 9 6 6 6-6",
  prompt: "M18 18 6 6M6 16V6h10",
  edit: "m4 15 11-11a2.8 2.8 0 0 1 4 4L8 19l-5 1Zm9-9 4 4",
  info: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 11v5M12 8v.1",
  clear: "M4 6h16M9 6V3h6v3M6 6l1 13a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-13M10 10v7m4-7v7",
  mic: "M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3ZM5 11a7 7 0 0 0 14 0M12 18v3",
  up: "M12 19V5m-6 6 6-6 6 6",
  close: "M6 6l12 12M6 18 18 6",
};

export function ControlIcon({ name, size = 18 }: { name: keyof typeof paths; size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}
