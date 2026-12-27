"""공개 동작 파일 → 관절 위치·회전 묶음(npz). retarget.py 가 읽는다.
  rb:<이름> Microsoft Rocketbox(MIT) FBX,  kk:<이름> KayKit Adventurers(CC0) GLB 안의 동작
  python rocketbox.py <Rocketbox 저장소> <motion_list_rb.tsv> <출력 폴더> [i/n]
  python rocketbox.py <KayKit 캐릭터.glb> <motion_list_kk.tsv> <출력 폴더>
기준 자세는 저장소의 캐릭터 한 명(Female_Adult_01)이 팔을 벌리고 선 자세다: 동작 파일마다 첫 자세가 달라 기준으로 쓸 수 없다."""
import sys, os, glob
import bpy, numpy as np
from mathutils import Matrix
root, table, out = sys.argv[1:4]
part, parts = map(int, sys.argv[4].split("/")) if len(sys.argv) > 4 else (0, 1)
B = {"Hips": "Pelvis", "Spine1": "Spine2", "Head": "Head"}
for s, k in (("Left", "L "), ("Right", "R ")):
    B |= {f"{s}Arm": k + "UpperArm", f"{s}ForeArm": k + "Forearm", f"{s}Hand": k + "Hand", f"{s}HandIndex1": k + "Finger2", f"{s}UpLeg": k + "Thigh", f"{s}Leg": k + "Calf", f"{s}Foot": k + "Foot", f"{s}ToeBase": k + "Toe0"}
UP = Matrix(((1, 0, 0), (0, 0, 1), (0, -1, 0))).to_4x4()  # 블렌더(위 z, 앞 -y) → 엔진(위 y, 앞 +z)


def load(path):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.fbx(filepath=path)
    return next(o for o in bpy.data.objects if o.type == "ARMATURE")


def split(mats):
    q, p = [], []
    for m in mats:
        t, r, _ = (UP @ m @ UP.inverted()).decompose()
        q.append((r.x, r.y, r.z, r.w)); p.append(t[:])
    return q, p


def leg(p):
    i = list(B).index; p = np.asarray(p)
    return np.linalg.norm(p[i("LeftLeg")] - p[i("LeftUpLeg")]) + np.linalg.norm(p[i("LeftFoot")] - p[i("LeftLeg")])


def save(name, bones, frames, rest):
    """frames: 프레임마다 뼈 행렬 목록을 주는 것. 0 번에 기준 자세를 넣는다"""
    rq, rp = split(rest)
    Q, P = [rq], [None]
    for m in frames:
        q, p = split(m); Q.append(q); P.append(p)
    P[0] = (np.asarray(rp) * leg(P[1]) / leg(rp)).tolist()
    np.savez_compressed(f"{out}/{name}.npz", names=np.array(list(bones)), P=np.array(P), Q=np.array(Q), fps=30)
    print(name, len(P) - 1, flush=True)


os.makedirs(out, exist_ok=True)
rows = [l.split("\t") for l in open(table, encoding="utf-8") if l.strip() and not l.startswith("#")][part::parts]
if root.endswith(".glb"):
    B = {"Hips": "hips", "Spine1": "chest", "Head": "head"}
    for s, k in (("Left", ".l"), ("Right", ".r")):
        B |= {f"{s}Arm": "upperarm" + k, f"{s}ForeArm": "lowerarm" + k, f"{s}Hand": "wrist" + k, f"{s}HandIndex1": "hand" + k, f"{s}UpLeg": "upperleg" + k, f"{s}Leg": "lowerleg" + k, f"{s}Foot": "foot" + k, f"{s}ToeBase": "toes" + k}
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene; sc.render.fps = 30
    bpy.ops.import_scene.gltf(filepath=root)
    a = next(o for o in bpy.data.objects if o.type == "ARMATURE")
    rest = [a.matrix_world @ a.data.bones[v].matrix_local for v in B.values()]
    for t in a.animation_data.nla_tracks: t.mute = True
    for n in [r[3][3:] for r in rows]:
        act = bpy.data.actions.get(n) or next(x for x in bpy.data.actions if x.name.startswith(n + "_") and x.name[len(n) + 1:] in {a.name, a.data.name, "Armature", "Rig"}); a.animation_data.action = act
        if getattr(act, "slots", None): a.animation_data.action_slot = act.slots[0]

        def frames():
            for f in range(int(act.frame_range[0]), int(round(act.frame_range[1])) + 1):
                sc.frame_set(f); yield [a.matrix_world @ a.pose.bones[v].matrix for v in B.values()]
        save(n, B, frames(), rest)
else:
    a = load(f"{root}/Assets/Avatars/Adults/Female_Adult_01/Export/Female_Adult_01.fbx")
    rest = [(a.matrix_world @ a.data.bones["Bip01 " + v].matrix_local).copy() for v in B.values()]
    for n in [r[3][3:] for r in rows]:
        a = load(glob.glob(f"{root}/Assets/Animations/*/{glob.escape(n)}.max.fbx")[0]); f0, f1 = (int(x) for x in a.animation_data.action.frame_range)

        def frames():
            for f in range(f0, f1 + 1):
                bpy.context.scene.frame_set(f); yield [a.matrix_world @ a.pose.bones["Bip01 " + v].matrix for v in B.values()]
        save(n, B, frames(), rest)
