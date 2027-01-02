/** The app's icon (public/icon.svg). Over the hero its A and V keep drawing themselves, as when the app opens (landing.css). */
export const Mark = () => (
  <svg width="34" height="34" viewBox="0 0 1024 1024" aria-hidden="true">
    <defs><linearGradient id="mark-g" x1=".2" y1="0" x2=".8" y2="1"><stop stopColor="#5EEAB0" /><stop offset=".5" stopColor="#10B981" /><stop offset="1" stopColor="#047857" /></linearGradient></defs>
    <rect width="1024" height="1024" rx="250" fill="url(#mark-g)" />
    <g transform="translate(512 512) scale(9.48) translate(-54 -55)" fill="none" stroke="#fff" strokeWidth="9" strokeLinecap="round" strokeLinejoin="round">
      <path pathLength="1" d="M22 78 L39 32 L56 78" />
      <path pathLength="1" d="M52 32 L69 78 L86 32" />
      <path pathLength="1" d="M30 63 Q39 55 48 63" strokeWidth="6" />
    </g>
  </svg>
);
