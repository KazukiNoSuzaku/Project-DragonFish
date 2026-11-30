"""Draw the app icon (build/icon.png, 1024x1024) from the DragonFish pixel sprite.

Pure standard library, so it needs no image packages: python3 scripts/make_icon.py
"""

import struct
import zlib
from pathlib import Path

PALETTE = {
    "T": (0x0F, 0x76, 0x6E),
    "t": (0x14, 0xB8, 0xA6),
    "b": (0x2D, 0xD4, 0xBF),
    "E": (0xF9, 0x73, 0x16),
    "G": (0xFB, 0xBF, 0x24),
    "W": (0xF8, 0xFA, 0xFC),
    "K": (0x02, 0x06, 0x17),
}
SPRITE = [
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
]
SIZE, INSET, RADIUS, SCALE = 1024, 100, 185, 24  # Apple's icon grid: 824px tile in 1024
BG_TOP, BG_BOTTOM = (0x13, 0x1F, 0x35), (0x0B, 0x12, 0x20)


def inside_tile(x: int, y: int) -> bool:
    lo, hi = INSET, SIZE - INSET
    if not (lo <= x < hi and lo <= y < hi):
        return False
    cx = min(max(x, lo + RADIUS), hi - RADIUS)
    cy = min(max(y, lo + RADIUS), hi - RADIUS)
    return (x - cx) ** 2 + (y - cy) ** 2 <= RADIUS**2


def main() -> None:
    w, h = len(SPRITE[0]) * SCALE, len(SPRITE) * SCALE
    ox, oy = (SIZE - w) // 2, (SIZE - h) // 2
    rows = []
    for y in range(SIZE):
        f = min(max((y - INSET) / (SIZE - 2 * INSET), 0), 1)
        bg = tuple(round(BG_TOP[i] + (BG_BOTTOM[i] - BG_TOP[i]) * f) for i in range(3))
        row = bytearray([0])
        for x in range(SIZE):
            if not inside_tile(x, y):
                row += b"\0\0\0\0"
                continue
            ch = "."
            if ox <= x < ox + w and oy <= y < oy + h:
                ch = SPRITE[(y - oy) // SCALE][(x - ox) // SCALE]
            row += bytes(PALETTE.get(ch, bg)) + b"\xff"
        rows.append(bytes(row))

    def chunk(kind: bytes, data: bytes) -> bytes:
        crc = struct.pack(">I", zlib.crc32(kind + data))
        return struct.pack(">I", len(data)) + kind + data + crc

    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", SIZE, SIZE, 8, 6, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(b"".join(rows), 9)) + chunk(b"IEND", b"")
    out = Path(__file__).resolve().parent.parent / "build" / "icon.png"
    out.write_bytes(png)
    print(f"wrote {out}")


if __name__ == "__main__":
    main()
