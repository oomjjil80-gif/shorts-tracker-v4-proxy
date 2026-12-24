"""PNG 여러 장을 라벨과 함께 모음판으로. python contact.py <out.png> <cols> <thumbW> <list.json>
list.json: [[png 경로, 라벨], ...]"""
import json
import sys

from PIL import Image, ImageDraw, ImageFont

out, cols, tw, listfile = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), sys.argv[4]
items = json.load(open(listfile))
font = ImageFont.truetype("/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc", max(13, tw // 16))
first = Image.open(items[0][0])
th = round(tw * first.height / first.width)
bar = max(22, tw // 9)
rows = (len(items) + cols - 1) // cols
sheet = Image.new("RGB", (cols * (tw + 6) + 6, rows * (th + bar + 6) + 6), "#20242b")
draw = ImageDraw.Draw(sheet)
for i, (path, label) in enumerate(items):
    x, y = 6 + (i % cols) * (tw + 6), 6 + (i // cols) * (th + bar + 6)
    sheet.paste(Image.open(path).convert("RGB").resize((tw, th), Image.LANCZOS), (x, y))
    draw.text((x + 4, y + th + 2), label, fill="#ffffff", font=font)
sheet.save(out)
