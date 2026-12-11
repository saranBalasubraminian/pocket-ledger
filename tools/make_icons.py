"""Generate the pixel-art coin icon (SVG + PNGs) from one 16x16 grid.

Usage: python tools/make_icons.py   (needs Pillow; only for regenerating icons)
"""
from pathlib import Path

from PIL import Image

WEB = Path(__file__).resolve().parents[1] / "web"

# . transparent, K outline, Y gold, L light gold, D dark gold
GRID = """
.....KKKKKK.....
...KKYYYYYYKK...
..KYYLLLLLLYYK..
.KYLLYYYYYYDDYK.
.KYLYYYKKYYYDYK.
KYLYYYKLLKYYYDYK
KYLYYYKLYYYYYDYK
KYLYYYYKLYYYYDYK
KYLYYYYYKLYYYDYK
KYLYYYYYYKLYYDYK
KYLYYYKYYKLYYDYK
.KYLYYYKKKYYDYK.
.KYDDYYYYYYDDYK.
..KYYDDDDDDYYK..
...KKYYYYYYKK...
.....KKKKKK.....
""".split()

COLORS = {"K": "#1a0f00", "Y": "#ffcf24", "L": "#fff2a8", "D": "#c98a00"}


def svg() -> str:
    rects = "".join(
        f'<rect x="{x}" y="{y}" width="1" height="1" fill="{COLORS[c]}"/>'
        for y, row in enumerate(GRID) for x, c in enumerate(row) if c != "."
    )
    return ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" shape-rendering="crispEdges">'
            + rects + "</svg>\n")


def png(size: int, pad: int, bg=(7, 8, 15, 255)) -> Image.Image:
    small = Image.new("RGBA", (16, 16), (0, 0, 0, 0))
    for y, row in enumerate(GRID):
        for x, c in enumerate(row):
            if c != ".":
                small.putpixel((x, y), Image.new("RGB", (1, 1), COLORS[c]).getpixel((0, 0)) + (255,))
    inner = size - 2 * pad
    coin = small.resize((inner, inner), Image.NEAREST)
    out = Image.new("RGBA", (size, size), bg)
    out.alpha_composite(coin, (pad, pad))
    return out


def main():
    assert all(len(r) == 16 for r in GRID) and len(GRID) == 16
    (WEB / "icon.svg").write_text(svg())
    (WEB / "icons").mkdir(exist_ok=True)
    png(192, 24).save(WEB / "icons" / "icon-192.png")
    png(512, 96).save(WEB / "icons" / "icon-512.png")  # extra padding keeps it inside maskable safe zone
    print("icons written")


if __name__ == "__main__":
    main()
