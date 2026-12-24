"""motion 2 Scene JSON 생성: 동작 카탈로그, 표정·배경·소품·카메라 검수, 콘텐츠 영상 2편."""
import json
import math
import os

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "v2")
ROOT = os.path.dirname(HERE)
NOOB, GUBBY = "GA-CHAR-NOOB@1.1.0-rc1", "GA-CHAR-GUBBY@1.1.0-rc1"
with open(os.path.join(ROOT, "assets", "env", "registry.json")) as fh:
    REG = json.load(fh)


def meta(sid, title, duration, fps=24, w=720, h=1280):
    return {"id": sid, "title": title, "fps": fps, "duration": round(duration, 3), "width": w, "height": h, "motion": 2}


def scene(sid, title, duration, actors, shots, background=None, props=(), **kw):
    bg = REG["backgrounds"].get(background) if background else None
    env = {"background": bg["sky"] if bg else "#dfe9f2", "ambient": bg["ambient"] if bg else {"color": "#e2e8f6", "intensity": 0.72},
           "sun": bg["sun"] if bg else {"color": "#fffaf3", "intensity": 1.75, "azimuth": 24, "elevation": 50},
           "ground": None if bg else {"color": "#d9dee6", "size": 40, "roughness": 0.95}, "static": []}
    out = {"schema": "globloani.scene/1", "meta": meta(sid, title, duration, **kw), "background": background,
           "environment": env, "camera": {"shots": shots}, "actors": actors, "props": list(props)}
    with open(os.path.join(OUT, sid + ".json"), "w") as fh:
        json.dump(out, fh, ensure_ascii=False, indent=1)
    return out


def C(action, t0, t1, **kw):
    return dict(action=action, t0=round(t0, 3), t1=round(t1, 3), **kw)


def E(t, name, **kw):
    return dict(t=round(t, 3), name=name, **kw)


def shot(t0, t1, preset, subjects, **kw):
    return dict(t0=round(t0, 3), t1=round(t1, 3), preset=preset, subjects=subjects, **kw)


def ahead(pos, yaw, forward, right=0.0, y=0.0):
    """배우 기준 앞·오른쪽 거리 → 월드 좌표."""
    a = math.radians(yaw)
    return [round(pos[0] + math.sin(a) * forward - math.cos(a) * right, 3), y,
            round(pos[1] + math.cos(a) * forward + math.sin(a) * right, 3)]


os.makedirs(OUT, exist_ok=True)

# ── 1. 동작 카탈로그: 동작을 하나씩 이어서 실행 (검증·검수용) ─────────────
CATALOG_NAMES = {}


def catalog_noob():
    pos, yaw = [-0.5, 0.4], 22
    clips, shots, marks, expr = [], [], [], [E(0, "default")]
    t = 0.4
    props = {p: {"id": p, "asset": p, "visible": False, "pos": [0, -5, 0], "track": []} for p in ("ball", "icecream", "gift_box", "cup")}

    def add(name, dur, *extra_clips, preset="full_front", subjects=("noob",), az=None, **kw):
        nonlocal t
        clips.append(C(name, t, t + dur, **{"face": yaw, **kw}))
        s = shot(t - 0.2, t + dur + 0.2, preset, list(subjects))
        if az is not None:
            s["azimuth"] = az
        shots.append(s)
        marks.append({"action": name, "t": round(t + dur * 0.62, 3), "t0": round(t, 3), "t1": round(t + dur, 3)})
        t0 = t
        t += dur + 0.4
        return t0

    add("idle", 1.2)
    add("walk", 1.8, to=[0.7, 0.4], face=90, az=25)
    add("run", 1.2, to=[-0.6, 0.4], face=-90, az=-25)
    pos = [-0.6, 0.4]
    add("stop", 0.9)
    add("turn", 1.1, face=120)
    t0 = t
    add("jump", 1.2)
    add("land", 1.0)
    add("sit", 1.6, az=50)
    add("standup", 1.3, az=50)
    add("fall", 1.3, az=45, fadeOut=0.05)
    add_t = add("getup", 1.8, az=45, fadeIn=0.05)
    clips[-2]["t1"] = round(add_t, 3)  # 넘어진 자세에서 바로 일어난다
    add("wave", 1.6)
    add("clap", 1.6)
    add("point", 1.3, az=20)
    # 집기 → 내려놓기
    ball = ahead(pos, yaw, 0.66, 0.34, 0.0)
    props["ball"].update(visible=True, pos=ball)
    t0 = add("pickup", 1.5, target={"prop": "ball"}, contact=0.6, az=55)
    pick = t0 + 0.9
    spot = [ball[0], 0.16, ball[2]]
    t0 = add("putdown", 1.5, target={"point": spot}, contact=0.6, az=55)
    props["ball"]["track"] = [{"t0": round(pick, 3), "t1": round(t0 + 0.9, 3), "attach": {"actor": "noob", "at": "hand_R"}}]
    # 건네기
    t0 = add("give", 1.4, az=45)
    props["icecream"]["track"].append({"t0": round(t0 - 0.1, 3), "t1": round(t0 + 1.5, 3), "visible": True, "attach": {"actor": "noob", "at": "hand_R"}})
    props["icecream"]["track"].append({"t": round(t0 + 1.55, 3), "visible": False})
    # 받기
    t0 = add("receive", 1.5, az=40)
    start = ahead(pos, yaw, 1.5, 0.0, 0.9)
    mid = ahead(pos, yaw, 0.62, 0.0, 0.92)
    props["gift_box"]["track"] = [{"t": round(t0, 3), "set": start, "visible": True},
                                  {"t0": round(t0 + 0.1, 3), "t1": round(t0 + 0.7, 3), "move": mid},
                                  {"t0": round(t0 + 0.7, 3), "t1": round(t0 + 1.55, 3), "attach": {"actor": "noob", "at": "chest"}, "offset": [0, 0.22, 0.6]},
                                  {"t": round(t0 + 1.6, 3), "visible": False}]
    t0 = add("eat", 2.0, az=50, preset="upper_body")
    props["icecream"]["track"].append({"t0": round(t0 - 0.2, 3), "t1": round(t0 + 2.1, 3), "visible": True, "attach": {"actor": "noob", "at": "hand_R"}})
    props["icecream"]["track"].append({"t": round(t0 + 2.15, 3), "visible": False})
    t0 = add("drink", 1.8, az=50, preset="upper_body")
    props["cup"]["track"] = [{"t0": round(t0 - 0.2, 3), "t1": round(t0 + 0.45, 3), "visible": True, "attach": {"actor": "noob", "at": "hand_R"}},
                             {"t0": round(t0 + 0.45, 3), "t1": round(t0 + 1.55, 3), "attach": {"actor": "noob", "at": "hand_R"}, "tilt": [-34, 0, 0]},
                             {"t0": round(t0 + 1.55, 3), "t1": round(t0 + 1.9, 3), "attach": {"actor": "noob", "at": "hand_R"}},
                             {"t": round(t0 + 1.95, 3), "visible": False}]
    add("nod", 1.4, preset="upper_body")
    add("shake", 1.4, preset="upper_body")
    add("bow", 1.7, az=45)
    add("lookback", 1.5, face=yaw - 135, az=yaw)
    add("recoil", 1.2, to=ahead(pos, yaw, -0.45)[0::2], az=40)
    pos = ahead(pos, yaw, -0.45)[0::2]
    t0 = add("laugh", 1.6)
    expr += [E(t0, "happy"), E(t0 + 1.7, "default")]
    t0 = add("cry", 2.0, preset="upper_body")
    expr += [E(t0, "cry"), E(t0 + 2.1, "default")]
    t0 = add("angry", 1.8)
    expr += [E(t0, "angry"), E(t0 + 1.9, "default")]
    add("kick", 1.1, az=55)
    add("slip", 1.5, az=55)
    actors = [{"id": "noob", "master": NOOB, "start": {"pos": [-0.5, 0.4], "yaw": yaw}, "clips": clips, "expressions": expr}]
    s = scene("catalog_noob", "동작 MASTER 30종 (뉴비)", t + 0.4, actors, shots, props=list(props.values()), w=360, h=640)
    s["marks"] = marks
    with open(os.path.join(OUT, "catalog_noob.json"), "w") as fh:
        json.dump(s, fh, ensure_ascii=False, indent=1)


def catalog_gubby():
    yaw = 30
    clips, shots, marks, expr, nclips = [], [], [], [E(0, "default")], []
    t = 0.4
    pos = [-0.3, 0.6]

    def add(name, dur, preset="full_front", subjects=("gubby",), az=None, **kw):
        nonlocal t
        clips.append(C(name, t, t + dur, **{"face": yaw, **kw}))
        s = shot(t - 0.2, t + dur + 0.2, preset, list(subjects))
        if az is not None:
            s["azimuth"] = az
        shots.append(s)
        marks.append({"action": name, "t": round(t + dur * 0.62, 3), "t0": round(t, 3), "t1": round(t + dur, 3)})
        t0 = t
        t += dur + 0.4
        return t0

    add("idle", 1.2)
    add("walk", 1.8, to=[0.7, 0.6], face=90, az=35)
    add("run", 1.2, to=[-0.5, 0.6], face=-90, az=-35)
    add("stop", 0.9, az=35)
    add("turn", 1.1, face=110)
    t0 = t
    nclips.append(C("walk", t0, t0 + 2.2, to=[0.3, -0.5], face=90))
    add("follow", 2.4, follow="noob", offset=[-0.9, 1.0], lag=0.3, maxSpeed=1.8, face=90, preset="two_shot", subjects=("gubby", "noob"))
    add("jump", 1.1, height=0.4, az=40)
    add("land", 0.9, height=0.34, az=40)
    add("sit", 1.5, az=60)
    add("lie", 1.6, az=55, fadeOut=0.05)
    g = add("getup", 1.2, az=55, fadeIn=0.05)
    clips[-2]["t1"] = round(g, 3)
    add("tilt", 1.3)
    add("bow", 1.4, az=50)
    add("earsUp", 1.0)
    add("earsDown", 1.4)
    add("wag", 1.6, az=140)
    add("sniff", 1.7, az=55)
    e = add("eat", 1.8, az=55)
    add("recoil", 1.1, dist=0.4, dir=yaw + 180, az=55)
    t0 = add("joy", 1.8)
    expr += [E(t0, "happy")]
    nclips.append(C("idle", t0, t0 + 1.8, face=0))
    actors = [{"id": "gubby", "master": GUBBY, "start": {"pos": pos, "yaw": yaw}, "clips": clips, "expressions": expr},
              {"id": "noob", "master": NOOB, "start": {"pos": [-1.9, -0.5], "yaw": 90}, "clips": nclips, "expressions": [E(0, "default")]}]
    for sh, mk in zip(shots, marks):
        if mk["action"] != "follow":
            sh["hide"] = ["noob"]
    at_e = next(m for m in marks if m["action"] == "eat")
    food = {"id": "carrot", "asset": "carrot", "pos": [0, -5, 0], "visible": False, "track": [
        {"t0": round(e, 3), "t1": round(at_e["t1"], 3), "attach": {"actor": "gubby", "at": "mouth"}, "tilt": [0, 0, 86]},
        {"t": round(e, 3), "visible": True},
        {"t0": round(e + 0.7, 3), "t1": round(at_e["t1"], 3), "squash": {"node": "*", "range": [1, 0.3]}},
        {"t": round(at_e["t1"] + 0.05, 3), "visible": False}]}
    s = scene("catalog_gubby", "동작 MASTER 20종 (구비)", t + 0.4, actors, shots, props=[food], w=360, h=640)
    s["marks"] = marks
    with open(os.path.join(OUT, "catalog_gubby.json"), "w") as fh:
        json.dump(s, fh, ensure_ascii=False, indent=1)


catalog_noob()
catalog_gubby()

# ── 2. 표정 검수: 1초마다 표정 하나 ─────────────────────────────────────
ORDER = ["default", "smile", "happy", "surprise", "flustered", "sad", "cry", "angry", "sulky", "suspicious",
         "scared", "tired", "disappointed", "playful", "satisfied"]
for key, master in (("noob", NOOB), ("gubby", GUBBY)):
    scene(f"expr_{key}", f"표정 MASTER 15종 ({key})", len(ORDER), [
        {"id": key, "master": master, "start": {"pos": [0, 0], "yaw": 0},
         "clips": [C("idle", 0, len(ORDER))], "expressions": [E(i, n, blend=0.05) for i, n in enumerate(ORDER)]}],
        [shot(0, len(ORDER), "face_closeup", [key], part="head", azimuth=0, fill=0.74, smooth=0)], fps=4, w=360, h=360)

# ── 3. 배경 검수: 배경마다 두 캐릭터를 세워 크기감을 본다 ────────────────
for name, bg in REG["backgrounds"].items():
    cx = bg["slots"]["center"]
    scene(f"bg_{name}", bg["name"], 1, [
        {"id": "noob", "master": NOOB, "start": {"pos": [cx[0] + 0.45, cx[2] - 0.1], "yaw": -12}, "clips": [C("idle", 0, 1)], "expressions": [E(0, "smile", blend=0.01)]},
        {"id": "gubby", "master": GUBBY, "start": {"pos": [cx[0] - 0.55, cx[2] + 0.35], "yaw": 18}, "clips": [C("idle", 0, 1)]}],
        [shot(0, 1, "two_shot", ["noob", "gubby"], fill=0.56, elevation=13, offset=[0, 0.3], azimuth=0)], background=name, fps=1)

# ── 4. 소품 검수: 1프레임에 소품 하나 ────────────────────────────────────
keys = list(REG["props"])
scene("props", "소품 MASTER 30종", len(keys), [], [shot(i, i + 1, "prop_closeup", [k], fill=0.82, smooth=0) for i, k in enumerate(keys)],
      props=[{"id": k, "asset": k, "visible": False, "pos": [0, 0, 0],
              "track": [{"t": i, "visible": True}, {"t": i + 1, "visible": False}]} for i, k in enumerate(keys)], fps=1, w=360, h=360)

# ── 5. 카메라 프리셋 10종 ───────────────────────────────────────────────
PRE = ["full_front", "full_side", "upper_body", "face_closeup", "two_shot", "follow", "prop_closeup", "slow_zoom_in", "snap_zoom", "reaction"]
subj = {"two_shot": ["noob", "gubby"], "prop_closeup": ["toy_box"], "slow_zoom_in": ["noob", "gubby"], "follow": ["noob"],
        "reaction": ["gubby"], "face_closeup": ["noob"]}
def hide_others(subjects):
    """프리셋 시연: 컷의 대상이 아닌 배우는 화면에서 뺀다."""
    hidden = [a for a in ("noob", "gubby") if a not in subjects]
    return {"hide": hidden} if hidden else {}


scene("cameras", "카메라 프리셋 10종", 2 * len(PRE), [
    {"id": "noob", "master": NOOB, "start": {"pos": [0.5, 0.2], "yaw": -18}, "clips": [C("idle", 0, 9.5), C("walk", 10, 12, to=[-0.2, 0.7]), C("wave", 14, 16, face=-18)],
     "expressions": [E(0, "smile"), E(16, "surprise"), E(18, "playful")]},
    {"id": "gubby", "master": GUBBY, "start": {"pos": [-0.6, 0.5], "yaw": 25}, "clips": [C("idle", 0, 18), C("tilt", 18, 20)],
     "expressions": [E(0, "default"), E(18, "satisfied")]}],
    [shot(2 * i, 2 * i + 2, p, subj.get(p, ["noob"]), **hide_others(subj.get(p, ["noob"]))) for i, p in enumerate(PRE)], background="kids_room", w=360, h=640)

# ── 6. 콘텐츠 A: 냉장고 속 케이크 ───────────────────────────────────────
TABLE = [0.0, 0.36]
shelf = [1.45, 0.705, -1.6]
on_table = [0.06, 0.462, 0.36]
props_a = [
    {"id": "fridge", "asset": "fridge", "pos": [1.45, 0, -1.62], "track": [{"t0": 1.95, "t1": 2.75, "open": [0, 1]}]},
    {"id": "low_table", "asset": "living_table", "pos": [TABLE[0], 0, TABLE[1]], "track": []},
    {"id": "cake", "asset": "cake", "pos": shelf, "track": [
        {"t0": 5.35, "t1": 7.48, "attach": {"actor": "noob", "at": "both"}},
        {"t0": 9.25, "t1": 9.45, "squash": {"node": "cake", "range": [1, 0.66]}},
        {"t0": 9.6, "t1": 9.8, "squash": {"node": "cake", "range": [0.66, 0.36]}},
        {"t": 10.05, "hide": ["cake"]}]},
    {"id": "spoon", "asset": "spoon", "pos": [-0.55, 0.94, -1.53], "yaw": 180, "track": [{"t0": 9.87, "t1": 15.5, "attach": {"actor": "noob", "at": "hand_R"}}]},
]
actors_a = [
    {"id": "noob", "master": NOOB, "start": {"pos": [2.2, 0.75], "yaw": -168}, "clips": [
        C("walk", 0.0, 1.5, to=[2.05, -0.62]),
        C("idle", 1.5, 3.55, face=-151),
        C("pickup", 1.5, 2.35, face=-151, target={"prop": "fridge"}, contact=0.62),
        C("surprise", 3.55, 4.3, face=-8, intensity=0.62),
        C("walk", 4.3, 4.9, to=[0.96, -0.9]),
        C("idle", 4.9, 5.75, face=145),
        C("pickup", 4.8, 5.8, face=145, target={"prop": "cake"}, hand="both", contact=0.56),
        C("walk", 5.9, 7.0, to=[0.99, 0.32]),
        C("putdown", 7.05, 8.0, face=-88, target={"point": on_table, "of": "cake"}, hand="both", contact=0.45),
        C("nod", 8.05, 8.55, face=-60),
        C("walk", 8.55, 9.0, to=[0.78, -0.38]),
        C("walk", 9.0, 9.6, to=[-0.55, -0.95]),
        C("pickup", 9.55, 10.25, face=180, target={"prop": "spoon"}, contact=0.45),
        C("lookback", 10.3, 10.72, face=180),
        C("walk", 10.72, 11.05, to=[-0.5, -0.48]),
        C("recoil", 11.05, 11.65, face=16),
        C("walk", 12.3, 13.0, to=[0.5, -0.4]),
        C("cry", 13.0, 15.0, face=4),
    ], "expressions": [E(0, "smile"), E(3.5, "surprise"), E(3.95, "happy"), E(8.0, "satisfied"), E(10.3, "default"),
                        E(10.95, "surprise"), E(12.3, "disappointed"), E(13.0, "cry")]},
    {"id": "gubby", "master": GUBBY, "start": {"pos": [-0.35, 1.3], "yaw": 80}, "clips": [
        C("walk", 0.0, 1.5, to=[0.35, 1.12]),
        C("tilt", 2.2, 3.4, face=70),
        C("joy", 5.9, 7.0, face=60),
        C("walk", 7.0, 8.2, to=[-0.76, 0.4]),
        C("sniff", 8.2, 9.0, face=90),
        C("eat", 9.05, 10.45, face=90, target={"of": "cake"}),
        C("sit", 10.6, 11.65, face=25),
        C("lookAway", 11.65, 12.55, face=25),
        C("wag", 12.7, 15.0, face=30),
    ], "expressions": [E(0, "default"), E(2.3, "smile"), E(5.9, "happy"), E(8.2, "playful"), E(10.4, "satisfied"),
                        E(11.6, "suspicious"), E(12.5, "satisfied")],
     "fx": [{"kind": "cream", "t0": 9.85, "t1": 16}]},
]
shots_a = [
    shot(0.0, 1.55, "follow", ["noob", "gubby"], azimuth=-2, fill=0.92),
    shot(1.55, 2.75, "upper_body", ["noob"], azimuth=38, fill=0.74, elevation=9),
    shot(2.75, 3.55, "prop_closeup", ["cake"], azimuth=10, fill=0.56, elevation=14, hide=["noob"]),
    shot(3.55, 4.35, "snap_zoom", ["noob"], azimuth=-6, part="upper"),
    shot(4.35, 5.85, "two_shot", ["noob", "cake"], azimuth=55, fill=0.86, elevation=16),
    shot(5.85, 8.6, "two_shot", ["noob", "gubby", "cake"], azimuth=-4, elevation=14, fill=0.96),
    shot(8.6, 10.45, "slow_zoom_in", ["gubby", "cake"], azimuth=42, fill=[0.7, 0.9], elevation=15),
    shot(10.45, 11.05, "upper_body", ["noob"], azimuth=6, fill=0.74),
    shot(11.05, 11.65, "snap_zoom", ["noob"], azimuth=14, part="head", fill=[0.48, 0.72]),
    shot(11.65, 12.55, "reaction", ["gubby"], azimuth=16, fill=[0.55, 0.66]),
    shot(12.55, 13.75, "slow_zoom_in", ["noob", "gubby", "cake"], azimuth=2, elevation=13, fill=[0.9, 0.98]),
    shot(13.75, 15.0, "slow_zoom_in", ["noob"], azimuth=4, part="upper", elevation=6, fill=[0.66, 0.84]),
]
scene("video_a", "냉장고 속 케이크", 15.0, actors_a, shots_a, background="kitchen", props=props_a)

# ── 7. 콘텐츠 B: 공을 가져오는 구비 ─────────────────────────────────────
ball_land = [1.95, 0.0, -0.75]
carrot_at = [2.42, 0.072, -0.12]
drop_at = [-0.26, 0.072, 1.16]
props_b = [
    {"id": "ball", "asset": "ball", "pos": [0, -5, 0], "track": [
        {"t0": 0.0, "t1": 2.55, "attach": {"actor": "noob", "at": "hand_R"}},
        {"t0": 2.55, "t1": 3.45, "move": ball_land, "arc": 0.9, "ease": "linear", "roll": 400},
        {"t0": 3.45, "t1": 3.85, "move": [2.2, 0.0, -0.95], "arc": 0.18, "ease": "linear", "roll": 180}]},
    {"id": "carrot", "asset": "carrot", "pos": carrot_at, "rotation": [0, 0, 84], "track": [
        {"t": 0.0, "set": carrot_at, "rotation": [0, 0, 84]},
        {"t0": 6.22, "t1": 8.35, "attach": {"actor": "gubby", "at": "mouth"}, "tilt": [0, 0, 86]},
        {"t0": 8.35, "t1": 8.65, "move": drop_at},
        {"t": 8.65, "rotation": [0, 0, 84]},
        {"t0": 10.92, "t1": 12.0, "attach": {"actor": "gubby", "at": "mouth"}, "tilt": [0, 0, 86]},
        {"t0": 11.05, "t1": 11.2, "squash": {"node": "*", "range": [1, 0.62]}},
        {"t0": 11.3, "t1": 11.45, "squash": {"node": "*", "range": [0.62, 0.25]}},
        {"t": 11.55, "visible": False}]},
]
actors_b = [
    {"id": "noob", "master": NOOB, "start": {"pos": [-0.62, 0.15], "yaw": 34}, "clips": [
        C("idle", 0.0, 1.45, face=34),
        C("throw", 1.6, 3.0, face=104, release=0.68),
        C("point", 3.05, 4.0, face=100, target={"point": [2.3, 0.5, -0.9]}),
        C("clap", 4.2, 5.4, face=70),
        C("idle", 6.8, 8.4, face=48),
        C("lookback", 9.45, 9.85, face=40, intensity=0.0),
        C("point", 9.6, 10.45, face=64, target={"point": [2.2, 0.2, -0.95]}),
        C("shake", 10.45, 11.2, face=40),
        C("slip", 11.55, 12.7, face=26),
        C("sitlaugh", 12.7, 14.0, face=26),
    ], "expressions": [E(0, "happy"), E(1.6, "playful"), E(3.6, "happy"), E(8.4, "suspicious"), E(9.45, "flustered"),
                        E(10.45, "disappointed"), E(11.5, "surprise"), E(12.75, "happy")]},
    {"id": "gubby", "master": GUBBY, "start": {"pos": [0.42, 0.72], "yaw": -55}, "clips": [
        C("wag", 0.0, 1.6, face=-58),
        C("joy", 1.0, 2.0, face=-58),
        C("run", 3.05, 4.55, to=[1.75, -0.45]),
        C("stop", 4.55, 4.9, face=130),
        C("sniff", 4.9, 5.45, face=125),
        C("earsUp", 5.45, 5.85, face=60),
        C("walk", 5.5, 5.95, to=[1.93, -0.14]),
        C("grab", 5.85, 6.55, face=89, target={"of": "carrot"}),
        C("run", 6.55, 7.9, to=[0.18, 0.72]),
        C("stop", 7.9, 8.25, face=-48),
        C("bow", 8.25, 8.85, face=-52),
        C("sit", 8.85, 9.65, face=-40),
        C("tilt", 9.75, 10.5, face=-40),
        C("walk", 10.3, 10.6, to=[0.02, 0.9]),
        C("grab", 10.6, 11.15, face=-45, target={"of": "carrot"}),
        C("eat", 11.15, 11.55, face=-20),
        C("sit", 11.7, 14.0, face=-30),
        C("wag", 12.6, 14.0, face=-30),
    ], "expressions": [E(0, "happy"), E(4.9, "suspicious"), E(5.45, "surprise"), E(5.95, "satisfied"),
                        E(9.75, "playful"), E(10.9, "satisfied")]},
]
shots_b = [
    shot(0.0, 1.6, "two_shot", ["noob", "gubby"], azimuth=-4, fill=[0.84, 0.94]),
    shot(1.6, 2.6, "full_front", ["noob"], azimuth=36, fill=0.76),
    shot(2.6, 3.5, "follow", ["ball"], azimuth=6, fill=0.24, elevation=10, smooth=0.12),
    shot(3.5, 4.6, "follow", ["gubby", "ball"], azimuth=40, fill=0.76, elevation=20),
    shot(4.6, 5.45, "upper_body", ["gubby", "carrot"], azimuth=-4, part="full", fill=0.74, elevation=14),
    shot(5.45, 5.92, "reaction", ["gubby"], azimuth=12, part="head", fill=[0.55, 0.68]),
    shot(5.92, 6.45, "upper_body", ["gubby", "carrot"], part="full", azimuth=-20, fill=0.72, elevation=18),
    shot(6.45, 8.25, "follow", ["gubby"], azimuth=4, fill=0.6),
    shot(8.25, 9.45, "two_shot", ["noob", "gubby", "carrot"], azimuth=-6, elevation=15),
    shot(9.45, 10.45, "snap_zoom", ["noob"], azimuth=30, part="upper", fill=[0.6, 0.82]),
    shot(10.45, 11.45, "upper_body", ["gubby", "carrot"], part="full", azimuth=8, fill=0.8, elevation=17),
    shot(11.45, 12.75, "full_front", ["noob"], azimuth=16, fill=0.76),
    shot(12.75, 14.0, "two_shot", ["noob", "gubby"], azimuth=0, elevation=9, fill=[0.92, 1.0]),
]
scene("video_b", "공을 가져오는 구비", 14.0, actors_b, shots_b, background="house_yard", props=props_b)
print("ok")
