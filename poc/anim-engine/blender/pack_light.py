"""구운 결과(.npy)의 잡티를 고르고 렌더러가 읽는 .e5(RGB9E5, 점마다 4바이트) 로 바꾼다: pack_light.py <구운 폴더> <출력 폴더>"""
import glob, json, os, re, shutil, struct, sys, numpy as np
from scipy.ndimage import median_filter, gaussian_filter, distance_transform_edt
S, D = sys.argv[1:3]; os.makedirs(D, exist_ok=True)
for p in glob.glob(f'{S}/*.npy'):
    a = np.load(p).astype('float32'); a = a[tuple(distance_transform_edt(a.sum(2) == 0, return_distances=False, return_indices=True))]  # 빈 점은 가장 가까운 값으로 채운다
    b = np.clip(np.stack([gaussian_filter(median_filter(a[..., c], 3), .8) for c in range(3)], 2), 0, 60)
    e = np.clip(np.floor(np.log2(np.maximum(b.max(2), 1e-6))) + 16, 0, 31); k = 2.0 ** (e - 24); r = np.minimum(np.round(b / k[..., None]), 511).astype('uint32')
    (r[..., 0] | r[..., 1] << 9 | r[..., 2] << 18 | e.astype('uint32') << 27)[::-1].copy().tofile(f"{D}/{os.path.basename(p)[:-4]}.e5")
for p in glob.glob(f'{S}/*.glb'):  # 같은 소품이 둘이면 Blender 가 이름 뒤에 .001 을 붙인다: 원래 이름으로 되돌린다
    b = open(p, 'rb').read(); n = struct.unpack('<I', b[12:16])[0]; j = json.loads(b[20:20 + n])
    for o in j['nodes']: o['name'] = re.sub(r'\.\d{3}$', '', o['name'])
    t = json.dumps(j, separators=(',', ':')).encode(); t += b' ' * (-len(t) % 4); r = b[20 + n:]
    open(f'{D}/{os.path.basename(p)}', 'wb').write(b[:8] + struct.pack('<III', 20 + len(t) + len(r), len(t), 0x4E4F534A) + t + r)
for p in glob.glob(f'{S}/*.json') + glob.glob(f'{S}/probe*.f16'): shutil.copy(p, D)
