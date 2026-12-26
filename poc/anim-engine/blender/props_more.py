"""공개 무료 에셋(CC0)을 우리 소품 규격으로 바꿔 추가한다. 기존 소품과 겹치는 것은 넣지 않는다.
실행: python props_more.py <assets 폴더> <원본 에셋 폴더> [--register]
출력: env/props/<key>.glb, --register 이면 env/registry.json 에 새 소품만 더한다
role: use = 들기·먹기·앉기 등 기존 상호작용 규격으로 쓴다 / decor = 외형만 있는 배치용"""
import json
import os
import sys

ARGV = sys.argv[1:]
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_env as base  # noqa: E402
import kit  # noqa: E402
from build_env import WHITE, WOOD, WOOD_D, B, Model  # noqa: E402

OUT, SRC = os.path.abspath(ARGV[0]), os.path.abspath(ARGV[1])
L = []
REDS = {"#f86a42": "#e4564f", "#d8584c": "#c9443e"}
LOG = {"#f2be9e": "#a8713f", "#fbedde": "#e3bd84"}


def item(key, name, group, src, size, axis=1, role="use", rough=0.5, yaw=0, rot=None, colors=None, **meta):
    """size: 맞출 크기(m), axis: 0 너비·1 높이·2 깊이 가운데 그 크기로 맞출 축"""
    L.append((key, name, group, src, size, axis, role, rough, yaw, rot, colors, meta))


def bites(size, r=0.3, tilt=None):
    """먹는 방법: 뒤쪽(입 쪽) 가장자리부터 다섯 입. 크기에 비례한다"""
    w, h, d = size
    e = dict(r=round(max(0.05, r * max(w, d)), 3), **{"from": [0, round(h * 0.55, 3), round(-d * 0.46, 3)]}, crumb="crumb",
             spots=[[round(a * w, 3), round(b * h, 3), round(c * d, 3)] for a, b, c in ((0.03, 0, 0), (0.33, 0.05, 0.17), (-0.33, 0.05, 0.17), (0.08, 0.1, 0.42), (-0.25, 0.1, 0.6))])
    return dict(e, tilt=tilt) if tilt else e


# ── 음식(들기·건네기·먹기)
item("apple", "빨간 사과", "음식·음료", "lib/apple", 0.24, 0, eat=0.36, rough=0.3, soft=2)
item("banana", "통바나나", "음식·음료", "lib/banana", 0.44, 2, eat=0.3, soft=2)
item("donut", "도넛", "음식·음료", "lib/donut", 0.32, 2, eat=0.32, rough=0.35, soft=2)
item("hot_dog", "핫도그", "음식·음료", "lib/hot_dog", 0.42, 0, yaw=90, eat=0.3, soft=2)
item("fries", "감자튀김", "음식·음료", "lib/fries", 0.36, 1, eat=0.36)
item("cupcake", "컵케이크", "음식·음료", "lib/cupcake", 0.30, 1, eat=0.42, soft=2)
item("cookie", "초코 쿠키", "음식·음료", "lib/cookie", 0.24, 2, rot=(0, 0, 0), eat=0.34, soft=2)
item("taco", "타코", "음식·음료", "lib/taco", 0.40, 0, yaw=90, eat=0.32, soft=2)
item("sushi", "초밥", "음식·음료", "lib/sushi", 0.24, 2, eat=0.42, soft=2)
item("cheese", "치즈 덩어리", "음식·음료", "lib/cheese", 0.40, 0, eat=0.32, smooth=75)
item("watermelon", "수박", "음식·음료", "lib/watermelon", 0.50, 0, rough=0.35, smooth=75)
item("ketchup", "케첩 병", "음식·음료", "kr/ketchup", 0.34, 1, rough=0.3, smooth=75)
item("mustard", "머스터드 병", "음식·음료", "kr/mustard", 0.34, 1, rough=0.3, smooth=75)
# ── 주방용품
item("kettle", "주전자", "주방용품", "tt/kettle", 0.30, 1, rough=0.25, grip="top", soft=1)
item("frying_pan", "프라이팬", "주방용품", "kr/pan_A", 0.12, 1, rough=0.35, grip="edge")
item("cutting_board", "도마", "주방용품", "kr/cuttingboard", 0.50, 0)
item("jar", "유리 양념병", "주방용품", "kr/jar_A_medium", 0.30, 1, rough=0.25)
item("toaster", "토스터", "주방용품", "tt/toaster", 0.26, 1, rough=0.3)
item("dish_rack", "식기 건조대", "주방용품", "tt/dish-rack", 0.52, 0, role="decor")
item("coffee_machine", "커피 머신", "주방용품", "kn/coffee-machine", 0.46, 1, role="decor", rough=0.3, colors={"#a3b6b6": "#3a434e", "#dfeaec": "#b9c2cc"})
# ── 가구·가전
item("armchair", "안락의자", "가구·가전", "tt/armchair", 1.0, 1, seats=True, rough=0.85, colors={"#f8e7da": "#f0a868"})
item("rocking_chair", "흔들의자", "가구·가전", "tt/rocking-chair", 1.12, 1, role="decor")
item("stool", "둥근 스툴", "가구·가전", "kf/stool", 0.50, 1, seats=True)
item("bookcase", "책장", "가구·가전", "tt/bookcase", 1.95, 1, role="decor")
item("nightstand", "협탁", "가구·가전", "tt/nightstand", 0.52, 1, role="decor")
item("chest_of_drawers", "서랍장", "가구·가전", "tt/chest-of-drawers", 0.95, 1, role="decor")
item("wardrobe", "옷장", "가구·가전", "kn/wardrobe", 2.1, 1, role="decor", colors={"#f3cca8": WOOD, "#dfeaec": "#f4e3c2"})
item("table_lamp", "탁상 램프", "가구·가전", "tt/table-lamp", 0.44, 1, role="decor", colors={"#f39932": "#ffe9a8", "#f8e9b9": "#fff0c2"}, light=0.8)
item("floor_lamp", "스탠드 조명", "가구·가전", "tt/floor-lamp", 1.55, 1, role="decor", colors={"#f8e4d5": "#ffe9a8"}, light=0.86)
item("standing_clock", "괘종시계", "가구·가전", "tt/standing-clock", 1.95, 1, role="decor")
item("laptop", "노트북", "가구·가전", "kn/laptop", 0.44, 0, rough=0.35, colors={"#96a7a7": "#5b6573", "#dfeaec": "#b9c2cc"})
item("radio", "라디오", "가구·가전", "kn/radio", 0.40, 0, rough=0.4, grip="top", colors={"#f3cca8": "#e4564f", "#dfeaec": "#f4e3c2", "#a3b6b6": "#8b97a5"})
item("fireplace", "벽난로", "가구·가전", "tt/fireplace", 1.35, 1, role="decor", rough=0.8)
# ── 장난감
item("rubber_duck", "고무 오리", "장난감", "tt/rubber-duck", 0.26, 1, rough=0.3)
item("toy_fire_truck", "장난감 소방차", "장난감", "lib/firetruck", 0.44, 2, rough=0.3, colors=REDS)
item("toy_tractor", "장난감 트랙터", "장난감", "lib/tractor", 0.40, 2, rough=0.35)
item("play_tent", "놀이 텐트", "장난감", "lib/tent", 1.15, 1, role="decor", rough=0.95, colors={"#f19398": "#f59ab5", "#ffc5a7": WOOD})
# ── 학교용품
item("book", "두꺼운 책", "학교용품", "kf/book", 0.36, 2, rough=0.8)
item("book_stack", "책 더미", "학교용품", "tt/book-stack", 0.40, 0, rough=0.8)
item("pencil_cup", "연필꽂이", "학교용품", "kf/pencil-cup", 0.26, 1)
item("alarm_clock", "자명종", "학교용품", "tt/alarm-clock", 0.26, 1, rough=0.35)
item("desk_lamp", "책상 스탠드", "학교용품", "tt/desk-lamp", 0.48, 1, role="decor", rough=0.35)
# ── 상점 진열품
item("crate_tomatoes", "토마토 상자", "상점 진열품", "kr/crate_tomatoes", 0.52, 0)
item("crate_lettuce", "양상추 상자", "상점 진열품", "kr/crate_lettuce", 0.52, 0)
item("crate_potatoes", "감자 상자", "상점 진열품", "kr/crate_potatoes", 0.52, 0)
item("menu_board", "메뉴 입간판", "상점 진열품", "kr/menu", 0.80, 1, role="decor", colors={"#838e93": "#5a4634", "#687175": "#2b2f36", "#a1afb4": WOOD_D})
# ── 거리 시설물
item("fire_hydrant", "소화전", "거리 시설물", "kc/firehydrant", 0.72, 1, role="decor", rough=0.35)
item("traffic_light", "교통 신호등", "거리 시설물", "kc/trafficlight_A", 3.5, 1, role="decor", rough=0.4)
item("dumpster", "대형 쓰레기 수거함", "거리 시설물", "kc/dumpster", 1.15, 1, role="decor")
item("mailbox", "우편함", "거리 시설물", "tt/mailbox", 1.15, 1, role="decor", rough=0.4)
# ── 자동차·이동수단
for k, n, s, h in (("taxi", "택시", "taxi", 1.62), ("police_car", "경찰차", "police_car", 1.50), ("ambulance", "구급차", "ambulance", 2.05), ("fire_truck", "소방차", "firetruck", 2.05),
                   ("delivery_van", "배달 트럭", "delivery_van", 1.92), ("garbage_truck", "청소차", "garbage_truck", 1.95)):
    item(k, n, "자동차·이동수단", f"lib/{s}", h, 1, role="decor", rough=0.28, colors=REDS if s == "firetruck" else None)
# ── 자연환경
item("boulder", "큰 바위", "자연환경", "lib/rock_large", 0.55, 1, role="decor", rough=0.95, colors={"#f2be9e": "#a9a49c", "#73eddd": "#6fa35a"}, soft=2)
item("fallen_log", "통나무", "자연환경", "lib/log", 1.35, 0, seats=[-0.35, 0.35], rough=0.9, colors=LOG, soft=2)
item("tree_stump", "나무 그루터기", "자연환경", "lib/stump", 0.46, 1, seats=True, rough=0.9, colors=LOG, soft=2)
item("mushroom", "빨간 버섯", "자연환경", "lib/mushroom_red", 0.30, 1, rough=0.5, colors={"#f19398": "#e4564f"}, smooth=75)
item("pumpkin", "호박", "자연환경", "lib/pumpkin", 0.42, 0, rough=0.45, soft=2)
item("monstera", "몬스테라 화분", "자연환경", "tt/monstera", 1.35, 1, role="decor", rough=0.55)
item("cactus_pot", "선인장 화분", "자연환경", "tt/cactus-pot", 0.34, 1, rough=0.8)


def file(name):
    k, n = name.split("/", 1)
    return os.path.join(SRC, k, n + (".gltf" if k in ("kc", "kr") else ".glb"))


def woods(path):
    import colorsys
    out = {}
    for c, *_ in kit.read(path):
        h, l, s = colorsys.rgb_to_hls(*(int(c[i:i + 2], 16) / 255 for i in (1, 3, 5)))
        if 0.03 < h < 0.12 and 0.25 < s < 0.82 and 0.25 < l < 0.76:
            out[c] = WOOD if l > 0.56 else WOOD_D
    return out


def main():
    os.makedirs(os.path.join(OUT, "env/props"), exist_ok=True)
    made = {}
    for key, name, group, src, size, axis, role, rough, yaw, rot, colors, meta in L:
        path = file(src)
        if meta.get("soft"):
            path = kit.soft(path, meta["soft"])
        lo, hi = kit.size(path)
        ext = [hi[0] - lo[0], hi[2] - lo[2], hi[1] - lo[1]]
        s = size / ext[axis]
        m = Model(key)
        furniture = group == "가구·가전" or key in ("cutting_board", "crate_tomatoes", "crate_lettuce", "crate_potatoes", "mailbox")
        kit.add(m, path, (0, 0, 0), yaw, s, colors={**(woods(path) if furniture else {}), **(colors or {})}, rough=rough, rot=rot, smooth=meta.get("smooth", 38))
        info = m.export(os.path.join(OUT, "env/props", key + ".glb"), f"P_{key}")
        lo, hi = info["min"], info["max"]
        dim = [round(hi[i] - lo[i], 4) for i in range(3)]
        use = role == "use"
        seats = meta.get("seats")
        g = meta.get("grip")
        grip = None if not use or seats else [0, round(dim[1] * 0.92, 3), 0] if g == "top" else [round(hi[0] * 0.85, 3), round(dim[1] * 0.6, 3), 0] if g == "edge" else [0, round(dim[1] / 2, 3), 0]
        e = dict(id=f"GA-PROP-{key.upper()}", version="1.0.0", name=name, category=group, role=role, glb=f"env/props/{key}.glb", root=f"P_{key}", size=dim, bounds=[lo, hi], pivot="floor-center",
                 materials=info["materials"], collision=[[lo, hi]], grip=grip, use=[0, round(dim[1] * 0.6, 3), 0] if use else None, openable=None, movable=use and not seats,
                 nodes=[], nodePivots={}, triangles=info["triangles"], bytes=info["bytes"], source=src)
        if seats:
            e["seats"] = dict(x=seats if isinstance(seats, list) else [0])
            e["use"] = [0, SEAT.get(key, round(dim[1], 3)), 0.05 if key == "armchair" else 0]
        if meta.get("eat"):
            e["eat"] = bites(dim, meta["eat"])
        if use and not seats and dim[0] <= 0.34 and dim[1] <= 0.45:
            e["oneHand"] = True
        if meta.get("light"):
            e["light"] = [0, round(dim[1] * meta["light"], 3), 0]
        made[key] = e
    if "--register" in ARGV:  # 기존 소품은 그대로 두고 새 것만 더한다
        file_ = os.path.join(OUT, "env/registry.json")
        reg = json.load(open(file_))
        taken = [k for k in made if k in reg["props"] and not reg["props"][k].get("source")]
        if taken:
            raise SystemExit(f"기존 소품과 이름이 겹칩니다: {taken}")
        reg["props"] = {**{k: v for k, v in reg["props"].items() if not v.get("source")}, **made}
        reg["version"] = "1.4.0"
        json.dump(reg, open(file_, "w"), ensure_ascii=False, separators=(",", ":"))
    print("소품", len(made), "삼각형", {k: v["triangles"] for k, v in made.items()})


SEAT = {"armchair": 0.46}
if __name__ == "__main__":
    main()
