// The DragonFish emblem: a dragonfish curled in a C. Its colours come from the theme
// (styles.css): pearl and gold with a glow in dark mode, sumi ink with a red seal band and
// an ensō in light mode. `decor={false}` drops the glow and ensō for small sizes.

export function Logo({ size = 40, decor = true }: { size?: number; decor?: boolean }) {
  return (
    <svg
      className="emblem"
      width={size}
      height={size}
      viewBox="0 0 200 200"
      role="img"
      aria-label="DragonFish"
    >
      <defs>
        <radialGradient id="emblem-glow" cx="50%" cy="52%" r="50%">
          <stop offset="0%" stopColor="#d8b26a" stopOpacity="0.5" />
          <stop offset="55%" stopColor="#d8b26a" stopOpacity="0.1" />
          <stop offset="100%" stopColor="#d8b26a" stopOpacity="0" />
        </radialGradient>
      </defs>
      {decor && (
        <>
          <g className="emblem-glow">
            <circle cx="112" cy="104" r="92" fill="url(#emblem-glow)" />
          </g>
          <g className="emblem-enso">
            <rect x="112" y="12" width="22" height="176" fill="#a11d26" />
            <circle
              cx="100"
              cy="104"
              r="78"
              fill="none"
              stroke="#171412"
              strokeWidth="11"
              strokeLinecap="round"
              strokeDasharray="420 70"
              transform="rotate(-60 100 104)"
            />
          </g>
        </>
      )}
      <g className="emblem-fin">
        <path d="M 70 164 C 46 150, 28 160, 18 182 C 38 172, 54 174, 68 172 Z" />
        <path d="M 74 168 C 58 182, 58 192, 66 196 C 70 186, 80 178, 90 170 Z" />
        <path d="M 124 34 C 132 18, 146 14, 160 20 C 150 26, 148 34, 150 42 Z" />
        <path d="M 172 70 C 190 62, 198 80, 192 94 C 186 86, 180 86, 176 90 Z" />
      </g>
      <path
        className="emblem-body"
        d="M 92 50 C 100 36, 128 28, 150 42 C 182 62, 190 118, 160 150 C 140 170, 100 176, 66 166 C 100 160, 140 146, 150 110 C 158 84, 146 66, 126 64 C 114 63, 104 62, 92 50 Z"
      />
      <path className="emblem-line" d="M 146 48 C 176 68, 182 116, 156 146" strokeWidth="3" />
      <path
        className="emblem-line faint"
        d="M 152 70 l 6 6 M 160 92 l 7 4 M 160 116 l 7 1 M 150 136 l 6 -3"
        strokeWidth="2"
      />
      <path className="emblem-fin" d="M 128 66 C 120 84, 104 92, 92 90 C 104 84, 112 76, 116 64 Z" />
      <path
        className="emblem-whisker"
        d="M 94 54 C 72 62, 56 48, 38 58 M 96 48 C 80 30, 62 34, 50 20"
        strokeWidth="1.8"
      />
      <circle className="emblem-eye" cx="112" cy="46" r="4.4" />
    </svg>
  );
}
