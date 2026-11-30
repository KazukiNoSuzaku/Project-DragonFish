// The DragonFish emblem: a dragonfish curled in a C. Its colours and its decoration (glow,
// ensō and seal band, moon, star, clouds, light rays, bubbles) come from the theme in
// styles.css. `swimming` sets the fish circling while the agent works. `decor={false}`
// drops the decoration at small sizes.

interface Props {
  size?: number;
  decor?: boolean;
  swimming?: boolean;
}

export function Logo({ size = 40, decor = true, swimming = false }: Props) {
  return (
    <svg
      className={`emblem ${swimming ? "swimming" : ""}`}
      width={size}
      height={size}
      viewBox="0 0 200 200"
      role="img"
      aria-label={swimming ? "DragonFish is working" : "DragonFish"}
    >
      <defs>
        <radialGradient id="emblem-glow" cx="50%" cy="52%" r="50%">
          <stop offset="0%" stopColor="#d8b26a" stopOpacity="0.5" />
          <stop offset="55%" stopColor="#d8b26a" stopOpacity="0.1" />
          <stop offset="100%" stopColor="#d8b26a" stopOpacity="0" />
        </radialGradient>
      </defs>
      {decor && (
        <g aria-hidden="true">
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
          <g className="emblem-moon">
            <circle cx="90" cy="106" r="62" fill="#8e1b20" />
            <circle cx="74" cy="92" r="9" fill="#a32a2f" opacity="0.6" />
            <circle cx="104" cy="130" r="6" fill="#6f1418" opacity="0.7" />
          </g>
          <g className="emblem-star">
            <circle cx="100" cy="104" r="76" fill="none" stroke="#6b717b" strokeWidth="1.2" />
            <circle cx="100" cy="104" r="60" fill="none" stroke="#6b717b" strokeWidth="0.8" opacity="0.6" />
            <line x1="100" y1="30" x2="100" y2="192" stroke="#6b717b" strokeWidth="1" />
            <path d="M100 6 L104 18 L116 22 L104 26 L100 38 L96 26 L84 22 L96 18 Z" fill="#f7f5ef" />
          </g>
          <g className="emblem-clouds" fill="#e6d7bf" stroke="#0e0c0c" strokeWidth="2">
            <circle cx="150" cy="168" r="20" />
            <circle cx="174" cy="156" r="16" />
            <circle cx="124" cy="178" r="16" />
            <circle cx="30" cy="70" r="14" />
            <circle cx="48" cy="60" r="12" />
            <circle cx="22" cy="88" r="10" />
          </g>
          <g className="emblem-rays" fill="#bfe0ff">
            <polygon points="66,0 92,0 128,200 84,200" opacity="0.13" />
            <polygon points="112,0 126,0 168,200 140,200" opacity="0.08" />
            <polygon points="30,0 40,0 52,200 36,200" opacity="0.06" />
          </g>
          <g className="emblem-bubbles">
            <circle cx="40" cy="120" r="6" />
            <circle cx="28" cy="140" r="3.5" />
            <circle cx="176" cy="30" r="5" />
            <circle cx="186" cy="48" r="2.5" />
            <circle cx="58" cy="30" r="3" />
          </g>
        </g>
      )}
      <g className="emblem-fish">
        <g className="emblem-fin emblem-tail">
          <path d="M 70 164 C 46 150, 28 160, 18 182 C 38 172, 54 174, 68 172 Z" />
          <path d="M 74 168 C 58 182, 58 192, 66 196 C 70 186, 80 178, 90 170 Z" />
        </g>
        <g className="emblem-fin">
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
      </g>
    </svg>
  );
}
