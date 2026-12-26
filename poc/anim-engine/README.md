# GlobloAni 3D 애니메이션 엔진 PoC

엔진 본체는 `lib/anim3d/` 로 옮겼습니다(운영과 같은 코드 한 벌). 이 폴더의 `engine/`·`three/` 는 그 파일을 이어 주는 연결 파일이고,
아래 명령은 그대로 동작합니다. MASTER 제작 도구·장면·검증 기록만 여기에 남습니다. Tracker 연결은 `docs/anim3d.md` 를 보세요.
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
| `private/build_masters.py` (비공개, ZIP 에만 있음) | 뉴비·구비 MASTER 생성(`.blend`, `.glb`, `masters.json`) |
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

.venv/bin/python -I private/build_masters.py assets
.venv/bin/python -I blender/review.py "$PWD" --expressions && .venv/bin/python -I tools/iou.py "$PWD"
node tools/check.mjs
PY=$PWD/.venv/bin/python bash tools/run_blender.sh
node three/render.mjs frames   scenes/compare.json out/video/compare_three_360p.mp4
node three/render.mjs realtime scenes/compare.json out/video/compare_three_realtime.webm
node three/preview.mjs scenes/story.json out/preview_story.html
```

연출 계획 → 장면 → 미리보기 → 승인 → MP4 흐름은 [DIRECTOR.md](DIRECTOR.md) 를 봅니다.

프레임 캐시와 baked JSON은 `work/`(Git 제외)에 생깁니다.

## 2세대 장면 (`meta.motion: 2`) — 동작·표정·배경·소품·카메라 MASTER

`meta.motion` 이 2 이상인 Scene 만 `engine/stage.mjs` 로 평가합니다. 기존 Scene 은 종전 경로를 그대로 씁니다.
목록과 ID·버전은 [MASTERS.md](MASTERS.md) 에 있습니다.

| 경로 | 내용 |
|---|---|
| `blender/build_env.py` | 배경 6·소품 30 GLB 와 `registry.json` 생성 |
| `engine/library.mjs` | 동작 라이브러리(뉴비 30, 구비 20 + 연출용 추가 동작) |
| `engine/emotion.mjs` | 표정 15종 ID 와 표정별 몸짓 |
| `engine/camera.mjs` | 카메라 프리셋 10종, 정점 기준 자동 구도 |
| `engine/stage.mjs` | 소품 상태·경첩·부착, 손 IK, 효과(눈물·땀·크림) |
| `three/env.js` | 배경·소품 로드, 벽 숨김, 접지 그림자 |
| `scenes/make_content.py` → `scenes/v2/` | 동작·표정·배경·소품·카메라 시험 장면과 콘텐츠 2편 |
| `tools/validate2.mjs` | 발 미끄러짐·관절 급변·관통·벽·손 접촉·화면 이탈 전 프레임 검사 |
| `tools/param_check.mjs` | 동작 50종의 시간·강도·반복·거리·속도 변화 검사 |
| `tools/master_regress.py` | MASTER 외형 보존, 구비 눈 방향 회귀 검사 |

Scene 의 주요 항목: `background`, `camera.shots[{t0,t1,preset,subjects,azimuth?,elevation?,fill?,hide?}]`,
`props[{id,asset,pos,track[]}]`, 동작 클립의 `dist/dir/speed/intensity/repeat/fadeIn/fadeOut/startPose/endPose/target/hand/contact/face/follow`.
예제는 `scenes/v2/video_a.json`, `video_b.json` 입니다.

표정 15종이 들어간 MASTER `1.1.0-rc1` 의 생성 코드는 캐릭터 형상이 담겨 있어 저장소에 두지 않습니다(별도 ZIP).
따라서 캐릭터가 나오는 2세대 장면은 저장소만으로는 재현되지 않습니다.

```bash
.venv/bin/python -I blender/build_env.py assets
.venv/bin/python -I private/faces_v11.py assets/masters-1.1.0-rc1   # ZIP 에만 있음
python3 scenes/make_content.py
node tools/validate2.mjs scenes/v2/video_a.json scenes/v2/video_b.json
node tools/param_check.mjs
tools/render_final.sh
```

## 뉴비 무릎 관절과 보행 (MASTER `1.2.0-rc1`)

`knee_L/R` 관절이 있는 MASTER 는 `engine/legs.mjs` 가 발목 목표에서 고관절·무릎·발목 각을 풉니다.
걷기·달리기(교차 보행), 몸 낮춤(`drop`), 발 들기(`step*`)가 무릎을 굽혀 처리됩니다.
무릎이 없는 MASTER(1.1.0 이하)는 종전 계산을 그대로 씁니다. 1.2.0 생성 코드는 1.1.0 과 같은 이유로 비공개입니다.

```bash
.venv/bin/python -I private/legs_v12.py assets/masters-1.2.0-rc1     # ZIP 에만 있음
node tools/gait_check.mjs 1.2.0-rc1                                  # 팔·다리 위상, 무릎 각, 발 미끄러짐·접지
node tools/knee_impact.mjs                                           # 동작 50종을 1.1.0 과 비교
node tools/gait_rest.mjs && .venv/bin/python -I tools/gait_rest.py out/v2/measurements/gait_rest.json
node tools/gait_video.mjs out/v2/gait/noob_gait_before_after.mp4     # 수정 전후 비교 영상
```

### 관절 연동 동작 (TASK 05 보완)

무릎 MASTER 에서 앉기·일어서기·넘어지기·일어나기·쪼그려 앉기(`crouch`)·점프·착지·계단 오르기(`stairs`)·발 차기는
`library.mjs` 의 `KNEE` 정의를 씁니다(IK 는 `legs.mjs` 그대로). 걷기·달리기의 보폭·걸음 빈도는 `gaitStride(속도)` 가 정합니다.
무릎이 없는 MASTER 와 구비의 동작은 바뀌지 않습니다.

```bash
node tools/joint_check.mjs 1.2.0-rc1                                   # 관절 범위·접지·미끄러짐·관통·무게중심
node tools/joint_video.mjs out/v2/joint/noob_joint_review.mp4          # 통합 검수 영상(옆 + 비스듬히)
```

알려진 한계: 이동 구간의 `t0`·`t1` 이 1/24초 배수가 아니면 경계 한 프레임에서 이동이 빨라집니다.
계단은 오르기만 지원합니다(`stairPlan` 의 단 높이·폭과 같은 계단을 장면에 놓아야 합니다).

## 동작 연속성 (MASTER `1.3.0-rc1`, 검수 전)

무릎 MASTER 의 자세는 다음 순서로 만듭니다. 무릎이 없는 MASTER(1.1.0 이하)와 구비는 종전 계산 그대로입니다.

- `engine/flow.mjs`: 키 사이를 끊지 않는 단조 3차 보간(관절별 시점 차이 포함), 이동 가감속(임계 감쇠), 상체 관절의 뒤따름 스프링
- `engine/library.mjs` `planSteps`: 바닥에 고정되는 발자국 계획(속도 변화·멈춤 포함). `KNEE` 동작은 준비 → 동작 → 잔여 움직임 키를 갖습니다
- 1.3.0 형상: 고관절 원통 대신 골반 블록, 발목 연결부 추가. 생성 코드는 비공개(ZIP 에만 있음)

```bash
.venv/bin/python -I private/legs_v13.py assets/masters-1.3.0-rc1
node tools/smooth_check.mjs out/v3/smooth_after.json                          # 대표 연결 동작 5종의 속도·가속도·정지·접지·급회전
git archive d6414cd . | tar -x -C work/v2/before                              # 수정 전 엔진(node_modules·assets 는 링크)
node tools/smooth_check.mjs out/v3/smooth_before.json 1.2.0-rc1 work/v2/before/engine
node tools/flow_video.mjs out/v3/noob_motion_before_after.mp4 work/v2/before  # 전후 비교 영상
```

## 영상 검수 반영: 걷기·달리기·앉기·일어서기

- 걸음 빈도: 보통 걷기 0.9 m/s ≈ 2.0, 빠른 걷기 1.6 m/s ≈ 2.6, 달리기 3.2 m/s ≈ 2.9 걸음/초 (`library.mjs` `STRIDE`)
- 달리기: 가속하면 발이 뒤에 남아 밀고 골반부터 앞으로 기울며, 감속하면 발이 앞에 놓입니다(`balance`). 뿌리 이동은 장면의 `to` 보다 늦게 따라갑니다
- 낮은 좌면(발이 바닥에 닿는 높이, 예: `seat: 0.27, back: 0.336`)에서는 발을 둔 채 단계별로 앉고 일어섭니다. 높은 좌면(기존 의자 0.52)은 종전 동작입니다

```bash
node tools/review_check.mjs out/v4/review_after.json
node tools/flow_video.mjs out/v4/noob_walk_run_sit_stand_before_after.mp4 work/v2/before2/poc/anim-engine 1.3.0-rc1 1.3.0-rc1 all review_scenes
```

## 캐릭터 9종과 동작 등급

- 인간형 6종과 청소로봇은 같은 16관절을, 검은 구비는 구비의 관절·표정·동작을 그대로 씁니다. 형상과 생성 코드는 비공개입니다.
- 청소로봇: `engine/robot.mjs`. 행동 `drive`(normal·sudden·reverse) `clean` `ride` `dismount`, 동작 `spin` `brake` `crash` `charge` `lowbattery` `broken`
- 모두가 쓰는 행동: `pursue`(쫓고 쫓기기) `flee` `bump`(충돌·반동)
- `action` 제어: `speed`(배속) `intensity`(상체 동작 크기) `repeat` `fade`(전환 초) `expression`(함께 짓는 표정)
- 쓰러져 끝나는 동작은 누운 자세를 유지하고, 다음 행동 전에 누운 방향에 맞춰 스스로 일어납니다.
- 등급: PASS 는 AI·연출이 자유롭게, WARNING 은 사람이 고를 때만(`allowWarning: true`), FAIL 은 쓰지 못합니다. 등급표는 비공개 자산 `env/motion_quality.json` 입니다.

```bash
node tools/motions/check.mjs <버전> <캐릭터> all <결과>/<캐릭터>@<버전>.json
node tools/motions/grade.mjs <결과> assets/env/motion_quality.json
```

## 배경·소품과 화면 품질

- `blender/build_env.py`(기존 배경 6·소품 30), `blender/env_more.py`(추가 배경 6·소품 25)가 배경과 소품을 만듭니다. 결과 GLB 는 비공개 자산 폴더에 둡니다.
- `engine/world.mjs` 시간·날씨·계절, 이동 영역, 충돌, 상태값, 슬로모션 · `engine/interact.mjs` 상호작용 · `engine/effects.mjs` 가벼운 효과 · `three/look.js` 재질·조명·그림자·차폐·심도
- 품질 단계: `node three/render.mjs frames <장면.json> <out.mp4> --preset preview|standard|final` (360p / 720p / 1080×1920). 장면과 MASTER 는 같고 크기와 계산량만 다릅니다.
