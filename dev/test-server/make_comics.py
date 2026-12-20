#!/usr/bin/env python3
"""Generate a fake comic library for the local Komga test server.

No dependencies: pages are PNGs written with zlib. Each page shows
"<book>-<page>" in large digits so you can see which page is on screen
and confirm ordering / spreads / RTL.

Library layout (Komga: one folder per series, one CBZ per book):
  Test LTR Comic/      3 books x 12 pages; book 1 page 6 is a wide spread
  Test Manga/          2 books x 16 pages; ComicInfo Manga=YesAndRightToLeft
  Test Webtoon/        2 books x 10 tall strips
  Long Book/           1 book x 120 pages (slider, downloads)
  Test Panels/         1 book x 4 pages with white margins and gutters (panels, trimming)
  Filler Series 01..70 1 book x 3 pages each (grid paging past 60)
"""
import os
import shutil
import struct
import sys
import zipfile
import zlib

FONT = {  # 5x7 bitmap glyphs
    "0": ["01110", "10001", "10011", "10101", "11001", "10001", "01110"],
    "1": ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
    "2": ["01110", "10001", "00001", "00010", "00100", "01000", "11111"],
    "3": ["11110", "00001", "00001", "01110", "00001", "00001", "11110"],
    "4": ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
    "5": ["11111", "10000", "11110", "00001", "00001", "10001", "01110"],
    "6": ["00110", "01000", "10000", "11110", "10001", "10001", "01110"],
    "7": ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
    "8": ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
    "9": ["01110", "10001", "10001", "01111", "00001", "00010", "01100"],
    "-": ["00000", "00000", "00000", "11111", "00000", "00000", "00000"],
}

PALETTE = [(52, 101, 164), (164, 52, 77), (60, 140, 90), (150, 110, 40), (110, 70, 160), (40, 130, 150)]


def png(w, h, bg, text, scale, fg=(255, 255, 255), panels=()):
    img = bytearray(bytes(bg) * (w * h))

    def rect(x0, y0, rw, rh, color):
        x0, y0 = max(0, x0), max(0, y0)
        rw, rh = min(rw, w - x0), min(rh, h - y0)
        if rw <= 0 or rh <= 0:
            return
        row = bytes(color) * rw
        for y in range(y0, y0 + rh):
            o = (y * w + x0) * 3
            img[o : o + rw * 3] = row

    # Frame so page edges / gaps between spread pages are visible.
    for t in range(6):
        rect(0, t, w, 1, fg)
        rect(0, h - 1 - t, w, 1, fg)
        rect(t, 0, 1, h, fg)
        rect(w - 1 - t, 0, 1, h, fg)

    gw = 6 * scale
    tx = (w - gw * len(text)) // 2
    ty = (h - 7 * scale) // 2
    for i, ch in enumerate(text):
        for ry, bits in enumerate(FONT[ch]):
            for rx, b in enumerate(bits):
                if b == "1":
                    rect(tx + i * gw + rx * scale, ty + ry * scale, scale, scale, fg)

    # Panelled page: white paper, each panel a numbered coloured box (x, y, w, h).
    if panels:
        rect(0, 0, w, h, (252, 252, 250))
        for n, (x, y, pw, ph) in enumerate(panels):
            rect(x, y, pw, ph, (15, 15, 15))
            rect(x + 4, y + 4, pw - 8, ph - 8, PALETTE[n % len(PALETTE)])
            for ry, bits in enumerate(FONT[str(n + 1)]):
                for rx, b in enumerate(bits):
                    if b == "1":
                        rect(x + pw // 2 - 25 + rx * 10, y + ph // 2 - 35 + ry * 10, 10, 10, fg)

    raw = b"".join(b"\x00" + bytes(img[y * w * 3 : (y + 1) * w * 3]) for y in range(h))

    def chunk(tag, data):
        c = tag + data
        return struct.pack(">I", len(data)) + c + struct.pack(">I", zlib.crc32(c) & 0xFFFFFFFF)

    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(raw, 6))
        + chunk(b"IEND", b"")
    )


def comicinfo(series, number, title, publisher, genre, summary, manga=None):
    esc = lambda s: s.replace("&", "&amp;").replace("<", "&lt;")
    extra = f"<Manga>{manga}</Manga>" if manga else ""
    return f"""<?xml version="1.0" encoding="utf-8"?>
<ComicInfo>
  <Series>{esc(series)}</Series><Number>{number}</Number><Title>{esc(title)}</Title>
  <Publisher>{esc(publisher)}</Publisher><Genre>{esc(genre)}</Genre>
  <Summary>{esc(summary)}</Summary><Year>2026</Year>{extra}
</ComicInfo>
"""


def book(root, series, number, pages, size=(800, 1200), wide=(), manga=None, publisher="Test Press", genre="Action", color=0, panels=None):
    folder = os.path.join(root, series)
    os.makedirs(folder, exist_ok=True)
    path = os.path.join(folder, f"{series} {number:03d}.cbz")
    bg = PALETTE[color % len(PALETTE)]
    with zipfile.ZipFile(path, "w", zipfile.ZIP_STORED) as z:
        z.writestr("ComicInfo.xml", comicinfo(series, number, f"{series} #{number}", publisher, genre, f"Generated test book {number} of {series}.", manga))
        for p in range(1, pages + 1):
            w, h = (size[0] * 2, size[1]) if p in wide else size
            page_bg = (20, 20, 20) if p == 1 else bg  # covers are dark
            scale = max(8, min(w, h) // 40)
            z.writestr(f"{p:03d}.png", png(w, h, page_bg, f"{number}-{p:02d}", scale, panels=(panels or {}).get(p, ())))
    return path


def panel_book(root):
    grid = [(80 + c * 330, 90 + r * 345, 310, 325) for r in range(3) for c in range(2)]
    tall = [(80, 90, 310, 1015), (410, 90, 310, 500), (410, 610, 310, 495)]
    rows = [(80, 90, 640, 400), (80, 510, 640, 595)]
    book(root, "Test Panels", 1, 4, publisher="Panel Press", genre="Adventure", color=3, panels={2: grid, 3: tall, 4: rows})


def main():
    root = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.abspath(__file__)), "library")
    if os.path.exists(root):
        shutil.rmtree(root)
    os.makedirs(root)
    for n in (1, 2, 3):
        book(root, "Test LTR Comic", n, 12, wide=(6,) if n == 1 else (), color=0, genre="Superhero")
    for n in (1, 2):
        book(root, "Test Manga", n, 16, manga="YesAndRightToLeft", publisher="Manga House", genre="Manga", color=1)
    for n in (1, 2):
        book(root, "Test Webtoon", n, 10, size=(800, 3000), publisher="Strip Co", genre="Webtoon", color=2)
    book(root, "Long Book", 1, 120, size=(600, 900), publisher="Big Books", genre="Drama", color=3)
    panel_book(root)
    for i in range(1, 71):
        book(root, f"Filler Series {i:02d}", 1, 3, size=(400, 600), publisher="Filler Inc", genre="Comedy" if i % 2 else "Drama", color=4 + i)
    total = sum(len(f) for _, _, f in os.walk(root))
    print(f"wrote {total} books under {root}")


if __name__ == "__main__":
    main()
