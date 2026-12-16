"""
tools/make_icons.py - rebuild every app icon from static/logo.png.

Run it again whenever the logo changes:
    python tools/make_icons.py        (needs: pip install pillow)

Writes (all square, so nothing is squashed in a tab or in the tray):
    static/favicon.ico          16-64 px, served at /favicon.ico
    static/icons/icon-*.png     16, 32, 48, 64 (tab / tray), 180 (apple-touch), 192 and 512 (web manifest)
    static/icons/maskable-512.png   full-bleed version for Android home-screen shapes
"""

from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
LOGO = ROOT / "static" / "logo.png"
OUT = ROOT / "static" / "icons"
BG = (23, 21, 18, 255)   # --bg in tokens.css, for the icons that cannot be transparent


def square(logo: Image.Image, margin: float) -> Image.Image:
    """Crop to the artwork, then centre it on a transparent square (margin = fraction of the side)."""
    logo = logo.crop(logo.getchannel("A").getbbox())
    side = max(logo.size)
    pad = round(side * margin)
    canvas = Image.new("RGBA", (side + 2 * pad, side + 2 * pad), (0, 0, 0, 0))
    canvas.paste(logo, ((canvas.width - logo.width) // 2, (canvas.height - logo.height) // 2), logo)
    return canvas


def on_background(img: Image.Image) -> Image.Image:
    flat = Image.new("RGBA", img.size, BG)
    flat.alpha_composite(img)
    return flat


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    logo = Image.open(LOGO).convert("RGBA")
    base = square(logo, 0.02)          # tight: small sizes need every pixel
    roomy = square(logo, 0.10)         # for places that crop or round the corners

    for size in (16, 32, 48, 64, 192, 512):
        base.resize((size, size), Image.LANCZOS).save(OUT / f"icon-{size}.png", optimize=True)
    on_background(roomy).resize((180, 180), Image.LANCZOS).save(OUT / "icon-180.png", optimize=True)   # iOS paints transparency black
    on_background(square(logo, 0.22)).resize((512, 512), Image.LANCZOS).save(OUT / "maskable-512.png", optimize=True)

    base.resize((64, 64), Image.LANCZOS).save(
        ROOT / "static" / "favicon.ico",
        sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64)],   # a browser asks for it on every cold load: keep it small
    )
    print("icons written to", OUT, "and static/favicon.ico")


if __name__ == "__main__":
    main()
