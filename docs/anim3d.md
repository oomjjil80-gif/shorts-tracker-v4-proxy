# 3D 애니메이션 CUT 영상 (tracker_anim3d)

기존 CUT 의 영상 소스 하나로 Three.js 렌더 결과를 넣는다. 합성·자막·발행은 기존 기능을 그대로 쓴다. **기본은 꺼짐.**

- 엔진: `lib/anim3d/` 한 곳. `poc/anim-engine/` 은 이 엔진을 이어 쓰는 개발용 명령과 기록이다.
- 계산·렌더는 별도 프로세스(`run.mjs`, `three/render.mjs`)라 API·Worker 의 메모리와 시간을 나눠 쓰지 않는다.
- 캐릭터·배경 자산은 저장소에 없다. `ANIM3D_ASSETS_DIR`(폴더) 또는 `ANIM3D_ASSETS_PACK`(비공개 R2 `anim3d/masters/<묶음>/`)에서 읽는다.

## API (`POST /api/story`, X-Sync-Key)
| taskType | 하는 일 |
|---|---|
| `job_anim3d_check` | `probe` 켜짐 여부 · `guide` 사용할 수 있는 목록과 지시문 · `plan`+`ops` 검증, 승인 해시, CUT 구간, 예상 비용 · `preview` 미리보기 HTML |
| `job_anim3d` | 저장된 프로젝트의 승인을 확인하고 비용 승인 뒤 Job 생성 |
| `job_anim3d_status` | 진행 상황과 CUT 목록 |
| `job_anim3d_download` | CUT MP4 |

취소는 기존 `job_cancel`. 승인 해시 = 장면 + 자산 + 엔진 코드 + 렌더 설정. CUT 파일 이름은 그 구간 내용의 해시라 재시도·부분 수정 때 바뀐 CUT 만 그린다.

자동 카메라는 캐릭터를 안전영역(가장자리 2.5% 안쪽)에 담고, 화면에 걸쳐 잘리는 캐릭터는 함께 담거나 완전히 뺀다. 손으로 고쳐 잘리는 CUT 은 `summary.cuts[].warn` 으로 알린다(막지 않음).
효과음은 CUT 적용 때 기존 `audioEvents` 의 빈 SFX 칸(이름·시각)이 된다. 음원 첨부와 합성은 기존 기능이 한다.

## 환경 변수
| 이름 | 기본 | 뜻 |
|---|---|---|
| `ANIM3D_MODE` | off | `test` 는 운영 배포에서 켜지지 않는다. `on` 은 `ANIM3D_RIGHTS_CONFIRMED=yes` 가 함께 있어야 한다 |
| `ANIM3D_WORKER` | (꺼짐) | `on` 인 Worker 만 3D Job 을 맡는다. 다른 Job 이 항상 먼저다 |
| `ANIM3D_RENDER_WORKERS` | 1 | CPU·메모리가 허용하는 범위에서만 늘어난다 |
| `ANIM3D_TIMEOUT_MS`, `ANIM3D_MAX_MB` | 20분, 작업자 수에 비례 | 넘으면 중단(`world` 장면은 예상 시간의 1.5배까지). 끝난 CUT 은 보존 |
| `ANIM3D_GL` | 자동 | `mesa-vulkan-drivers` 가 있으면 lavapipe, 없으면 SwiftShader(약 4배 느림) |

렌더 중에는 그 Worker 가 다른 Job 을 처리하지 못한다. Worker 가 하나뿐이면 켜기 전에 이 점을 정해야 한다.
Railway(Railpack)에서 lavapipe 를 쓰려면 `RAILPACK_DEPLOY_APT_PACKAGES="... mesa-vulkan-drivers"` 가 필요하다(운영에서 확인 전).

## 켜는 순서
1. 권리 확인 → `ANIM3D_RIGHTS_CONFIRMED=yes` 로 `tools/anim3d-assets.ts` 업로드(기본은 목록만 확인).
2. API 와 Worker 에 `ANIM3D_MODE=on`, `ANIM3D_ASSETS_PACK`, 맡길 Worker 에만 `ANIM3D_WORKER=on`.
3. 화면은 기기마다 `?anim3d=1` 로 켠다(`?anim3d=0` 으로 끈다). 끄려면 `ANIM3D_MODE` 만 지우면 되고 이미 적용한 CUT 영상은 그대로다.
