# 3D 제작 Railway 시험 절차 (사용자 승인 뒤 1회)

운영 서비스·운영 저장소·운영 데이터베이스를 건드리지 않고 `NOOB Saves GUBBY` 20초를 실제 서버에서 한 번 렌더한다.
**비용 상한 $0.10.** 시험 환경을 켜 둔 시간까지 합쳐 넘을 것 같으면 렌더하지 않고 멈춘다.

## 1. 저장소
비공개 R2 에 **시험 전용 버킷**을 새로 만든다(예: `tracker-anim3d-test`, 공개 접근 끔). 운영 버킷은 쓰지 않는다.
열쇠(API 토큰)는 그 버킷 하나에만 읽기·쓰기를 준다. 자산은 약 336MB, CUT·최종 영상까지 0.5GB 안쪽이다.

    ANIM3D_TEST_UPLOAD=yes R2_…  tsx tools/anim3d-assets.ts poc/anim-engine/assets test-1.8.0-rc2 --upload

끊기면 같은 명령을 다시 실행한다. 이미 올라간 파일은 보내지 않는다. `test-` 로 시작하는 묶음은 운영(`ANIM3D_MODE=on`)에서 쓸 수 없다.

## 2. 환경 만들기
Railway 프로젝트 → 환경 메뉴 → **New Environment → Empty Environment** → 이름 `anim3d-test`.
운영 환경을 복제(Duplicate)하면 유료 AI 키, 운영 저장소 열쇠, 운영 Worker 의 시작 작업까지 복사되므로 쓰지 않는다.

| 서비스 | 만드는 법 | 시작 명령 |
|---|---|---|
| Postgres | Database → PostgreSQL | – |
| tracker-api | GitHub `shorts-tracker-v4-proxy`, 브랜치 `claude/tender-feynman-nxnom7`, 공개 주소 생성 | `npm run db:migrate && npm run api:railway` |
| anim3d-worker | 같은 저장소·브랜치, 공개 주소 없음 | `npm run worker` |
| shorts-production-tracker-web | GitHub `shorts-production-tracker-web`, 같은 브랜치, 공개 주소 생성 | (정적 사이트, 자동) |

API·Worker 공통 변수:

| 이름 | 값 |
|---|---|
| `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` |
| `R2_ENDPOINT` `R2_BUCKET` `R2_ACCESS_KEY_ID` `R2_SECRET_ACCESS_KEY` | 시험 버킷 |
| `ANIM3D_MODE` | `test` (환경 이름이 `production` 이면 켜지지 않는다) |
| `ANIM3D_ASSETS_PACK` | `test-1.8.0-rc2` |
| `RAILPACK_DEPLOY_APT_PACKAGES` | `... libnss3 libnspr4 libexpat1 mesa-vulkan-drivers` (맨 앞 `...` 필수: 빼면 Node 가 시작하지 못한다. Chromium 이 실제로 부르는 라이브러리 + 소프트웨어 GPU) |
| `TRENDING_COLLECT` | `off` |

API 만: `ANIM3D_WORKSPACES`(4번에서 넣는다), `TRACKER_WEB_ORIGIN`(시험 화면 주소).
Worker 만: `ANIM3D_WORKER=on`, `ANIM3D_RENDER_WORKERS=1`, `WORKER_RUN_STARTUP_OPERATIONS=off`.
**`OPENAI_API_KEY` 등 유료 키는 넣지 않는다.** 없으면 유료 호출이 일어날 수 없다.

## 3. 휴대폰 주소
`https://<시험 화면 주소>/latest.html?anim3d=1&testApi=https://<시험 API 주소>`

시험 서버 주소는 `shorts-production-tracker-web-….up.railway.app` 같은 시험 배포에서만 바꿀 수 있고, 운영 화면은 항상 운영 서버를 쓴다.
시험 화면은 주소가 달라 운영 화면의 프로젝트·연결 키와 섞이지 않는다.

## 4. 작업공간 허용
처음 열면 "이 작업공간은 3D 제작이 허용되지 않았습니다. 작업공간 코드: …" 가 나온다. 그 16자를 API 의 `ANIM3D_WORKSPACES` 에 넣는다.
목록이 비어 있으면 인터넷에 열린 시험 서버는 아무도 3D 를 쓰지 못한다.

## 5. 렌더 1회와 측정
기획안 입력 → 3D 연출 → 미리보기 → 승인 → `발행용 1080p` 렌더. **렌더 시작 전에** 화면의 예상 비용과 환경을 켠 시간을 확인한다.

- 시간·CPU·최대 메모리: 화면의 `실제:` 줄(Worker 가 프로세스에서 잰 값).
- 실제 사용량: Railway → Usage 에서 `anim3d-test` 의 메모리·CPU·전송. 화면의 금액은 공개 단가로 계산한 값이고 청구액이 아니다.
- 저장·접근 점검(읽기 전용): `ANIM3D_ASSETS_PACK=test-1.8.0-rc2 tsx tools/anim3d-r2-check.ts <시험 API 주소> <연결 키 파일>`
- 새 기기 복원: 다른 브라우저(또는 시크릿 창)에서 같은 주소를 열고 연결 키를 넣어 프로젝트를 불러온다.

## 6. 예상 비용
| 항목 | 계산 | 금액 |
|---|---|---|
| 렌더 1회 | 1080p 600프레임, CPU 약 3,300초 + 메모리 약 2GB × 17분 | $0.03~0.05 |
| 네 서비스 대기 | 메모리 합계 약 0.5GB | 시간당 약 $0.01 |
| 전송 | 영상 저장·내려받기 약 0.1~0.2GB | 약 $0.01 |
| R2 | 0.5GB, 무료 한도(10GB) 안이면 | $0 |

환경을 **3시간 안에** 끄면 합계 약 $0.07~0.09. 켜 둔 채 잊으면 한 달 약 $6 이므로 시험 뒤 바로 지운다.

## 7. 끝내기
1. 결과 MP4 와 측정값을 받은 뒤 Railway 환경 `anim3d-test` 를 삭제한다(그 안의 네 서비스와 시험 DB 만 사라진다).
2. 시험 버킷은 결과 확인 전까지 두고, 토큰은 폐기한다. 운영 환경과 운영 버킷에는 바뀐 것이 없다.

## 멈추는 조건
빌드 실패가 두 번 이어질 때, 환경을 켠 지 3시간이 지났을 때, 예상 합계가 $0.10 을 넘을 때, 유료 서비스·요금제 변경을 요구할 때.
