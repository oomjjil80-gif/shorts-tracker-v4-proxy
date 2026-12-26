"""BVH(사람 모션 캡처) → 엔진 공통 인간형 골격의 동작 묶음.
  python retarget.py <CMU 저장소 폴더> <motion_list.tsv> <out/motions.json> [--only id,id]
  python retarget.py <rocketbox.py 출력 폴더> <motion_list_rb.tsv|motion_list_kk.tsv> <out/motions_rb.json>
캐릭터와 무관한 형식으로 저장한다: 관절 회전(기본 자세 = 팔·다리를 내린 차렷)과 발 닿음, 다리 길이로 나눈 이동.
캐릭터별 비율 보정(발 고정, 팔이 몸에 파묻히지 않게)은 엔진(lib/anim3d/engine/mocap.mjs)이 불러올 때 한다.
원본 동작 파일과 결과 묶음은 공개 저장소에 올리지 않는다."""
import sys, os, json, base64, re
from concurrent.futures import ProcessPoolExecutor
import numpy as np
from scipy.spatial.transform import Rotation as R, Slerp
from scipy.ndimage import gaussian_filter1d, median_filter

FPS = 30
JOINTS = ['body', 'torso', 'head', 'shoulder_L', 'elbow_L', 'wrist_L', 'hip_L', 'knee_L', 'foot_L', 'shoulder_R', 'elbow_R', 'wrist_R', 'hip_R', 'knee_R', 'foot_R']
PARENT = [-1, 0, 1, 1, 3, 4, 0, 6, 7, 1, 9, 10, 0, 12, 13]
SRC = ['Hips', 'Spine1', 'Head', 'LeftArm', 'LeftForeArm', 'LeftHand', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightArm', 'RightForeArm', 'RightHand', 'RightUpLeg', 'RightLeg', 'RightFoot']
NEXT = {'LeftArm': 'LeftForeArm', 'LeftForeArm': 'LeftHand', 'LeftHand': 'LeftHandIndex1', 'RightArm': 'RightForeArm', 'RightForeArm': 'RightHand', 'RightHand': 'RightHandIndex1', 'LeftUpLeg': 'LeftLeg', 'LeftLeg': 'LeftFoot', 'RightUpLeg': 'RightLeg', 'RightLeg': 'RightFoot'}


def load(path):
    if path.endswith('.npz'):  # rocketbox.py 가 푼 것(Rocketbox·KayKit)
        z = np.load(path); return list(z['names']), z['P'], [R.from_quat(z['Q'][:, i]) for i in range(len(z['names']))], len(z['P'])
    head, body = open(path, encoding='latin-1').read().split('MOTION', 1)
    names, parents, offs, chans, stack, end = [], [], [], [], [], False
    for line in head.splitlines():
        w = line.split()
        if not w: continue
        if w[0] in ('ROOT', 'JOINT'):
            names.append(w[1]); parents.append(stack[-1] if stack else -1); offs.append(None); chans.append([]); cur = len(names) - 1
        elif w[0] == 'End': end = True
        elif w[0] == '{': stack.append(-9 if end else cur); end = False
        elif w[0] == '}': stack.pop()
        elif w[0] == 'OFFSET' and stack[-1] != -9: offs[stack[-1]] = [float(x) for x in w[1:4]]
        elif w[0] == 'CHANNELS': chans[stack[-1]] = w[2:]
    rows = body.strip().splitlines()
    data = np.array([np.fromstring(r, sep=' ') for r in rows[2:] if r.strip()])
    data = np.concatenate([data[:1], data[1::4]])  # 120 → 30fps, 0 번은 T 자세
    G, P, k = [], [], 0
    for i, ch in enumerate(chans):
        pos = np.tile(np.array(offs[i]), (len(data), 1)); rot = []; order = ''
        for c in ch:
            if c.endswith('position'): pos[:, 'XYZ'.index(c[0])] = data[:, k]
            else: order += c[0]; rot.append(data[:, k])
            k += 1
        q = R.from_euler(order, np.stack(rot, 1), degrees=True) if order else R.identity(len(data))
        if parents[i] < 0: G.append(q); P.append(pos)
        else: G.append(G[parents[i]] * q); P.append(P[parents[i]] + G[parents[i]].apply(pos))
    return names, np.stack(P, 1), G, len(data)


def between(a, b):
    a, b = a / np.linalg.norm(a), b / np.linalg.norm(b)
    c = np.cross(a, b); s = np.linalg.norm(c)
    return R.identity() if s < 1e-9 else R.from_rotvec(c / s * np.arctan2(s, a @ b))


def convert(path):
    """전체 구간을 공통 골격의 전역 회전으로. 반환 dict: glob [T,15] quat, hip 위치(m 비율), 점 높이"""
    names, P, G, n = load(path)
    ix = {k: i for i, k in enumerate(names)}
    glob = []
    for j, s in enumerate(SRC):
        i = ix[s]; D = G[i][1:] * G[i][0].inv()
        if s in NEXT:
            d = P[0, ix[NEXT[s]]] - P[0, i]
            A = between(np.array([0, -1.0, 0]), d)  # 내린 팔·다리 → T 자세의 뼈 방향
            D = D * A
        glob.append(D.as_quat())
    glob = np.stack(glob, 1)
    # 피험자마다 T 자세의 발 각도가 다르다: 가만히 디딘 순간의 발바닥이 수평이 되도록 바로잡는다
    for j, s in ((8, 'Left'), (14, 'Right')):
        A = P[1:, ix[s + 'Foot']]; T = P[1:, ix[s + 'ToeBase']]
        v = np.linalg.norm(np.gradient(A, axis=0), axis=1) + np.linalg.norm(np.gradient(T, axis=0), axis=1)
        still = (A[:, 1] < np.percentile(A[:, 1], 40)) & (v <= np.percentile(v, 40))
        if still.sum() < 6: continue
        u = R.from_quat(glob[still, j]).inv().apply([0, 1.0, 0]); u = np.median(u, 0); u /= np.linalg.norm(u)
        if np.degrees(np.arccos(np.clip(u[1], -1, 1))) < 28: glob[:, j] = (R.from_quat(glob[:, j]) * between(np.array([0, 1.0, 0]), u)).as_quat()
    leg = np.linalg.norm(P[0, ix['LeftLeg']] - P[0, ix['LeftUpLeg']]) + np.linalg.norm(P[0, ix['LeftFoot']] - P[0, ix['LeftLeg']])
    X = P[1:] / leg
    floor = np.percentile(X[:, [ix[a] for a in ('LeftToeBase', 'RightToeBase', 'LeftFoot', 'RightFoot')], 1].min(1), 3)
    X[:, :, 1] -= floor
    return dict(glob=glob, X=X, ix=ix, n=n - 1)


def cont(q):
    q = q.copy()
    for t in range(1, len(q)):
        s = (q[t] * q[t - 1]).sum(-1) < 0; q[t][s] *= -1
    return q


def smooth(q, s=0.7):
    q = gaussian_filter1d(cont(q), s, axis=0); return q / np.linalg.norm(q, axis=-1, keepdims=True)


def despike(q):
    """원본의 표식이 잠깐 가려져 발·손목이 한 프레임에 튄 곳만 부드럽게 잇는다(빠른 발차기 같은 큰 관절은 거의 그대로)"""
    q = cont(q); out = q.copy()
    for _ in range(2):
        v = np.degrees(2 * np.arccos(np.clip(np.abs((out[1:] * out[:-1]).sum(-1)), 0, 1)))
        a = np.zeros(out.shape[:2]); a[1:-1] = np.abs(np.diff(v, axis=0)); 
        for j, s in enumerate(JOINTS):
            big = a[:, j] > (30 if s[:4] in ('foot', 'wris') else 38)
            if not big.any(): continue
            w = np.clip(gaussian_filter1d(big.astype(float), 2.2) * 4, 0, 1)[:, None]
            soft = smooth(out[:, j], 2.6); x = out[:, j] * (1 - w) + soft * w
            out[:, j] = x / np.linalg.norm(x, axis=-1, keepdims=True)
        out = cont(out)
    return out


def heading(gb):
    f = R.from_quat(gb).apply([0, 0, 1.0]); l = np.hypot(f[:, 0], f[:, 2])
    a = np.unwrap(np.arctan2(f[:, 0], f[:, 2]))
    # 몸이 눕거나 뒤집힌 동안은 방향을 정할 수 없으므로 앞뒤를 잇는다
    up = R.from_quat(gb).apply([0, 1.0, 0])[:, 1]; ok = (l > 0.55) & (up > 0.35)
    if ok.sum() < 2: return np.zeros(len(a)), ok
    t = np.arange(len(a)); b = np.interp(t, t[ok], a[ok])
    # 뒤집혔다 돌아올 때 ±360 어긋남 제거
    for i in np.flatnonzero(np.diff(ok.astype(int)) == 1) + 1:
        prev = np.flatnonzero(ok[:i])
        if len(prev): k = np.round((a[i] - a[prev[-1]]) / (2 * np.pi)); a[i:] -= 2 * np.pi * k
    return np.interp(t, t[ok], a[ok]), ok


def features(m):
    """자세 비교용: 방향을 뺀 관절 위치 + 속도"""
    h, _ = heading(m['glob'][:, 0]); X = m['X']; ix = m['ix']
    use = [ix[k] for k in ('Head', 'LeftForeArm', 'LeftHand', 'RightForeArm', 'RightHand', 'LeftLeg', 'LeftFoot', 'RightLeg', 'RightFoot', 'Spine1')]
    rel = X[:, use] - X[:, [ix['Hips']]] * [1, 0, 1]
    inv = R.from_rotvec(np.stack([np.zeros_like(h), -h, np.zeros_like(h)], 1))
    rel = np.stack([inv.apply(rel[:, k]) for k in range(len(use))], 1).reshape(len(h), -1)
    return rel, h


def pick(m, mode, sec, cat='', free=False):
    """쓸 구간 [a,b) 를 고른다. 앞뒤로 가만히 서 있는 부분은 버린다."""
    F, h = features(m); n = len(F)
    vel = np.linalg.norm(np.gradient(gaussian_filter1d(F, 1.5, axis=0), axis=0), axis=1) * FPS
    act = gaussian_filter1d(vel, 4); act_n = act / (np.percentile(act, 90) + 1e-6)
    move = np.flatnonzero(act_n > (0.32 if mode == 'once' else 0.22))
    a0, b0 = (max(0, move[0] - (18 if cat in ('액션', '몸개그') else 8)), min(n, move[-1] + 12)) if len(move) else (0, n)
    X = m['X'][:, m['ix']['Hips']][:, [0, 2]]
    V = np.concatenate([F, 0.12 * np.gradient(F, axis=0) * FPS], 1)
    if mode == 'loco':
        sp = gaussian_filter1d(np.linalg.norm(np.gradient(X, axis=0), axis=1) * FPS, 8)
        turn = np.abs(np.gradient(gaussian_filter1d(h, 10))) * FPS
        best = None
        fx = m['X'][:, m['ix']['LeftFoot']] - m['X'][:, m['ix']['RightFoot']]
        gap = gaussian_filter1d(fx[:, 0] * np.sin(h) + fx[:, 2] * np.cos(h), 2)  # 앞뒤로 벌어진 두 발: 한 바퀴에 앞뒤가 두 번 바뀐다
        good = sp > 0.45 * np.percentile(sp, 85)
        for L in range(17, 110):
            for a in range(6, n - L - 6, 2):
                b = a + L
                if not good[a:b].all(): continue
                d = np.linalg.norm(V[a] - V[b]) + 0.5 * np.linalg.norm(V[a - 3] - V[b - 3])
                dist = np.linalg.norm(X[b] - X[a]);
                if dist < 0.25: continue
                straight = turn[a:b].mean()
                if free:
                    if L < 16: continue
                else:
                    g = gap[a:b]; sg = np.sign(g[np.abs(g) > 0.12]); flips = np.count_nonzero(np.diff(sg))
                    if g.max() < 0.15 or g.min() > -0.15 or not (flips in (2, 3) or (flips == 1 and min(gap[a] * gap[b], 1) > 0.01)): continue
                # 다리 위상: 왼발이 오른발 앞으로 나온 상태가 같은 쪽이어야 한 바퀴(두 걸음)
                mid = np.linalg.norm(V[a] - V[(a + b) // 2])
                if mid < 1.6 * d and L > 24 and not free: continue
                e = d + 0.9 * straight + 0.004 * max(0, L - 45) - 0.15 * min(sp[a:b].mean() / (np.percentile(sp, 85) + 1e-6), 1)
                if best is None or e < best[0]: best = (e, a, b)
        if best: return best[1], best[2], float(best[0])
        raise ValueError('온전한 한 걸음 구간이 없음')
    want = int(sec * FPS)
    if mode == 'once':
        if b0 - a0 <= want * 1.45: return a0, b0, 0.0
        c = np.convolve(act[a0:b0], np.ones(want), 'valid'); k = int(np.argmax(c)) + a0
        # 시작과 끝을 가까운 조용한 순간으로 옮긴다
        s = max(a0, k - 12); s = s + int(np.argmin(act[s:k + 6])); e = min(b0, k + want + 14); lo = max(s + want // 2, k + want - 10)
        e = lo + int(np.argmin(act[lo:e])) + 1 if e > lo else e
        return s, e, 0.0
    # 제자리 반복: 처음과 끝이 비슷하고, 움직임이 많고, 많이 돌거나 이동하지 않는 구간
    best = None; lo, hi = int(want * 0.6), int(want * 1.6)
    if b0 - a0 < lo + 4: a0, b0 = 0, n
    ref = np.percentile(np.convolve(act[a0:b0], np.ones(min(lo, b0 - a0)) / min(lo, b0 - a0), 'valid'), 90) + 1e-6
    cs = np.concatenate([[0], np.cumsum(act)])
    # 일상 동작은 제자리에서 손으로 하는 구간을 쓴다(그 자리까지 걸어가는 부분을 고르지 않게)
    walk = np.linalg.norm(np.gradient(gaussian_filter1d(m['X'][:, [m['ix'][k] for k in ('Hips', 'LeftFoot', 'RightFoot')]][:, :, [0, 2]], 2, axis=0), axis=0), axis=2).sum(1) * FPS
    cw = np.concatenate([[0], np.cumsum(walk)])
    for L in range(min(lo, b0 - a0 - 2), min(hi, b0 - a0 - 1) + 1, 2):
        for a in range(a0, b0 - L, 3):
            b = a + L; d = np.linalg.norm(V[a] - V[b])
            busy = min((cs[b] - cs[a]) / L / ref, 1.1)
            e = d - 1.6 * busy + 0.35 * np.linalg.norm(X[b] - X[a]) + 0.25 * abs(h[b] - h[a]) + (1.4 * (cw[b] - cw[a]) / L if cat == '일상' else 0)
            if best is None or e < best[0]: best = (e, a, b)
    return (best[1], best[2], float(best[0])) if best else (a0, b0, 9.0)


def build(args):
    root, row = args
    mid, name, cat, src, mode, sec = row[:6]
    path = f"{root}/{src[3:]}.npz" if src[2] == ':' else f"{root}/data/{int(src.split('_')[0]):03d}/{src}.bvh"
    m = convert(path)
    if mode == 'loco' and m['n'] < 20: return dict(id='m_' + mid, error='short')
    # Rocketbox 의 이동 동작은 파일 하나가 이미 한 바퀴(두 걸음), KayKit 은 손으로 만든 짧은 동작이라 통째로 쓴다
    try: a, b, score = (0, m['n'], 0.0) if src[:3] == 'kk:' or (mode == 'loco' and src[:3] == 'rb:') else pick(m, mode, float(sec), cat, len(row) > 6 and row[6] == 'free')
    except ValueError as e: return dict(id='m_' + mid, error=str(e))
    g = smooth(m['glob'])[a:b].copy(); X = gaussian_filter1d(m['X'], 0.7, axis=0)[a:b].copy(); ix = m['ix']
    X[:, :, 1] -= np.percentile(X[:, [ix[k] for k in ('LeftToeBase', 'RightToeBase', 'LeftFoot', 'RightFoot')], 1].min(1), 4)  # 구간마다 바닥을 다시 잡는다
    n = b - a
    h, ok = heading(m['glob'][:, 0]); h = gaussian_filter1d(h, 5)[a:b]
    hips = X[:, ix['Hips']]
    if mode == 'loco':  # 진행 방향이 아니라 몸이 보는 평균 방향을 앞으로(뒤·옆 걸음 구분)
        base = h.mean(); net = hips[-1] - hips[0]; ang = np.arctan2(net[0], net[2]) - base
        ang = (ang + np.pi) % (2 * np.pi) - np.pi; k = np.round(ang / (np.pi / 2)) * np.pi / 2
        base = np.arctan2(net[0], net[2]) - k; h = np.full(n, base)
    elif mode == 'loop' and abs(h[-1] - h[0]) < 2.2:  # 제자리 반복은 평균 방향을 정면으로, 몸을 트는 것은 자세에 남긴다
        h = np.full(n, h.mean())
    base = h[0]; rel = h - base
    inv = R.from_rotvec(np.stack([np.zeros(n), -h, np.zeros(n)], 1))
    g = np.stack([(inv * R.from_quat(g[:, j])).as_quat() for j in range(15)], 1)
    unb = R.from_rotvec([0, -base, 0]); path_ = unb.apply(hips - hips[0] * [1, 0, 1])[:, [0, 2]]; path_ -= path_[0]
    # 부모 기준 회전
    loc = np.stack([(R.from_quat(g[:, j]) if PARENT[j] < 0 else R.from_quat(g[:, PARENT[j]]).inv() * R.from_quat(g[:, j])).as_quat() for j in range(15)], 1)
    loc = despike(loc)
    # 발 닿음: 낮고 느릴 때
    con = []; pace = gaussian_filter1d(np.linalg.norm(np.gradient(hips[:, [0, 2]], axis=0), axis=1) * FPS, 3)
    for s in ('Left', 'Right'):
        f = X[:, [ix[s + 'Foot'], ix[s + 'ToeBase']]]; vel = np.linalg.norm(np.gradient(f[:, :, [0, 2]], axis=0), axis=2) * FPS
        # 발목(뒤꿈치)이나 발끝 중 하나라도 낮고 멈춰 있으면 디딘 것
        slow = np.maximum(0.45, 0.32 * pace)  # 달릴 때는 디딘 발의 흔들림도 크다
        hit = ((f[:, 0, 1] < 0.17) & (vel[:, 0] < slow)) | ((f[:, 1, 1] < 0.09) & (vel[:, 1] < slow))
        con.append(median_filter(hit.astype(int), 3))
    con = np.stack(con, 1)
    pts = [ix[k] for k in ('LeftFoot', 'RightFoot', 'LeftToeBase', 'RightToeBase', 'LeftHand', 'RightHand', 'Head', 'Hips', 'LeftLeg', 'RightLeg', 'LeftForeArm', 'RightForeArm', 'Spine1')]
    off = np.array([0.06, 0.06, 0, 0, 0.05, 0.05, 0.15, 0.16, 0.08, 0.08, 0.06, 0.06, 0.18])
    lift = (X[:, pts, 1] - off).min(1); lift = np.maximum(0, gaussian_filter1d(np.maximum(0, lift - np.where(con.any(1), 0.05, 0.02)), 1.0))
    hands = (X[:, [ix['LeftHand'], ix['RightHand']], 1].min(1) < 0.3).any()
    if mode != 'once':  # 끝을 처음으로 이어 붙인다: 차이를 구간 전체에 나눠 지운다
        err = [(R.from_quat(loc[0, j]) * R.from_quat(loc[-1, j]).inv()).as_rotvec() for j in range(15)]
        u = np.arange(n) / (n - 1); w = u * u * (3 - 2 * u)
        for j in range(15): loc[:, j] = (R.from_rotvec(np.outer(w, err[j])) * R.from_quat(loc[:, j])).as_quat()
        loc = cont(loc); lift = lift + (lift[0] - lift[-1]) * w
    q = np.clip(np.round(loc * 32767), -32767, 32767).astype('<i2')
    b64 = lambda x: base64.b64encode(x.tobytes()).decode()
    net = path_[-1]
    ang = [np.degrees(2 * np.arccos(np.clip(np.abs((loc[1:, j] * loc[:-1, j]).sum(-1)), 0, 1))).max() * FPS for j in range(15)]
    return dict(id='m_' + mid, name=name, category=cat, mode=mode, frames=int(n), fps=FPS, dur=round((n - 1) / FPS, 3), loop=mode != 'once', source=src, range=[int(a), int(b)],
                score=round(score, 3), net=[round(float(x), 3) for x in net], turn=round(float(np.degrees(rel[-1])), 1), hands=bool(hands), maxSpeed=round(max(ang)), jump=round(float(lift.max()), 3), total=m['n'],
                q=b64(q), path=b64(np.round(path_ * 1000).astype('<i2')), yaw=b64(np.round(np.degrees(rel) * 10).astype('<i2')), lift=b64(np.round(lift * 1000).astype('<i2')), contact=b64((con[:, 0] + 2 * con[:, 1]).astype('u1')))


def main():
    root, table, out = sys.argv[1:4]
    only = set(sys.argv[sys.argv.index('--only') + 1].split(',')) if '--only' in sys.argv else None
    rows = [l.rstrip('\n').split('\t') for l in open(table, encoding='utf-8') if l.strip() and not l.startswith('#')]
    rows = [r for r in rows if not only or r[0] in only]
    with ProcessPoolExecutor(4) as ex: res = list(ex.map(build, [(root, r) for r in rows], chunksize=2))
    old = json.load(open(out))['clips'] if only and os.path.exists(out) else {}
    for r in res:
        if 'error' in r: print('건너뜀', r['id'], r['error']); continue
        old[r['id']] = r
    json.dump(dict(schema='globloani.motions/1', joints=JOINTS, source='CMU Graphics Lab Motion Capture Database (mocap.cs.cmu.edu), BVH conversion by B. Hahne', license='Free for research and commercial use worldwide (mocap.cs.cmu.edu); the BVH conversion adds no restrictions', acknowledgment='The data used in this project was obtained from mocap.cs.cmu.edu. The database was created with funding from NSF EIA-0196217.', clips=old), open(out, 'w'), ensure_ascii=False, default=float, separators=(',', ':'))
    for r in res: print(r['id'], r.get('mode'), r.get('range'), r.get('total'), 'dur', r.get('dur'), 'score', r.get('score'), 'net', r.get('net'), 'turn', r.get('turn'), 'spd', r.get('maxSpeed'), 'jump', r.get('jump'))


if __name__ == '__main__': main()
