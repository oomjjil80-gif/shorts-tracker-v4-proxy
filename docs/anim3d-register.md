# 캐릭터·세계관 등록

새 캐릭터와 세계관은 **자료만 등록**한다. 엔진 소스는 고치지 않는다. 결과는 비공개 자산 폴더(`ANIM3D_ASSETS_DIR`)에만 쓰이고, 이미 있는 버전은 덮어쓰지 않는다.

```
characters/<key>/<버전>/character.json · master.glb     캐릭터 MASTER
universes/<id>/<버전>.json · universes/index.json        세계관 MASTER 와 지금 쓰는 버전
```

기존 9종(GlobloAni)은 그대로 `masters-<버전>/` 에 있고, 같은 모양의 등록 내용으로 볼 수 있다: `node tools/anim3d-character.mjs sheet noob`.
세계관을 적지 않은 이야기·계획·저장 프로젝트는 언제나 GlobloAni 이며 결과가 달라지지 않는다.

## 1. 캐릭터 등록

준비물: 3D 모델 1개(GLB. 텍스처는 안에 들었거나 GLB 옆 폴더의 PNG)와 신청서(JSON) 1개.

```
node tools/anim3d-character.mjs inspect <원본.glb> [--body human|quad|robot] [--map '{…}']   # 먼저 보기: 메시·떨어진 덩어리와 자리
node tools/anim3d-character.mjs add <신청서.json> [--motions used|all|none] [--jobs 3]
```

```jsonc
{
  "key": "robo", "id": "BOX-CHAR-ROBO", "name": "로보", "version": "1.0.0", "source": "robo.glb",
  "words": ["로보"],                                  // 이야기 글에서 부르는 이름
  "rig":  { "body": "human", "height": 1.4 },         // human 이족 · quad 사족 · robot 기계형, 키(m)
  "face": { "eyes": "^Eye", "mouth": "^Mouth" },      // 눈·입 메시 이름(정규식). brows·teeth·tongue·tears 는 있으면
  "persona": { "like": "son", "traits": ["호기심"] }  // 성격. like 는 기존 캐릭터를 바탕으로 쓸 때
}
```

| 항목 | 뜻 | 없으면 |
|---|---|---|
| `rig.map` | `{"body": "Hips", …}` 관절 이름을 직접 잇기(`null` 이면 쓰지 않음) | 이름으로 자동(Mixamo·VRM·Rigify·Blender, 또는 모양이 달린 부품) |
| `rig.front` · `rig.armAngle` | 원본이 보는 방향(도) · 선 자세의 팔 각도 | 다리 위치로 자동 · 9도 |
| `rig.at` | `{"head": [0, 0.5, -0.15]}` 관절 자리를 직접(원본 좌표, 앞이 +Z). 통짜 모델의 목·몸 중심에 쓴다 | 원본의 노드 자리 |
| `rig.wear` | `{"hat": "Hat"}`(메시 이름) · `{"ears": {"joint": "head", "above": 0.66}}`(등록 뒤 높이 m 보다 위). 화면에는 보이고 몸이 닿는 자리로는 세지 않는다. 넓은 모자·망토·솟은 귀가 안기·쓰다듬기·건네기를 막을 때 쓴다 | 모두 몸으로 센다 |
| `rig.limits` | `{"head": [[-25,25],[-70,70],[-15,15]]}` 관절 회전 범위(도) | 엔진 기본 범위 |
| `face.pick` | `{"eyes": [[x,y,z], …], "brows": […], "mouth": […]}` 얼굴이 몸과 한 메시일 때 그 자리에 가장 가까운 덩어리를 떼어 쓴다(`inspect` 가 자리를 알려 준다) | 메시 이름(`face.eyes` …) |
| `face.draw.mouth` | `{"at": [x,y], "w", "h", "curve", "color"}` 입이 없는 모델에 입을 그린다 | 그리지 않는다 |
| `face.forms` · `face.still` | 표정별 눈·입 값 덮어쓰기 · 얼굴 고정 | 원본의 표정을 쓰고, 없는 것은 눈·입 모양에서 14가지를 만든다 |
| `materials` · `finish` · `finishes` | 색·재질 덮어쓰기 · 부위별 마감 | 원본 재질 |
| `hide` | 싣지 않을 메시(정규식) | 모두 싣는다 |
| `motion.avoid` | `["m_fall_face"]` 이 캐릭터에 어울리지 않는 동작. 자동 연출이 고르지 않는다 | 등급만 따른다 |
| `motion.substitute` · `motion.verbs` | 동작·행동의 대신할 것 | 아래 대체 표 |
| `persona.idle` · `body` · `faces` · `response` | 가만히 있을 때의 버릇·몸짓·표정·반응 | 몸 종류의 기본값 |

등록할 때 자동으로 하는 일: 단위·키·바닥 맞춤, 방향 맞춤, T·A 자세를 팔 내린 자세로, 없는 허리·팔꿈치·무릎 관절 만들기, 손·귀·꼬리가 없으면 보이지 않는 관절로 채우기, 접지·충돌·손 접촉 자리 재기, 자동 연출이 고를 수 있는 모션 캡처 동작을 이 캐릭터의 비율로 돌려 등급(PASS·WARNING·FAIL) 매기기. FAIL 동작은 자동 연출이 고르지 않는다. 사족에서 몸과 머리가 한 덩어리면 앞쪽을 머리, 뒤쪽을 몸으로 부드럽게 나눈다.

꼭 있어야 하는 관절: 이족·기계형은 `body` `head` `hip_L/R` `foot_L/R`, 사족은 `body` `head` 와 네 다리. 못 찾으면 원본의 이름 목록과 함께 멈춘다. Draco·meshopt 로 압축한 GLB 는 풀어서 넣는다.

## 2. 하지 못하는 동작

몸에 없는 부위를 쓰는 동작은 할 수 있는 가장 가까운 것으로 바꾸고, 결과의 `swapped` 에 남긴다. 기존 캐릭터의 계획은 바꾸지 않는다.

| 몸 | 예 |
|---|---|
| 손이 없는 두 발 | 손 흔들기 → 끄덕이기, 안아 주기 → 다가가기, 던지기 → 떨어뜨리기. 이 캐릭터에게 건네는 물건은 발 앞에 내려놓는다 |
| 네 발 | 안아 주기·쓰다듬기 → 볼 비비기, 집기 → 쫓아가 물기, 앉아 일어나기 → 엎드렸다 일어나기. 모션 캡처(사람형) 동작은 쓰지 않는다 |

## 3. 세계관 등록

```
node tools/anim3d-character.mjs universe <세계관.json>
```

```jsonc
{
  "schema": "globloani.universe/1", "id": "boxland", "name": "상자 나라", "version": "1.0.0", "words": ["상자나라"],
  "characters": ["robo@1.0.0", "noob@1.8.0-rc2"],           // 버전까지 고정
  "bonds": { "robo": { "noob": "close" } },                 // family · close · rival · boast · prey · threat. 적지 않은 짝은 성격만 따른다
  "backgrounds": { "park": { "name": "광장" } }, "props": ["ball", "apple"],
  "vocabulary": { "props": { "ball": ["구슬"] }, "places": { "park": ["광장"] } },
  "style": { "world": { "season": "autumn" }, "finishes": {} },
  "light": { "own": { "noon": { "base": "outdoor", "sat": 0.04 } }, "map": { "outdoor": "noon" } },
  "camera": { "up": 2, "zoom": 0.98 },
  "sound": { "sfx": { "boing": "pop" }, "bgm": { "tense": "playful" } },
  "story": { "silent": true, "genre": "family", "background": "park", "instead": { "scold": "talk" } }
}
```

### 새 배경·소품을 가져오는 세계관

공통 등록부(`env/registry.json`)에 없는 배경·소품은 `own` 에 항목을 통째로 넣는다. 다른 세계관과 GlobloAni 의 목록에는 나타나지 않는다.

```jsonc
"backgrounds": { "use": { "park": { "name": "놀이터" } }, "own": { "my_place": { … entry.json … } } },
"props": { "use": ["apple"], "own": { … props.json … } }
```

`entry.json`·`props.json` 은 배치표(JSON) 하나로 만든다. 무료 에셋(GLB)을 어디에 어떤 크기·색으로 놓을지만 적으면 된다.

```
python poc/anim-engine/blender/env_place.py <자산 폴더> <원본 에셋 폴더> <배치표.json>            # 배치 → GLB, entry.json, props.json
RICH=1 python poc/anim-engine/blender/bake_light.py <자산 폴더> <…/entry.json> <임시 폴더> 1       # 간접광 굽기
python poc/anim-engine/blender/pack_light.py <임시 폴더> <…/light>
```

- 배경·소품·동작은 공통 폴더의 파일을 **가리키기만** 한다(복사하지 않는다). 적지 않은 것은 그 세계관에서 보이지 않는다.
- 적지 않은 캐릭터·소품·조명을 쓰면 오류로 멈추고, 이야기 글에서는 읽지 못한 문장으로 알려 준다.
- 기존 캐릭터를 함께 쓰려면 `characters` 에 버전과 함께 직접 적는다. 기존 MASTER 는 바뀌지 않는다.

## 4. 이야기에서 쓰기

이야기 글 첫머리에 한 줄을 적는다. 나머지는 GlobloAni 와 같다(대사·자막·더빙 없음).

```
세계관: 상자 나라
1. 로보가 뉴비에게 공을 준다.
```

연출 계획에는 `"universe": "boxland@1.0.0"` 처럼 버전까지 저장된다. 나중에 새 버전을 등록해도 저장한 계획의 결과와 캐시는 그대로다. 계획의 버전을 올리면 그 장면만 다시 그린다.

운영 묶음: `npx tsx tools/anim3d-assets.ts <자산 폴더> <묶음 이름>` 이 `characters/`·`universes/` 도 함께 싣는다.
