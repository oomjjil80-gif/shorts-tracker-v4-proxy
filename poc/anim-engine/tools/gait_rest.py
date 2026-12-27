"""서 있는 자세 외형·크기 비교. 사용: python gait_rest.py <out.json> [이전 버전 새 버전 비교그림]  (gait_rest.mjs 실행 뒤)"""
import json
import os
import sys

from PIL import Image, ImageChops

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")


def bbox(m, names):
    """관절 누적 위치를 더한 부위 점들의 전체 범위(캐릭터 좌표)"""
    joints = {j["name"]: j for j in m["joints"]}

    def world(n):
        t = joints[n]["t"]
        p = joints[n]["parent"]
        return t if not p else [a + b for a, b in zip(t, world(p))]

    pts = [[a + b for a, b in zip(q, world(p["joint"]))] for p in m["parts"] if names(p["name"]) for q in p["points"]]
    return [[round(min(q[i] for q in pts), 4) for i in range(3)], [round(max(q[i] for q in pts), 4) for i in range(3)]]


OLD, NEW = (sys.argv[2:4] if len(sys.argv) > 3 else ("1.1.0-rc1", "1.2.0-rc1"))
SHEET = sys.argv[4] if len(sys.argv) > 4 else os.path.join(ROOT, "out/v2/gait/rest_compare.png")
old, new = (json.load(open(os.path.join(ROOT, "assets", "masters-" + v, "masters.json")))["characters"] for v in (OLD, NEW))
legs = lambda n: any(k in n for k in ("_m_leg_", "_m_thigh_", "_m_shin_", "_m_ankle_", "_m_pelvis_"))
out = {
    "bbox_all_old": bbox(old["noob"], lambda n: True), "bbox_all_new": bbox(new["noob"], lambda n: True),
    "bbox_legs_old": bbox(old["noob"], legs), "bbox_legs_new": bbox(new["noob"], legs),
    "non_leg_parts_identical": [p for p in old["noob"]["parts"] if not legs(p["name"])] == [p for p in new["noob"]["parts"] if not legs(p["name"])],
    "expressions_identical": old["noob"]["expressions"] == new["noob"]["expressions"],
    "gubby_identical": old["gubby"]["parts"] == new["gubby"]["parts"] and old["gubby"]["joints"] == new["gubby"]["joints"],
    "rest_pixels": {},
}
strips = []
for yaw in (0, 45, 90, 180):
    a, b = (Image.open(os.path.join(ROOT, f"work/v2/gait/rest_{v}_{yaw}/f_0000.png")).convert("RGB") for v in (OLD, NEW))
    d = ImageChops.difference(a, b).convert("L")
    changed = d.point(lambda x: 255 if x > 40 else 0)
    n = sum(1 for x in changed.getdata() if x)
    body = sum(1 for x in ImageChops.difference(a, Image.new("RGB", a.size, a.getpixel((2, 2)))).convert("L").getdata() if x > 40)
    out["rest_pixels"][str(yaw)] = {"changed": n, "bbox": changed.getbbox()}
    mark = Image.composite(Image.new("RGB", a.size, "#ff00ff"), b, changed)
    strip = Image.new("RGB", (a.width * 3, a.height), "white")
    for i, im in enumerate((a, b, mark)):
        strip.paste(im, (i * a.width, 0))
    strips.append(strip)
sheet = Image.new("RGB", (strips[0].width, strips[0].height * len(strips)), "white")
for i, s in enumerate(strips):
    sheet.paste(s, (0, i * s.height))
sheet.resize((sheet.width // 2, sheet.height // 2)).save(SHEET)
json.dump(out, open(sys.argv[1], "w"), indent=1)
print(json.dumps(out))
