# three simple test photos with big numbers so slide changes are visible in screenshots
from PIL import Image, ImageDraw, ImageFont
cols = [((255, 94, 98), (255, 195, 113)), ((54, 209, 220), (91, 134, 229)), ((168, 224, 99), (86, 171, 47))]
for i, (a, b) in enumerate(cols):
    im = Image.new("RGB", (1600, 1000)); d = ImageDraw.Draw(im)
    for y in range(1000):
        t = y / 999; d.line([(0, y), (1600, y)], fill=tuple(int(a[k] + (b[k] - a[k]) * t) for k in range(3)))
    d.ellipse((600, 300, 1000, 700), outline=(255, 255, 255), width=24)
    try: f = ImageFont.truetype("arial.ttf", 260)
    except Exception: f = ImageFont.load_default()
    d.text((800, 500), str(i + 1), fill=(255, 255, 255), font=f, anchor="mm")
    im.save(f"img{i + 1}.jpg", quality=88)
