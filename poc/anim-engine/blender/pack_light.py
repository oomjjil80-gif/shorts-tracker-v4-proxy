"""구운 결과(.npy)의 잡티를 고르고 렌더러가 읽는 .f16 으로 바꾼다: pack_light.py <구운 폴더> <출력 폴더> <이름...>"""
import sys, shutil, numpy as np
from scipy.ndimage import median_filter, gaussian_filter
S, D = sys.argv[1:3]
for n in sys.argv[3:]:
    if n != 'probe':
        a = np.load(f'{S}/{n}.npy').astype('float32'); m = (a.sum(2) > 0).astype('float32')
        b = np.stack([np.where(m > 0, median_filter(a[..., c], 3), 0) for c in range(3)], 2); w = gaussian_filter(m, 1.1)[..., None]
        b = np.where(m[..., None] > 0, gaussian_filter(b, (1.1, 1.1, 0)) / np.maximum(w, 1e-3), 0); q = np.ones((*a.shape[:2], 4), 'float16'); q[..., :3] = b; q = q[::-1]; q.copy().tofile(f'{D}/{n}.f16'); shutil.copy(f'{S}/{n}.glb', D)
    else: shutil.copy(f'{S}/{n}.f16', D)
    shutil.copy(f'{S}/{n}.json', D)
