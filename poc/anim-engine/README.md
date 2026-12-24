# GlobloAni 3D 애니메이션 엔진 PoC

운영 코드와 분리된 독립 PoC입니다. `poc/anim-engine/` 밖의 파일은 쓰지 않습니다.
측정 결과와 판정 보고서(REPORT.md)는 저장소에 올리지 않고 별도로 전달합니다.

## 구조

```
scenes/*.json ──▶ engine/motion.mjs ──▶ 프레임별 관절 TRS·표정·카메라·소품 (엔진 중립)
                        │                    ├─▶ blender/render.py  (최종 렌더)
assets/masters.json ────┘                    └─▶ three/player.js    (미리보기)
assets/<id>/<id>_master.glb  ◀── 두 엔진이 같은 파일을 읽는다
```

| 경로 | 내용 |
|---|---|
| `blender/build_masters.py` | 뉴비·구비 MASTER 생성(`.blend`, `.glb`, `masters.json`) |
| `blender/review.py` | 원본 시점·정면·측면·후면·표정 검수 렌더 |
| `blender/render.py` | baked Scene → PNG, 프레임 해시 캐시 |
| `blender/validate.py` | 전 프레임 크기·접지·순간이동·관통·화면 이탈 검사 |
| `engine/motion.mjs` | 동작 라이브러리와 Scene 평가기 |
| `engine/bake.mjs` | Scene JSON → baked JSON + 프레임 해시 |
| `three/render.mjs` | Headless 프레임 출력 / 실시간 녹화 |
| `three/preview.mjs` | 휴대폰용 단일 HTML 미리보기 생성 |
| `tools/` | 일괄 렌더, 실루엣 IoU, 검수 모음판, 회귀 검사 |

## 공통 자산 규격 (`globloani.masters/1`)

- 형식: GLB / glTF 2.0, 단위 m, 오른손 좌표계, **+Y 위, +Z 정면**, `_L`은 캐릭터 기준 왼쪽(+X)
- Blender 변환(렌더러 안에서만): 위치 `(x,y,z) → (x,-z,y)`, 회전 `(x,y,z,w) → (w,x,-z,y)`
- MASTER ID / 버전: `GA-CHAR-NOOB` · `GA-CHAR-GUBBY`, `1.0.0-rc1`(사용자 검수 전).
  Scene은 `ID@버전`으로 참조하며 버전이 다르면 실행을 거부합니다.
- 관절은 이름 있는 노드 계층, 파트는 강체 메시입니다. 스키닝과 스케일 애니메이션이 없어
  어떤 동작에서도 메시 크기가 바뀌지 않습니다.
- 표정은 눈·입 메시의 모프 타깃 `happy` `surprise` `sad` `angry` (기본 = 0)

```
NOOB  root ─ body ┬ torso ┬ head
                  │       ├ shoulder_L ─ elbow_L ─ wrist_L
                  │       └ shoulder_R ─ elbow_R ─ wrist_R
                  ├ hip_L ─ foot_L
                  └ hip_R ─ foot_R
GUBBY root ─ body ┬ head ┬ ear_L
                  │      └ ear_R
                  ├ leg_FL, leg_FR, leg_BL, leg_BR
                  └ tail
```

노드 이름은 `NOOB_j_<관절>`, 메시는 `NOOB_m_<파트>`입니다(Three.js가 지우는 문자를 쓰지 않습니다).

## Scene JSON (`globloani.scene/1`)

| 키 | 내용 |
|---|---|
| `meta` | `id, title, fps, duration, width, height` |
| `environment` | `background, ambient{color,intensity}, sun{color,intensity,azimuth,elevation}, ground, static[]` |
| `camera.keys[]` | `t, pos[3], target[3], fov(세로, 도), ease?` |
| `actors[]` | `id, master, start{pos:[x,z], yaw}, clips[], expressions[{t,name}]` |
| `clips[]` | `action, t0, t1`, 선택: `to:[x,z]`(이동), `follow, offset, lag, maxSpeed`, `face`(각도 또는 actor id), `height`(점프), `fadeIn, fadeOut, ease` |
| `props[]` | `id, parts[], track[{t0,t1, pos, to?, arc?, rotation} \| {t0,t1, attach{actor,joint,offset}, rotation}]` |

`parts[]`는 `box[w,h,d]`, `sphere[r]`, `cylinder[rTop,rBottom,h]`, `cone[r,h]` 기본 도형입니다.
예제: `scenes/compare.json`, `compare_edit.json`, `story.json`, `actions.json` (`scenes/make_scenes.py`가 생성).

동작 ID — 뉴비: `idle walk run wave surprise sad think offer laugh sit sitlaugh fall getup`,
구비: `idle walk run follow turn lookAway tilt ears jump surprise joy nibble`.

## 재현 방법 (Ubuntu 24.04, GPU 불필요)

```bash
# Blender 4.3.0 공식 Python 모듈(PyPI)은 Python 3.11 전용
apt-get install -y libegl1 libegl-mesa0 libgl1-mesa-dri ffmpeg fonts-noto-cjk
uv venv -p python3.11 .venv
uv pip install -p .venv bpy==4.3.0 'numpy<2' pillow 'opencv-python-headless==4.10.0.84'
npm install                      # three 0.185.1, esbuild
# Playwright 와 Chromium 은 이 환경에 미리 설치된 것을 씁니다.
# 다른 곳에서는: npm install -g playwright && npx playwright install chromium

.venv/bin/python -I blender/build_masters.py assets
.venv/bin/python -I blender/review.py "$PWD" --expressions && .venv/bin/python -I tools/iou.py "$PWD"
node tools/check.mjs
PY=$PWD/.venv/bin/python bash tools/run_blender.sh
node three/render.mjs frames   scenes/compare.json out/video/compare_three_360p.mp4
node three/render.mjs realtime scenes/compare.json out/video/compare_three_realtime.webm
node three/preview.mjs scenes/story.json out/preview_story.html
```

프레임 캐시와 baked JSON은 `work/`(Git 제외)에 생깁니다.
