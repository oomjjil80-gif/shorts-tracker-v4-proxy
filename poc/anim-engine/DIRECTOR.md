# 자동 연출 엔진과 상호작용 카탈로그

## 흐름

```
기획안 문장 · 이야기 구조 (globloani.story/1) ──auto/──▶ 연출 계획 (globloani.plan/1)   ← 자동 연출 감독
연출 계획 (globloani.plan/1) ──engine/plan.mjs──▶ 연출 Scene JSON
기획 문장(.txt) ──engine/brief.mjs──▶ 연출 Scene JSON (globloani.director/1)   ← 보조
연출 Scene JSON ──engine/director.mjs──▶ 검증 ──▶ 엔진 장면 (globloani.scene/1, motion 2) + 상호작용 이벤트
엔진 장면 ──engine/stage.mjs → three/render.mjs──▶ 영상
```

```bash
node tools/auto.mjs <이야기.txt> <계획.json> [장면.json]   # 이야기 → 연출 계획 + 제작 전 검사
node tools/plan.mjs <계획.json> <장면.json>          # 검증 + 자동 카메라
node tools/plan.mjs --catalog <catalog.json>         # AI 감독에게 줄 MASTER 목록·스키마
node three/preview.mjs <장면.json> <preview.html>    # 휴대폰 미리보기·수정
node tools/approve.mjs <장면.json>                   # 사용자가 확인한 장면 승인
node three/render.mjs frames <장면.json> <영상.mp4> --require-approval <장면.json>.approval.json
node tools/direct.mjs <기획.txt | 연출.json> <장면.json> [--spec 연출.json]
node three/render.mjs frames <장면.json> <영상.mp4> --ss 1.5
node tools/director_check.mjs            # 검증 규칙 검사
node tools/interaction_check.mjs <장면.json...>   # 관통·접촉·순간이동·도착 시각
```

유료 AI API 를 쓰지 않습니다. `brief.mjs` 는 AI 가 아니라 정해진 낱말만 아는 규칙 변환기입니다(보조).
자동 연출은 `lib/anim3d/auto` 가 하고, 기존 Tracker AI 연출 감독은 이야기 구조만 채웁니다.

## 자동 연출 감독 (lib/anim3d/auto)

이야기만 주면 자리·동작·표정·시선·카메라·소리 시점·시간을 정해 연출 계획을 만듭니다. AI 를 쓰지 않습니다.
이야기는 두 가지로 받습니다. 어느 쪽이든 나오는 것은 아래의 연출 계획이고, 저장·승인·부분 수정·렌더는 그 계획으로 합니다.

- **기획안 문장**: `제목 / 길이 / 장소 / 등장인물 / 소품 / 스토리` 를 적은 글. `story.mjs` 가 읽습니다. 못 읽은 문장은 `unread`, 목록에 없는 물건·인물은 `missing` 으로 돌려주고 비슷한 것으로 바꾸지 않습니다.
- **이야기 구조** (`globloani.story/1`): 기존 AI 연출 감독이나 외부 AI 가 채우는 짧은 표입니다. 지시문은 `storyGuide()` 가 실제 자산으로 만듭니다.

```json
{"schema":"globloani.story/1","meta":{"title":"…","seconds":[15,20]},"background":"park","world":{"weather":"rain"},
 "cast":["noob","gubby"],"beats":[{"act":"give","who":["noob"],"target":"gubby","prop":"ball"},{"act":"steal","who":["black"],"target":"gubby","prop":"ball","try":true},
 {"act":"motion","motion":"바이올린 켜기","who":["mom"]},{"act":"celebrate","who":["noob","gubby"]}]}
```

`"cuts":"exact"` 를 넣으면 beat 하나를 CUT 하나로 지키고(장면 수가 정해진 프로젝트), 없으면 표정 CUT 을 끼우거나 "비틀거리다 넘어진다"를 한 CUT 으로 묶습니다.

- **동작**: 의미로 찾아 PASS → 등급이 없는 기본 동작 → WARNING(`allowWarning` 과 검수 표시) 순서로 고르고 FAIL 은 고르지 않습니다. 기본 동작은 검증된 것으로 세지 않습니다(`UNVERIFIED`).
- **시간**: `meta.seconds` 안에 들도록 빠르기를 맞춥니다. 행동이 많아 못 맞추면 `LENGTH` 로 알립니다.
- **되풀이**: 초안을 빠르게 계산해 겹침이 있는 CUT 만 다른 방법으로 바꾸고, 안 되면 배치를 바꿉니다. 제한 시간(`LIMITS.directMs`) 안에서 가장 나은 것을 고릅니다.
- **소리**: 효과음은 부딪히고 잡고 넘어지는 순간에 맞춘 이름과 시각, 배경음은 `bgm: {cue: start|change|stop, mood}` 시점만 적습니다. 음원은 넣지 않습니다.

제작 전 검사(`precheck.mjs`)는 CUT 마다 `issues:[{level, code, message, at, hint}]` 를 줍니다. `fix` 는 고쳐야 할 것, `review` 는 사람이 볼 것입니다. 렌더를 막지는 않습니다.

| code | 내용 |
|---|---|
| `PENETRATION` `BALL` `PROP` `FURNITURE` | 몸·공·소품·가구 겹침 |
| `CONTACT` `HELD` `PROP_JUMP` | 손이 닿지 않음, 든 물건이 손에서 떨어짐, 소품이 순간 이동 |
| `FACE_HIDDEN` `OCCLUDED` `HEADROOM` `SAFE_AREA` `EDGE` | 얼굴 가림, 위쪽 여백, 화면 밖 잘림 |
| `CUT_SHORT` `CUT_LONG` `LENGTH` `HOOK` `ENDING` `CONTINUITY` | CUT·전체 길이, 첫 행동 시각, 마무리, CUT 사이 위치 |
| `MOTION_FAIL` `MOTION_WARNING` `KNOWN_DEFECT` | 동작 등급, 이미 알려진 관통 조합 |

## 연출 계획 (globloani.plan/1)

```json
{
  "schema": "globloani.plan/1",
  "meta": { "id": "ep1", "title": "…", "fps": 30, "width": 1080, "height": 1920 },
  "background": "house_yard",
  "cast": [{ "id": "noob", "character": "GA-CHAR-NOOB", "pos": [-0.9, 0.3], "yaw": 55 }],
  "props": [{ "id": "ice", "asset": "icecream", "heldBy": { "actor": "noob", "at": "hand_R" } }],
  "scenes": [{
    "id": "brag", "beat": "setup", "note": "…", "transition": "cut",
    "camera": { "preset": "two_shot" },
    "sfx": [{ "name": "ding", "offset": 0.3 }],
    "steps": [{ "actor": "noob", "do": "expression", "name": "happy", "duration": 1 }]
  }]
}
```

- `beat`: `setup` `action` `twist`(앞에 0.35초 뜸) `reaction`(뜸 0.15초, 뒤에 0.7초 여운). `pause`·`hold` 로 직접 지정.
- `steps[]` 는 아래 상호작용 카탈로그의 동사입니다.
- `sfx` 는 이름과 시각만 `events` 에 남깁니다. 음원은 없습니다(권리를 확인한 음원을 나중에 연결).
- 없는 MASTER·동작·표정·전환·효과음, 지원하지 않는 항목은 무시하지 않고 `{code, path, message, fix, suggest}` 로 돌려줍니다.

## 자동 카메라 (engine/shotplan.mjs)

컷마다 좌우 각도(-55~55°)를 골라 얼굴이 보이고, 캐릭터·소품·배경에 가리지 않으며, 가까운 구도를 씁니다.
필요하면 몸을 최대 35° 돌립니다(접촉 중에는 돌리지 않음). 표정이 바뀌는 순간에는 리액션 컷을 넣고,
어느 각도에서도 얼굴이 안 보이면 그 컷을 만들지 않습니다. 직접 지정한 `camera.shots` 는 바꾸지 않습니다.
`node tools/face_report.mjs <장면.json...>` 로 얼굴이 보이는 시간 비율을 잽니다.

## 미리보기·수정

`preview.mjs` 가 만드는 단일 HTML: 재생·타임라인·한 프레임 이동, 캐릭터별 동작·표정·시작·길이·위치·방향,
카메라 프리셋·거리·각도, 실행 취소, 원본 복원, 수정한 Scene JSON 내보내기, 화질 자동 조절, 실제 FPS 표시.
편집 규칙은 화면과 분리된 `engine/editor.mjs` 입니다(Tracker UI 에서 재사용).

## 렌더

`three/render.mjs frames` 는 30프레임 구간으로 나눠 브라우저 여러 개(`--workers`)로 그리고 다시 인코딩 없이 잇습니다.
`--cache <dir>` 를 주면 바뀐 구간만 다시 그리고, 중단한 뒤 같은 명령을 실행하면 이어서 합니다.

## 연출 Scene JSON

| 필드 | 내용 |
| --- | --- |
| `schema` | `globloani.director/1` |
| `meta` | `id`, `title`, `fps`, `width`, `height`, `duration`(비우면 자동) |
| `background` | 배경 카탈로그 id |
| `actors[]` | `id`, `master`(`GA-CHAR-…@버전`), `start.pos [x,z]`, `start.yaw` |
| `props[]` | `id`, `asset`(소품 카탈로그), `pos` 또는 `heldBy {actor, at}` |
| `timeline[]` | `actor`, `do`(동사), 동사별 값, `id`·`after`·`at`·`delay`·`parallel` |
| `camera.shots[]` | 선택. 비우면 사건에 맞춰 자동 배치 |

엔진 장면으로 바뀌면서 다음이 채워집니다: 캐릭터별 동작 트랙(`clips`, 시작·끝 시각), 표정(`expressions`),
시선(`gaze`), 이동 경로(`to`/`follow`), 소품 부착·소유권 전환(`track[].attach`), 물리(`track[].physics`),
카메라 컷(`camera.shots`), 상호작용 이벤트(`events`).

시간 배치: 사건은 적힌 순서대로, 관련 캐릭터가 한가해진 뒤 시작합니다.
`parallel: true` 는 앞 사건과 함께, `after: "<id>"` 는 그 사건이 끝난 뒤, `at` 은 지정 시각(겹치면 `ACTOR_BUSY`).
동작 연결(섞임·접지)은 기존 모션 엔진이 처리합니다.

## 상호작용 카탈로그

| 동사 | 내용 | 주체 | 값 |
| --- | --- | --- | --- |
| `walk` / `run` | 이동 | 누구나 | `to [x,z]` |
| `approach` | 상대를 보며 접근 | 누구나 | `target`, `distance`, `gait` |
| `together` | 함께 걷기·달리기(같이 도착) | 누구나 | `with`, `to`, `gait` |
| `follow` | 따라가기 | 누구나 | `target`, `duration`, `distance` |
| `look` | 바라보기(시선) | 누구나 | `target` \| `prop` \| `point`, `duration` |
| `give` | 건네고 받기(소유권 이전) | 둘 중 하나는 손 | `target`, `prop` |
| `take` | 빼앗기(상대 반응 포함) | 누구나 | `from`, `prop` |
| `eat` | 받아먹기(소품 소멸) | 누구나 | `prop` |
| `pet` | 쓰다듬기 | 손 | `target`, `duration` |
| `hug` | 안아주기 | 손 | `target`, `duration` |
| `push` | 밀기와 충돌 반응 | 손 | `target`, `distance` |
| `drop` | 떨어뜨리기(튕김·구름) | 누구나 | `prop` |
| `throw` | 던지기(튕김·구름) | 손 | `prop`, `to`, `time` |
| `chase` | 쫓아가 집기·물기 | 누구나 | `prop` |
| `rejoice` | 기뻐하기 | 누구나 | `duration` |
| `expression` / `action` | 표정·카탈로그 동작 | 누구나 | `name` / `action` |
| `wait` | 기다리기 | 누구나 | `duration` |

"가져오기"는 `chase` → `give` 조합입니다. 영상별 전용 동작 코드는 없습니다.

### 배경 상태와 가구 (`"world"` 를 적은 계획에서만)

계획에 `"world": {}` 가 있으면 새 화면(그림자·주변광 차폐·심도)과 가구 충돌을 씁니다. 없으면 예전과 한 프레임도 다르지 않습니다.

```json
"world": {"time": "day|morning|sunset|night", "weather": "clear|cloudy|rain|snow|fog", "season": "spring|summer|autumn|winter",
          "lights": "auto|on|off", "sets": ["living_room"], "paint": {"#원래색": "#새색"}, "view": 0, "exposure": 1, "focus": true}
```

- `sets`: 문으로 이어지는 다른 배경. 한 장면에 함께 놓고 `enter` 로 오갑니다.
- `paint`: 배경의 색 하나만 바꿉니다(배경을 다시 만들지 않음). 소품은 `props[].paint` 에 적습니다.
- `view`: 같은 배경을 다시 쓸 때 기본 카메라 방향을 바꿉니다.

| 동사 | 내용 | 값 |
| --- | --- | --- |
| `pick` / `place` | 가구·바닥·냉장고에서 집기 / 내려놓기 | `prop` / `prop`, `on` \| `to` |
| `eat` / `drink` | 한 입씩 줄어들며 먹기 / 마시기 | `prop`, `bites`, `finish` |
| `toss` / `knock` | 던지고 받기 / 쳐서 떨어뜨리기 | `target`, `prop` / `prop` |
| `sit` / `stand` / `lie` / `lean` | 앉기 / 일어나기 / 눕기 / 기대기 | `on`, `seat` |
| `open` / `close` | 문·냉장고·뚜껑 | `prop` |
| `shove` / `pull` | 물건 밀기 / 당기기 | `prop`, `to` |
| `carry` / `setdown` | 구비 안아 들기 / 내려놓기 | `target` |
| `slip` | 밟고 미끄러져 넘어지기 | `prop`, `slow` |
| `enter` | 문으로 다른 배경에 들어가기 | `gate` |
| `state` | 오염·젖음·땀·눈물 등 11가지 값 | `set {이름: 0~1}`, `blend`, `prop` |
| `effect` | 먼지·물·연기·별·부스러기 | `kind`, `prop`, `power` |
| `slowmo` / `freeze` | 느리게 / 순간 정지 | `duration`, `rate` |

예: `scenes/world/*.plan.json`. 접촉·관통 검사: `node tools/interaction_check.mjs <장면.json>`

### 공통 규칙

- 접촉 지점은 상대 MASTER 의 형상에서 계산합니다(입·머리·몸·손). 입이 닿는 거리와 공이 멈추는 곳은 엔진으로 미리 계산합니다.
- 한 손을 뻗을 때는 상대 방향에 맞는 손을 고르고, 그 어깨 앞에 상대가 오도록 섭니다.
- 손이 모자라면 무릎을 굽히고 허리를 숙입니다(숙임 한도 있음).
- 마주 볼 때 구비는 몸을 카메라 쪽으로 조금 틉니다.
- 길에 다른 캐릭터나 바닥 소품이 있으면 한 번 꺾어 돌아갑니다.
- 물리: 중력 9.81, 반발, 구름 마찰, 배경의 벽. 난수가 없어 같은 입력은 같은 결과입니다.

## 검증 오류

실패하면 장면을 만들지 않고 `{code, path, message, fix}` 목록을 돌려줍니다.

`BAD_SCHEMA` `BAD_PARAM` `UNKNOWN_BACKGROUND` `UNKNOWN_CHARACTER` `UNKNOWN_ASSET` `UNKNOWN_ACTOR`
`UNKNOWN_VERB` `UNKNOWN_ACTION` `UNKNOWN_EXPRESSION` `DUPLICATE` `NO_HANDS` `PROP_NOT_HELD` `PROP_HELD`
`PROP_GONE` `OUT_OF_AREA` `ACTOR_BUSY` `DURATION_EXCEEDED` `UNPARSED`(기획 문장)

정적 오류는 한꺼번에, 시간표 오류는 처음 막힌 사건에서 멈춰 돌려줍니다(뒤 사건이 앞 결과에 의존).

## 한계

- 기획 문장 변환: 뉴비·구비와 정해진 물건·동작 낱말만 이해합니다. 시작 위치, 배경(집 마당), 던지는 곳은 기본값입니다.
- `world` 가 없는 장면의 길 피하기는 경유점 하나, 계획 시점의 위치만 보고 가구는 피하지 않습니다(`tools/validate2.mjs` 로 검사). `world` 장면은 가구를 돌아갑니다.
- 슬로모션이 있으면 편집기의 시각은 장면 시간, CUT 구간은 화면 시간입니다.
- 시선은 날아가는 소품을 따라가지 않고 떨어질 곳을 봅니다.
- 카메라의 가림 계산은 캐릭터·소품 상자와 배경 삼각형 표본으로 합니다. 모든 픽셀을 보지는 않습니다.
- 부피가 큰 머리카락·귀는 안거나 먹을 때 얼굴에 살짝 겹칠 수 있습니다(부드러운 부위라 막지 않음).
- 고개만 따로 돌리지 않고 몸 방향을 돌립니다. 등을 완전히 돌린 상태는 해결하지 않습니다.
- 미리보기에서 위치를 바꾸면 이동 경로·자동 카메라를 다시 계산하지 않습니다(다시 만들려면 계획을 고쳐 컴파일).

## Tracker 연결 (lib/anim3d/project.mjs)

- 에피소드 전체를 한 Scene 으로 계산하고 `scenes[]` 하나가 CUT 하나가 됩니다. 위치·방향·자세·표정·소품 소유는 CUT 사이에 이어집니다.
- `job_anim3d_check` 에 `plan` 대신 `story`(기획안 문장 또는 이야기 구조)를 주면 `plan`(저장할 연출 계획)·`report`·`summary.cuts[].issues`·`summary.bgm`·`estimate` 를 돌려줍니다. 저장·Job·AI 호출은 없습니다.
- CUT 은 그 프레임 구간만 그립니다. 바뀌지 않은 CUT 은 다시 그리지 않습니다. 두 CUT 이 카메라 샷 하나를 함께 쓰면 한쪽을 고쳐도 둘 다 바뀝니다.
- `minSeconds: { "장면 id": 초 }` 는 음성이 있는 CUT 에만 넘깁니다. 무음 콘텐츠는 계획의 시간을 그대로 씁니다.
- `three/render.mjs frames <장면> <출력 폴더> --ranges 이름:a-b,이름:c-d` 는 브라우저를 한 번만 띄워 구간별 MP4 를 만듭니다.
