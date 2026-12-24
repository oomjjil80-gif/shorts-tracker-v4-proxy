"""예제 Scene JSON 3종 생성 (비교용, 부분수정용, 콘텐츠용). 산출된 JSON 이 엔진 입력이다."""
import copy
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
NOOB, GUBBY = "GA-CHAR-NOOB@1.0.0-rc1", "GA-CHAR-GUBBY@1.0.0-rc1"


def part(shape, size, pos, color, rot=(0, 0, 0), roughness=0.6):
    return {"shape": shape, "size": size, "pos": pos, "rot": list(rot), "color": color, "roughness": roughness}


def tree(i, x, z, s):
    return {"id": f"tree{i}", "pos": [x, 0, z], "parts": [
        part("cylinder", [0.11 * s, 0.15 * s, 0.9 * s], [0, 0.45 * s, 0], "#8a5a3b"),
        part("sphere", [0.62 * s], [0, 1.35 * s, 0], "#4f9d5b"),
        part("sphere", [0.42 * s], [0.28 * s, 1.8 * s, 0.1 * s], "#63b06a"),
    ]}


ENV = {
    "background": "#bfe0f5",
    "ambient": {"color": "#d8dde6", "intensity": 0.62},
    "sun": {"color": "#fff4e2", "intensity": 2.15, "azimuth": 32, "elevation": 46},
    "ground": {"color": "#cfe3a8", "size": 60, "roughness": 0.95},
    "static": [
        tree(1, -3.0, -4.6, 1.35), tree(2, 2.5, -6.4, 1.6), tree(3, 4.6, -3.6, 1.1),
        {"id": "crate", "pos": [-1.75, 0, -1.7], "parts": [
            part("box", [0.6, 0.6, 0.6], [0, 0.3, 0], "#d79b57", (0, 24, 0)),
            part("box", [0.64, 0.09, 0.64], [0, 0.55, 0], "#b97f3f", (0, 24, 0)),
        ]},
        {"id": "stones", "pos": [1.5, 0, -1.4], "parts": [
            part("sphere", [0.17], [0, 0.08, 0], "#aeb4bd"), part("sphere", [0.11], [0.27, 0.05, 0.1], "#c3c8cf"),
        ]},
        {"id": "path", "pos": [0, 0, 0], "parts": [part("box", [7.0, 0.004, 1.5], [0, 0.0015, 0.05], "#e8d9b0", roughness=0.95)]},
    ],
}


def meta(sid, title, duration, w, h):
    return {"id": sid, "title": title, "fps": 24, "duration": duration, "width": w, "height": h}


def cam(t, pos, target, fov=34, **kw):
    return dict(t=t, pos=pos, target=target, fov=fov, **kw)


def C(action, t0, t1, **kw):
    return dict(action=action, t0=t0, t1=t1, **kw)


def E(t, name):
    return {"t": t, "name": name}


compare = {
    "schema": "globloani.scene/1",
    "meta": meta("compare-10s", "엔진 비교: 걷기·접근·넘어짐·일어남·반응", 10, 360, 640),
    "environment": ENV,
    "camera": {"keys": [
        cam(0.0, [0.0, 2.3, 8.1], [-0.2, 0.9, 0]),
        cam(4.0, [0.0, 2.2, 8.1], [0.0, 0.9, 0]),
        cam(5.3, [0.0, 2.4, 8.8], [-0.42, 0.8, 0]),
        cam(6.0, [0.0, 2.4, 8.8], [-0.4, 0.75, 0]),
        cam(8.0, [0.0, 2.2, 8.1], [-0.15, 0.85, 0]),
        cam(10.0, [1.9, 2.0, 7.8], [-0.22, 0.9, 0]),
    ]},
    "actors": [
        {"id": "noob", "master": NOOB, "start": {"pos": [-1.75, 0], "yaw": 84}, "clips": [
            C("walk", 0.0, 2.0, to=[-0.6, 0.0]),
            C("idle", 2.0, 4.0, face=46),
            C("wave", 3.0, 4.6, face=46),
            C("surprise", 4.75, 5.1, face=40),
            C("fall", 5.1, 6.3, face=40),
            C("getup", 6.3, 7.8, face=40, fadeIn=0.12),
            C("idle", 7.8, 8.2, face=32),
            C("laugh", 8.2, 10.0, face=22),
        ], "expressions": [E(0, "default"), E(3.0, "happy"), E(4.7, "surprise"), E(6.0, "sad"), E(7.2, "angry"), E(8.2, "happy")]},
        {"id": "gubby", "master": GUBBY, "start": {"pos": [1.9, 0.3], "yaw": -80}, "clips": [
            C("walk", 2.0, 3.8, to=[0.8, 0.22], ease="linear"),
            C("tilt", 3.8, 4.5, face=-62),
            C("jump", 4.5, 5.3, to=[0.66, 0.2], height=0.42, face=-70),
            C("surprise", 5.6, 6.4, face=-72),
            C("tilt", 6.4, 7.7, face=-66),
            C("walk", 7.7, 8.2, to=[0.86, 0.24], face=-45),
            C("joy", 8.2, 10.0, face=-25),
        ], "expressions": [E(0, "default"), E(3.9, "happy"), E(5.6, "surprise"), E(6.5, "sad"), E(8.1, "happy")]},
    ],
    "props": [],
}

# 4~6초 구간만 바꾼 판: 구비가 뛰어드는 대신 귀를 흔들고, 뉴비는 놀란 뒤 넘어지는 시점이 늦어진다
edit = copy.deepcopy(compare)
edit["meta"] = dict(compare["meta"], id="compare-10s-edit", title="부분 수정: 4~6초")
g = edit["actors"][1]["clips"]
g[2] = C("ears", 4.5, 5.3, face=-70)
g.insert(3, C("jump", 5.3, 6.0, to=[0.66, 0.2], height=0.3, face=-70))
g[4] = C("surprise", 6.0, 6.4, face=-68)
n = edit["actors"][0]["clips"]
n[3] = C("surprise", 4.75, 5.4, face=66)
n[4] = C("fall", 5.4, 6.3, face=66)

carrot = [
    part("cone", [0.075, 0.34], [0, -0.04, 0], "#ff8a1f", (180, 0, 0), 0.5),
    part("cone", [0.03, 0.17], [-0.045, 0.2, 0], "#3f9a43", (0, 0, 25)),
    part("cone", [0.032, 0.2], [0, 0.215, 0], "#48ab4c"),
    part("cone", [0.03, 0.17], [0.045, 0.2, 0], "#3f9a43", (0, 0, -25)),
]

story = {
    "schema": "globloani.scene/1",
    "meta": meta("story-carrot-10s", "삐진 구비와 당근", 10.5, 720, 1280),
    "environment": ENV,
    "camera": {"keys": [
        cam(0.0, [0.1, 2.2, 8.3], [-0.1, 0.95, 0]),
        cam(1.8, [0.1, 2.0, 7.4], [0.0, 0.95, 0]),
        cam(2.9, [0.9, 1.6, 5.4], [0.28, 0.9, 0], ease="smooth"),
        cam(3.4, [-0.4, 2.0, 6.0], [-0.3, 1.2, 0]),
        cam(4.4, [-0.1, 2.0, 7.3], [0.0, 0.95, 0]),
        cam(6.2, [0.0, 2.4, 8.5], [-0.3, 0.75, 0]),
        cam(8.2, [0.1, 2.1, 8.1], [-0.27, 0.75, 0]),
        cam(10.5, [0.65, 1.9, 7.9], [-0.26, 0.75, 0]),
    ]},
    "actors": [
        {"id": "noob", "master": NOOB, "start": {"pos": [-1.7, 0], "yaw": 84}, "clips": [
            C("walk", 0.0, 1.4, to=[-0.55, 0.0]),
            C("wave", 1.4, 2.3, face=55),
            C("sad", 2.45, 3.3, face=55),
            C("think", 3.3, 4.1, face=42),
            C("offer", 4.2, 5.55, face=68),
            C("surprise", 5.55, 5.9, face=44),
            C("fall", 5.9, 7.1, face=40),
            C("sit", 7.1, 8.3, face=40, fadeIn=0.45),
            C("sitlaugh", 8.3, 10.5, face=40),
        ], "expressions": [E(0, "happy"), E(2.45, "sad"), E(3.3, "default"), E(3.9, "happy"),
                            E(5.5, "surprise"), E(6.6, "default"), E(7.7, "happy")]},
        {"id": "gubby", "master": GUBBY, "start": {"pos": [0.72, 0.1], "yaw": -55}, "clips": [
            C("idle", 0.0, 1.9, face=-55),
            C("lookAway", 1.9, 4.4, face=-8),
            C("surprise", 4.45, 4.95, face=-66),
            C("jump", 5.25, 6.05, to=[0.5, 0.12], height=0.46, face=-70),
            C("joy", 6.25, 7.2, face=-60),
            C("nibble", 7.6, 9.0, face=-55),
            C("joy", 9.1, 10.5, face=-30),
        ], "expressions": [E(0, "default"), E(1.9, "angry"), E(4.45, "surprise"), E(5.1, "happy")]},
    ],
    "props": [
        {"id": "carrot", "parts": carrot, "track": [
            {"t0": 4.3, "t1": 5.85, "attach": {"actor": "noob", "joint": "wrist_R", "offset": [0.02, -0.11, 0.02]}, "rotation": [84, 0, 0]},
            {"t0": 5.85, "t1": 6.7, "pos": [-0.18, 1.35, 0.42], "to": [0.06, 0.07, 0.62], "arc": 0.55, "rotation": [80, 30, 40]},
            {"t0": 6.7, "t1": 7.6, "pos": [0.06, 0.07, 0.62], "rotation": [80, 30, 40]},
            {"t0": 7.6, "t1": 10.6, "pos": [0.14, 0.12, 0.36], "rotation": [0, 0, -62]},
        ]},
    ],
}

# 동작 점검: 필수 동작을 한 번씩 모두 실행한다 (콘텐츠가 아니라 검증용)
actions = {
    "schema": "globloani.scene/1",
    "meta": meta("action-check", "필수 동작 점검", 13, 540, 960),
    "environment": ENV,
    "camera": {"keys": [cam(0.0, [0.0, 3.6, 10.4], [0.0, 0.7, 0], 36), cam(13.0, [0.0, 3.6, 10.4], [0.0, 0.7, 0], 36)]},
    "actors": [
        {"id": "noob", "master": NOOB, "start": {"pos": [-1.3, -0.5], "yaw": 40}, "clips": [
            C("idle", 0.0, 1.2),
            C("walk", 1.2, 3.2, to=[0.7, -0.5]),
            C("run", 3.2, 4.7, to=[-1.2, -0.5]),
            C("wave", 5.0, 6.8, face=20),
            C("fall", 7.2, 8.5, face=35),
            C("getup", 8.5, 10.2, face=35, fadeIn=0.12),
            C("laugh", 10.4, 13.0, face=15),
        ], "expressions": [E(0, "default"), E(5.0, "happy"), E(7.1, "surprise"), E(9.0, "sad"), E(9.8, "angry"), E(10.4, "happy")]},
        {"id": "gubby", "master": GUBBY, "start": {"pos": [1.2, 1.0], "yaw": -30}, "clips": [
            C("idle", 0.0, 1.2),
            C("tilt", 1.2, 2.2),
            C("ears", 2.2, 3.2),
            C("follow", 3.2, 5.0, follow="noob", offset=[1.0, 1.1], lag=0.35, maxSpeed=1.8),
            C("walk", 5.0, 6.0, to=[-0.5, 1.2]),
            C("run", 6.0, 7.0, to=[1.2, 1.2]),
            C("turn", 7.0, 7.8, face=-60),
            C("jump", 7.8, 8.6, to=[1.0, 1.0], height=0.45, face=-60),
            C("surprise", 8.9, 9.8, face=-45),
            C("joy", 10.2, 13.0, face=-10),
        ], "expressions": [E(0, "default"), E(8.9, "surprise"), E(9.8, "happy"), E(12.0, "default")]},
    ],
    "props": [],
}

for name, scene in (("compare", compare), ("compare_edit", edit), ("story", story), ("actions", actions)):
    with open(os.path.join(HERE, name + ".json"), "w") as fh:
        json.dump(scene, fh, ensure_ascii=False, indent=1)
