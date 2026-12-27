// 카메라 MASTER 10종. 대상의 실제 정점 위치에 맞춰 거리·시선을 계산한다(자동 프레이밍).
import { Vector3 } from 'three';

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const ease = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
const D2R = Math.PI / 180;

// part: 화면에 맞출 범위, az: 방위각('front'=대상 정면), fill: 안전영역 대비 채움 비율([시작,끝]이면 줌)
export const PRESETS = {
  full_front: { id: 'GA-CAM-FULL-FRONT', name: '전신 정면', part: 'full', az: 'front', azScale: 1, el: 8, fov: 30, fill: 0.86, smooth: 0.3 },
  full_side: { id: 'GA-CAM-FULL-SIDE', name: '전신 측면', part: 'full', az: 'side', el: 7, fov: 30, fill: 0.86, smooth: 0.3 },
  upper_body: { id: 'GA-CAM-UPPER', name: '상반신', part: 'upper', az: 'front', azScale: 0.75, el: 6, fov: 28, fill: 0.88, smooth: 0.3 },
  face_closeup: { id: 'GA-CAM-FACE', name: '얼굴 클로즈업', part: 'head', az: 'front', azScale: 0.75, el: 3, fov: 24, fill: 0.8, smooth: 0.22 },
  two_shot: { id: 'GA-CAM-TWO', name: '두 캐릭터', part: 'full', az: 0, el: 12, fov: 30, fill: 0.92, smooth: 0.35 },
  follow: { id: 'GA-CAM-FOLLOW', name: '따라가기', part: 'full', az: 0, el: 13, fov: 32, fill: 0.66, smooth: 0.45 },
  prop_closeup: { id: 'GA-CAM-PROP', name: '소품 클로즈업', part: 'full', az: 14, el: 20, fov: 26, fill: 0.68, smooth: 0.25 },
  slow_zoom_in: { id: 'GA-CAM-ZOOM-IN', name: '천천히 줌인', part: 'full', az: 0, el: 10, fov: 30, fill: [0.76, 0.98], smooth: 0.35 },
  snap_zoom: { id: 'GA-CAM-SNAP', name: '빠른 반응 줌', part: 'upper', az: 'front', azScale: 0.65, el: 4, fov: 28, fill: [0.6, 0.9], zoomTime: 0.22, smooth: 0.15 },
  reaction: { id: 'GA-CAM-REACTION', name: '코미디 리액션 컷', part: 'head', az: 'front', azScale: 0.55, el: -4, fov: 27, fill: [0.66, 0.8], smooth: 0.2 },
};

export const SAFE = 0.95; // 화면 안전영역: 가장자리에서 2.5% 안쪽
const UP = new Vector3(0, 1, 0);
/** 앞뒤 n 프레임의 최댓값을 코사인 가중 평균낸다: 속도가 튀지 않고, 원래 값보다 작아지지 않는다 */
const cover = (list, n) => {
  const at = (l, i) => l[clamp(i, 0, l.length - 1)];
  const max = Array.from({ length: list.length + 2 * n }, (_, i) => Math.max(...Array.from({ length: 2 * n + 1 }, (_, k) => at(list, i - 2 * n + k))));
  const w = Array.from({ length: 2 * n + 1 }, (_, k) => 1 + Math.cos((Math.PI * (k - n)) / (n + 1))), sum = w.reduce((x, y) => x + y, 0);
  return list.map((_, i) => w.reduce((acc, x, k) => acc + x * max[i + k], 0) / sum);
};

/**
 * @param points (subjectId, part, frame) → Vector3[] (월드 좌표)
 * @param yawOf  (subjectId, frame) → 도 (없으면 0)
 */
export function cameraTrack({ shots, frames, fps, aspect, range: whole, points, yawOf }) {
  const out = new Array(frames);
  for (const shot of shots) {
    const range = shot.range ?? whole; // 이어진 다른 배경의 컷은 그 배경의 범위를 쓴다
    const preset = PRESETS[shot.preset];
    if (!preset) throw new Error(`unknown camera preset ${shot.preset}`);
    const a = Math.max(0, Math.round(shot.t0 * fps)), b = Math.min(frames, Math.round(shot.t1 * fps));
    if (b <= a) continue;
    const part = shot.part ?? preset.part;
    const mid = Math.min(b - 1, a + Math.round(Math.min((b - a) / 2, fps * 0.6)));
    let az = shot.azimuth;
    if (az === undefined) {
      const yaw = yawOf(shot.subjects[0], mid);
      if (preset.az === 'front') az = yaw * preset.azScale;
      else if (preset.az === 'side') az = yaw > 0 ? yaw - 75 : yaw + 75;
      else az = preset.az;
    }
    az = clamp(((az + 540) % 360) - 180, range.azimuth[0], range.azimuth[1]);
    const el = clamp(shot.elevation ?? preset.el, -8, 45);
    const fov = shot.fov ?? preset.fov;
    const tanV = Math.tan((fov * D2R) / 2), tanH = tanV * aspect;
    const dir = new Vector3(Math.sin(az * D2R) * Math.cos(el * D2R), Math.sin(el * D2R), Math.cos(az * D2R) * Math.cos(el * D2R));
    const right = new Vector3().crossVectors(UP, dir).normalize();
    const up = new Vector3().crossVectors(dir, right).normalize();

    // 프레임마다 채움 1.0 기준의 시선점과 거리를 구한 뒤, 컷 안에서 부드럽게 한다
    const lift = shot.shift?.[1] ?? 0; // 촬영 감독: 대상을 화면 가운데보다 조금 위에 둔다(아래쪽은 제목이 덮는다)
    const raw = [];
    for (let f = a; f < b; f++) {
      // freeze: 대상이 문으로 나간 뒤에는 나가기 직전 자리를 계속 본다
      const pts = shot.subjects.flatMap((s) => points(s, part, shot.freeze === undefined ? f : Math.max(a, Math.min(f, Math.round(shot.freeze * fps) - 1))));
      const lo = new Vector3(Infinity, Infinity, Infinity), hi = lo.clone().negate();
      for (const p of pts) { lo.min(p); hi.max(p); }
      const target = lo.clone().add(hi).multiplyScalar(0.5);
      let dx = 0, dy = 0;
      const r = new Vector3();
      for (const p of pts) {
        r.subVectors(p, target);
        const z = r.dot(dir);
        dx = Math.max(dx, z + Math.abs(r.dot(right)) / tanH);
        dy = Math.max(dy, z + Math.abs(r.dot(up)) / tanV);
      }
      raw.push([target.x, target.y, target.z, Math.max(dx, dy)]);
    }
    const tau = (shot.smooth ?? preset.smooth) * fps;
    const k = tau > 0 ? 1 - Math.exp(-1 / tau) : 1;
    const pass = (rows) => { let acc = rows[0]; return rows.map((row) => (acc = acc.map((v, i) => v + (row[i] - v) * k))); };
    const smooth = pass(pass(raw).reverse()).reverse(); // 앞뒤 두 번: 지연 없는 평활

    const fill = shot.fill ?? preset.fill;
    const base = smooth.map((row, i) => {
      let amount = fill;
      if (Array.isArray(fill)) {
        const dur = preset.zoomTime ?? (b - a) / fps;
        const u = i / fps / dur;
        // 빠른 줌은 살짝 지나쳤다 돌아온다
        amount = preset.zoomTime ? lerp(fill[0], fill[1], ease(u)) + 0.05 * Math.sin(Math.PI * clamp((u - 0.7) / 0.9, 0, 1)) : lerp(fill[0], fill[1], ease(u));
      }
      return row[3] / amount;
    });
    // 안전영역(shot.safe, 자동 카메라가 켠다): 부드럽게 따라가느라 대상이 화면 밖으로 나가는 만큼 더 물러난다
    const extra = shot.safe ? cover(smooth.map((row, i) => {
      const target = new Vector3(row[0] + (shot.offset?.[0] ?? 0), row[1] + (shot.offset?.[1] ?? 0), row[2]), q = new Vector3();
      if (lift) target.addScaledVector(up, -lift * tanV * base[i]);
      let need = 0;
      for (const p of shot.subjects.flatMap((s) => points(s, part, shot.freeze === undefined ? a + i : Math.max(a, Math.min(a + i, Math.round(shot.freeze * fps) - 1))))) {
        q.subVectors(p, target);
        need = Math.max(need, q.dot(dir) + Math.max(Math.abs(q.dot(right)) / tanH, Math.abs(q.dot(up)) / tanV) / SAFE);
      }
      return Math.max(0, need - base[i]);
    }), Math.round(fps * 0.4)) : null;

    for (let f = a; f < b; f++) {
      const row = smooth[f - a];
      const want = base[f - a] + (extra?.[f - a] ?? 0), dist = clamp(want, 1.15, range.maxDistance);
      // 배경 때문에 더 물러날 수 없으면 화각을 넓혀 담는다
      const wide = shot.safe && want > dist ? Math.min(50, (2 * Math.atan((tanV * want) / dist)) / D2R) : fov;
      const target = [row[0] + (shot.offset?.[0] ?? 0), row[1] + (shot.offset?.[1] ?? 0), row[2]];
      if (lift) for (const [i, u] of [up.x, up.y, up.z].entries()) target[i] -= u * lift * tanV * dist;
      const pos = [target[0] + dir.x * dist, Math.max(0.18, target[1] + dir.y * dist), target[2] + dir.z * dist];
      out[f] = { pos, target, fov: wide, preset: shot.preset, part, subjects: shot.subjects };
      if (shot.gone) out[f].gone = shot.gone; // 카메라를 막아 이 컷에서만 비우는 나무·기둥
      if (shot.hide) out[f].hide = shot.hide; // 인서트 컷: 화면 밖으로 빼는 배우
    }
  }
  // 빈 구간은 직전 컷 유지
  let last = out.find(Boolean);
  for (let f = 0; f < frames; f++) out[f] = last = out[f] ?? last;
  return out;
}
