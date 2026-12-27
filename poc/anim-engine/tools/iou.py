"""원본 MASTER 이미지와 3D 렌더의 실루엣 IoU (경계상자 정렬 후).  python iou.py <poc 디렉터리>"""
import json
import os
import sys

import cv2
import numpy as np

root = sys.argv[1]
out = os.path.join(root, "out", "review")


def reference_mask(path, rect_frac, hints=()):
    img = cv2.imread(path)
    img = cv2.resize(img, None, fx=800 / img.shape[0], fy=800 / img.shape[0], interpolation=cv2.INTER_AREA)
    h, w = img.shape[:2]
    mask = np.zeros((h, w), np.uint8)
    x0, y0, x1, y1 = rect_frac
    rect = (int(x0 * w), int(y0 * h), int((x1 - x0) * w), int((y1 - y0) * h))
    cv2.setRNGSeed(0)
    bg, fg = np.zeros((1, 65)), np.zeros((1, 65))
    cv2.grabCut(img, mask, rect, bg, fg, 8, cv2.GC_INIT_WITH_RECT)
    if hints:  # 바닥 그림자를 배경으로 지정(수동 힌트, 1125x2000 기준 좌표)
        for x, y in hints:
            cv2.circle(mask, (int(x / 1125 * w), int(y / 2000 * h)), int(0.011 * h), int(cv2.GC_BGD), -1)
        cv2.grabCut(img, mask, None, bg, fg, 8, cv2.GC_INIT_WITH_MASK)
    m = np.isin(mask, (cv2.GC_FGD, cv2.GC_PR_FGD)).astype(np.uint8)
    n, lab, stats, _ = cv2.connectedComponentsWithStats(m)
    m = (lab == 1 + np.argmax(stats[1:, cv2.CC_STAT_AREA])).astype(np.uint8)
    cont, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    return m, img


def crop(m, size=600):
    ys, xs = np.nonzero(m)
    c = m[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
    aspect = c.shape[1] / c.shape[0]
    c = cv2.resize(c, (round(size * aspect), size), interpolation=cv2.INTER_NEAREST)
    canvas = np.zeros((size, size * 2), np.uint8)
    x = (size * 2 - c.shape[1]) // 2
    canvas[:, x:x + c.shape[1]] = c
    return canvas, aspect


result = {}
GUBBY_FLOOR = [(360, 1590), (360, 1650), (360, 1710), (560, 1630), (560, 1690), (650, 1620), (730, 1560),
               (730, 1620), (730, 1690), (200, 1660), (260, 1680), (940, 1630), (850, 1700), (620, 1680)]
for key, rect, hints in (("noob", (0.02, 0.07, 0.98, 0.94), ()), ("gubby", (0.12, 0.15, 0.85, 0.87), GUBBY_FLOOR)):
    ref, img = reference_mask(os.path.join(root, "reference", f"{key}_master_ref.png"), rect, hints)
    alpha = cv2.imread(os.path.join(out, f"{key}_mask.png"), cv2.IMREAD_UNCHANGED)[:, :, 3]
    ren = (alpha > 127).astype(np.uint8)
    a, ra = crop(ref)
    b, rb = crop(ren)
    iou = float((a & b).sum() / (a | b).sum())
    overlay = np.full((*a.shape, 3), 30, np.uint8)
    overlay[(a & b) > 0] = (200, 200, 200)
    overlay[(a > 0) & (b == 0)] = (60, 60, 230)   # 원본에만 (빨강)
    overlay[(b > 0) & (a == 0)] = (230, 160, 40)  # 3D에만 (파랑)
    cv2.imwrite(os.path.join(out, f"{key}_overlay.png"), overlay[:, 250:950])
    result[key] = {"silhouetteIoU": round(iou, 4), "aspectRef": round(ra, 4), "aspect3d": round(rb, 4)}
    os.remove(os.path.join(out, f"{key}_mask.png"))


def eye_tilts(path):
    """구비의 두 눈 주축 기울기(도). +면 위쪽이 화면 오른쪽으로 기운다. [왼눈, 오른눈]"""
    g = cv2.cvtColor(cv2.imread(path), cv2.COLOR_BGR2GRAY)
    h, w = g.shape
    n, lab, st, cen = cv2.connectedComponentsWithStats((g < 80).astype(np.uint8))
    blobs = [i for i in range(1, n) if st[i, 4] > h * w * 0.00012 and 0.3 < st[i, 2] / st[i, 3] < 1.2
             and 0.3 * h < cen[i][1] < 0.55 * h]
    tilts = []
    for i in sorted(blobs, key=lambda i: cen[i][0]):
        ys, xs = np.nonzero(lab == i)
        _, vec = np.linalg.eigh(np.cov(np.vstack([xs - xs.mean(), -(ys - ys.mean())])))
        v = vec[:, 1] if vec[1, 1] >= 0 else -vec[:, 1]
        tilts.append(round(float(np.degrees(np.arctan2(v[0], v[1]))), 1))
    return tilts


ref_t = eye_tilts(os.path.join(root, "reference", "gubby_master_ref.png"))
got_t = eye_tilts(os.path.join(out, "gubby_match.png"))
ok = len(ref_t) == len(got_t) == 2 and all(a * b > 0 and abs(a - b) <= 12 for a, b in zip(ref_t, got_t))
result["gubbyEyeTiltDeg"] = {"reference": ref_t, "model": got_t, "pass": bool(ok)}
print(json.dumps(result))
with open(os.path.join(out, "silhouette_iou.json"), "w") as fh:
    json.dump(result, fh, indent=1)
