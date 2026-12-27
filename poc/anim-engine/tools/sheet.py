"""검수 이미지 모음판 생성.  python sheet.py out.png h label=path ..."""
import sys

from PIL import Image, ImageDraw, ImageFont

out, height = sys.argv[1], int(sys.argv[2])
items = [a.split("=", 1) for a in sys.argv[3:]]
try:
    font = ImageFont.truetype("/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc", max(height // 30, 16))
except OSError:
    font = ImageFont.load_default()
ims = []
for label, path in items:
    im = Image.open(path).convert("RGB")
    im = im.resize((round(im.width * height / im.height), height), Image.LANCZOS)
    d = ImageDraw.Draw(im)
    d.rectangle([0, 0, d.textlength(label, font=font) + 20, font.size + 16], fill=(20, 20, 24))
    d.text((10, 5), label, font=font, fill=(255, 255, 255))
    ims.append(im)
gap = 8
sheet = Image.new("RGB", (sum(i.width for i in ims) + gap * (len(ims) - 1), height), (40, 40, 44))
x = 0
for im in ims:
    sheet.paste(im, (x, 0))
    x += im.width + gap
sheet.save(out)
