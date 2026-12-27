# 3D 애니메이션 CUT 영상 (tracker_anim3d)

기존 CUT 의 영상 소스 하나로 Three.js 렌더 결과를 넣는다. 합성·자막·발행은 기존 기능을 그대로 쓴다. **기본은 꺼짐.**

- 엔진: `lib/anim3d/` 한 곳. `poc/anim-engine/` 은 이 엔진을 이어 쓰는 개발용 명령과 기록이다.
- 계산·렌더는 별도 프로세스(`run.mjs`, `three/render.mjs`)라 API·Worker 의 메모리와 시간을 나눠 쓰지 않는다.
- 새 캐릭터·세계관은 엔진을 고치지 않고 자료로 등록한다: [anim3d-register.md](anim3d-register.md). `job_anim3d_check` 의 이야기 글에 `세계관: 이름` 한 줄이면 된다.
- 캐릭터·배경 자산은 저장소에 없다. `ANIM3D_ASSETS_DIR`(폴더) 또는 `ANIM3D_ASSETS_PACK`(비공개 R2 `anim3d/masters/<묶음>/`)에서 읽는다.

## API (`POST /api/story`, X-Sync-Key)
| taskType | 하는 일 |
|---|---|
| `job_anim3d_check` | `probe` 켜짐 여부 · `guide` 사용할 수 있는 목록과 지시문 · `plan`(또는 이야기)+`ops` 검증, 승인 해시, CUT 구간, 품질별 견적 `estimates`, 월 추정 `monthly` · `preview` 미리보기 HTML |
| `job_anim3d` | 저장된 프로젝트의 승인을 확인하고 비용 승인 뒤 Job 생성 |
| `job_anim3d_status` | 진행 상황과 CUT 목록 |
| `job_anim3d_download` | CUT MP4 |

취소는 기존 `job_cancel`. 승인 해시 = 장면 + 자산 + 엔진 코드 + 렌더 설정. CUT 파일 이름은 그 구간 내용의 해시라 재시도·부분 수정 때 바뀐 CUT 만 그린다.

자동 카메라는 캐릭터를 안전영역(가장자리 2.5% 안쪽)에 담고, 화면에 걸쳐 잘리는 캐릭터는 함께 담거나 완전히 뺀다. 손으로 고쳐 잘리는 CUT 은 `summary.cuts[].warn` 으로 알린다(막지 않음). 직접 고른 구도에서 배경 건물이나 놓인 물건이 화면을 막으면 그 시간도 `수정 필요` 로 알린다.
미리보기는 구운 빛을 싣지 않는다(배경마다 10MB 이상). 동작·구도·표정은 완성본과 같고 빛과 재질만 단순하다.
효과음은 CUT 적용 때 기존 `audioEvents` 의 빈 SFX 칸(이름·시각)이 된다. ⑤ 오디오의 '기본 효과음·배경음 넣기'가 화면에서 계산한 소리(`anim3dSound.js`, 음원 파일 없음)로 채우고, 사용자가 넣은 파일은 바꾸지 않는다. 합성은 기존 MP4 만들기가 한다.

## 품질과 견적
`quality`: `preview` 360p(움직임 확인, CUT 에 적용하지 않음) · `standard` 720p · `final` 1080×1920(기본). 품질마다 CUT 파일이 따로다.
- `estimates[품질]` 은 **아직 만들지 않은 CUT 만** 센다(시간·코어·메모리·서버·저장·전송 비용, AI 비용은 항상 0). 추정 상수는 `lib/jobs/anim3d.ts` 의 `FINAL`·`QUALITY` 이고 실측값이다.
- 실제 사용량은 결과의 `render`(초, CPU 초, 최대 메모리, 계산한 금액)에 남는다. 금액은 Railway 공개 단가(RAM $10/GB·월, CPU $20/vCPU·월, 전송 $0.05/GB)로 계산한 값이며 청구서가 아니다.
- 진행률은 그린 프레임 기준(`progress.frames/totalFrames`).

## 저장 (비공개 R2)
| 위치 | 내용 |
|---|---|
| `anim3d/masters/files/<sha256>.*` | 캐릭터·배경·소품·동작·구운 빛·질감. 내용이 같으면 한 번만 저장 |
| `anim3d/masters/<묶음>/manifest.json` | 버전 묶음의 파일 목록. 프로젝트는 묶음 이름과 MASTER 버전만 참조한다 |
| `anim3d/<작업공간>/plans`, `scenes` | 승인한 연출과 컴파일한 장면 |
| `anim3d/<작업공간>/cuts/<구간 해시>[-품질].mp4` + `.json` | CUT 영상과 크기·해시. 같은 구간은 다시 만들지도 저장하지도 않는다 |

효과음·배경음·최종 MP4·발행 정보는 기존 에피소드 저장(클라우드 동기화)에 들어간다. 저장은 세 번까지 다시 시도하고, 실패하면 `ANIM3D_STORAGE` 로 끝난 CUT 을 남긴 채 멈춘다.

## 환경 변수
| 이름 | 기본 | 뜻 |
|---|---|---|
| `ANIM3D_MODE` | off | `test` 는 운영 배포에서 켜지지 않는다. `on` 은 `ANIM3D_UNIVERSES`(권리를 확인한 세계관) 또는 `ANIM3D_RIGHTS_CONFIRMED=yes` 가 있어야 한다 |
| `ANIM3D_UNIVERSES` | (없음) | `on` 일 때 제작을 허용할 세계관(예: `starwood`, 쉼표 구분). 이용 권리를 확인한 세계관만 적는다. `globloani` 와 그 캐릭터를 빌려 쓰는 세계관은 `ANIM3D_RIGHTS_CONFIRMED=yes` 가 있어야 열린다 |
| `ANIM3D_WORKSPACES` | (없음) | `on` 일 때 3D 를 쓸 작업공간 코드(16자 이상, 쉼표 구분). 비어 있으면 아무도 쓰지 못한다. 허용되지 않은 기기의 화면에 그 기기의 코드가 나온다. 캐릭터 원본과 서버 비용을 지키는 장치다 |
| `ANIM3D_WORKER` | (꺼짐) | `on` 인 Worker 만 3D Job 을 맡는다. 다른 Job 이 항상 먼저다 |
| `ANIM3D_RENDER_WORKERS` | 1 | CPU·메모리가 허용하는 범위에서만 늘어난다. 구운 조명 장면은 작업자마다 3코어·3.4GB 가 있어야 늘린다(4코어에서는 2개로 해도 빨라지지 않는다) |
| `ANIM3D_TIMEOUT_MS`, `ANIM3D_MAX_MB` | 20분, 4,300MB(남은 메모리 안에서) | 실측 최대: GlobloAni 공원 2.3GB, 별빛 숲 3.6GB. 넘으면 중단(`world` 장면은 예상 시간의 1.5배까지). 끝난 CUT 은 보존 |
| `ANIM3D_ACTING` | full | `basic` 이면 새 자동 연출을 연기 보정 없이 만든다. 저장한 연출은 바뀌지 않는다(`docs/anim3d-acting.md`) |
| `ANIM3D_LOOK` | cinema | `studio` 면 새 자동 연출을 이전 화면으로 만든다. 저장한 연출은 바뀌지 않는다(`docs/anim3d-cinema.md`) |
| `ANIM3D_GL` | 자동 | `mesa-vulkan-drivers` 가 있으면 lavapipe, 없으면 SwiftShader(구운 조명 장면 실측 2.4배 느림) |

렌더 중에는 그 Worker 가 다른 Job 을 처리하지 못한다. Worker 가 하나뿐이면 켜기 전에 이 점을 정해야 한다.
Railway(Railpack)에서 lavapipe 를 쓰려면 `RAILPACK_DEPLOY_APT_PACKAGES="... libnss3 libnspr4 libexpat1 mesa-vulkan-drivers"` 가 필요하다(맨 앞 `...` 필수).
실제 서버 시험 절차와 비용 상한은 `docs/anim3d-railway-test.md`.

## 켜는 순서
병합·배포만으로는 아무것도 켜지지 않는다(`ANIM3D_MODE` 가 없으면 꺼짐). 켤 때는 아래 순서로 한다.
1. 권리를 확인한 세계관의 자산 묶음을 올린다(기본은 목록만 확인). 이미 있는 묶음은 덮어쓰지 않는다.
   별빛 숲만: `ANIM3D_UNIVERSES=starwood tsx tools/anim3d-assets.ts <자산 폴더> <묶음 이름> --upload` · 전체: `ANIM3D_RIGHTS_CONFIRMED=yes …`
   R2 열쇠가 없는 곳에서는 `--manifest <파일>` 로 목록을 만들고, 나온 `ANIM3D_ASSETS_SHA256` 을 API 변수에 넣은 뒤 `job_anim3d_asset` 으로 올린다. 서버는 그 목록에 있는 파일만 받고, 다 올린 뒤 변수를 지우면 닫힌다.
2. Railway 환경 변수(두 서비스는 이미 있는 것을 쓴다. 새 서비스를 만들지 않는다)

   | 서비스 | 변수 |
   |---|---|
   | API `tracker-api-continuity` | `ANIM3D_MODE=on` · `ANIM3D_ASSETS_PACK=<묶음 이름>` · `ANIM3D_UNIVERSES=<세계관>` · `ANIM3D_WORKSPACES=<작업공간 코드>` |
   | Worker `shorts-tracker-v4-proxy` | 위 네 개에서 `ANIM3D_WORKSPACES` 만 빼고 같음 + `ANIM3D_WORKER=on` · `ANIM3D_RENDER_WORKERS=1` · `RAILPACK_DEPLOY_APT_PACKAGES=... libnss3 libnspr4 libexpat1 mesa-vulkan-drivers` |

   값 맨 앞의 `...` 를 빼면 안 된다. Railpack 은 `...` 가 없으면 기본 설치 목록을 덮어쓰고, Node 25 이상에 필요한 `libatomic1` 이 빠져 서버가 시작하자마자 종료된다(2026-12-28 운영 장애 원인). 이 변수는 렌더하는 Worker 에만 넣는다.

   GlobloAni 를 켤 때만 두 서비스에 `ANIM3D_RIGHTS_CONFIRMED=yes` 를 더한다.
3. 화면은 기기마다 주소 뒤에 `?anim3d=1` 로 켠다(`?anim3d=0` 으로 끈다). 작업공간이 허용되지 않았다는 안내가 나오면 거기 적힌 코드를 `ANIM3D_WORKSPACES` 에 넣는다.
4. `확인용 360p` 로 한 번 렌더해 시간·메모리·금액을 본 뒤 1080p 를 쓴다.
5. 되돌리기: `ANIM3D_MODE` 를 지운다. 저장한 프로젝트와 이미 적용한 CUT 영상은 그대로다.
