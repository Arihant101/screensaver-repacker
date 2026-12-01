#!/usr/bin/env python3
"""
make_scr.py - build your own screensaver from photos + text (same format as the website's Create tab).

  python3 tools/make_scr.py player/player.scr MyScreensaver.scr photo1.jpg photo2.jpg \
      --text "Hello" --clock --seconds 8 --fade 1.5 --fit fill --textpos bounce

Images must be JPEG (Windows' built-in decoder reads JPEG/GIF/BMP); with Pillow installed,
other formats are converted and resized to fit 2048x2048 automatically.
"""
import argparse, io, struct, sys

MAGIC = b"SCRLAB01"

def payload(config, images):
    entries = [(0, config.encode("utf-8"))] + [(1, im) for im in images]
    body = b"".join(struct.pack("<II", k, len(d)) + d for k, d in entries)
    return struct.pack("<I", len(entries)) + body

def build(template, config, images):
    if template[-16:-8] == MAGIC:                    # rebuilding from an already-built file: strip old payload
        off = struct.unpack("<I", template[-8:-4])[0]
        template = template[:off]
    pay = payload(config, images)
    return template + pay + MAGIC + struct.pack("<II", len(template), len(pay))

def config_text(opts):
    lines = []
    for k, v in opts.items():
        if v is None: continue
        if isinstance(v, bool): v = int(v)
        v = str(v).replace("\r", "").replace("\n", "\x01")   # newlines in text travel as \x01
        lines.append(f"{k}={v}")
    return "\n".join(lines) + "\n"

def to_jpeg(path):
    data = open(path, "rb").read()
    try:
        from PIL import Image
    except ImportError:
        if data[:3] != b"\xff\xd8\xff": sys.exit(f"{path}: not a JPEG (install Pillow to convert other formats)")
        return data
    im = Image.open(io.BytesIO(data)).convert("RGB")
    im.thumbnail((2048, 2048))
    out = io.BytesIO(); im.save(out, "JPEG", quality=90); return out.getvalue()

def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("template"); ap.add_argument("out"); ap.add_argument("images", nargs="*")
    ap.add_argument("--seconds", type=float, default=7); ap.add_argument("--fade", type=float, default=1.5)
    ap.add_argument("--zoom", type=float, default=0.12); ap.add_argument("--no-kenburns", action="store_true")
    ap.add_argument("--fit", choices=["fill", "fit"], default="fill"); ap.add_argument("--no-shuffle", action="store_true")
    ap.add_argument("--bg", default="#000000"); ap.add_argument("--bg2")
    ap.add_argument("--text", default=""); ap.add_argument("--clock", action="store_true"); ap.add_argument("--date", action="store_true")
    ap.add_argument("--clock24", action="store_true"); ap.add_argument("--textsize", type=float, default=0.07)
    ap.add_argument("--textcolor", default="#ffffff"); ap.add_argument("--font", default="Segoe UI")
    ap.add_argument("--textpos", choices=["center", "bottom-left", "top-left", "bounce", "bottom-center"], default="bottom-left")
    ap.add_argument("--textspeed", type=float, default=0.12); ap.add_argument("--no-shadow", action="store_true"); ap.add_argument("--no-bold", action="store_true")
    a = ap.parse_args()
    cfg = config_text({"seconds": a.seconds, "fade": a.fade, "zoom": a.zoom, "kenburns": not a.no_kenburns, "fit": a.fit,
        "shuffle": not a.no_shuffle, "bg": a.bg, "bg2": a.bg2 or a.bg, "text": a.text, "clock": a.clock, "date": a.date,
        "clock24": a.clock24, "textsize": a.textsize, "textcolor": a.textcolor, "textpos": a.textpos, "shadow": not a.no_shadow,
        "textspeed": a.textspeed, "font": a.font, "bold": not a.no_bold})
    out = build(open(a.template, "rb").read(), cfg, [to_jpeg(p) for p in a.images])
    open(a.out, "wb").write(out)
    print(f"{a.out}: {len(out):,} bytes, {len(a.images)} image(s)")

if __name__ == "__main__":
    main()
