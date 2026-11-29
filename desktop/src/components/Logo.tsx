// The DragonFish pixel mark (the same original sprite as the terminal banner).

const PALETTE: Record<string, string> = {
  T: "#0f766e",
  t: "#14b8a6",
  b: "#2dd4bf",
  E: "#f97316",
  G: "#fbbf24",
  W: "#f8fafc",
  K: "#020617",
};

const SPRITE = [
  "..............................",
  "......b.........TTTT..........",
  ".....bTb....TTTTttttTTT.......",
  "....bTTTb.TTtttttttttttTT.....",
  "...bTTTTTTtttbbbbtttttWKtT....",
  "....bTTTb.TttttttttttttTWEW...",
  ".....bTb...TTtttttttttTWEWE...",
  "......b.....TTTTtttttTT...E...",
  "...............TTTTTT......E..",
  "............................G.",
  "...........................GEG",
  "............................G.",
];

export function Logo({ size = 40 }: { size?: number }) {
  const width = SPRITE[0].length;
  const height = SPRITE.length;
  return (
    <svg
      width={size}
      height={(size * height) / width}
      viewBox={`0 0 ${width} ${height}`}
      shapeRendering="crispEdges"
      aria-label="DragonFish"
    >
      {SPRITE.flatMap((row, y) =>
        [...row].map((ch, x) =>
          PALETTE[ch] ? <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill={PALETTE[ch]} /> : null,
        ),
      )}
    </svg>
  );
}
