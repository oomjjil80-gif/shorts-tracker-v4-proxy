// App/release constants Single Source of Truth.
//
// ── 사용자에게 보이는 버전(표시용) ──
// 버전 관리 기준 — Major: 대규모 구조 개편 · Minor: 기능 추가 및 개선 · Patch: 오류 수정.
// 홈·설정·문서 제목·릴리스 기록은 모두 아래 값에서 만든다(화면에 버전 문자열을 따로 적지 않는다).
export const APP_VERSION_MAJOR = 7, APP_VERSION_MINOR = 0, APP_VERSION_PATCH = 0;
export const APP_VERSION = APP_VERSION_PATCH ? `${APP_VERSION_MAJOR}.${APP_VERSION_MINOR}.${APP_VERSION_PATCH}` : `${APP_VERSION_MAJOR}.${APP_VERSION_MINOR}`;
export const APP_EDITION = "Automation Edition";
export const APP_RELEASE_DATE = "2026.11.28";
export const APP_VERSION_LABEL = `V${APP_VERSION} ${APP_EDITION}`;
// 릴리스 기록(최신순). 새 릴리스는 맨 위에 추가한다.
export const RELEASE_HISTORY = Object.freeze([
  Object.freeze({ version: "7.0", edition: "Automation Edition", date: "2026.11.28", note: "표시 버전을 V7.0 Automation Edition으로 통일(기능·데이터·저장 구조 변경 없음)" }),
  Object.freeze({ version: "6.0", edition: "", date: "", note: "이전 표시 버전(V6.0 Alpha 5)" }),
]);

// ── 내부 버전(표시용 버전과 별개 — 표시 버전을 올려도 바꾸지 않는다) ──
// 저장소·백업·제작 계약의 호환성 기준이다. 저장 구조가 실제로 바뀔 때만, 마이그레이션과 함께 올린다.
export const DB_VERSION_DISPLAY = 2;
export const PRODUCTION_SCHEMA_VERSION = "2.1";

// Alpha 39 — 2026-09-15 SIMPLE PRODUCTION RESET.
// New production defaults to GPT MASTER storyboard + manual Gemini image handoff +
// CapCut narration + Tracker assembly. Legacy episodes remain readable through the old path.
// Alpha 70 — SOURCE-FIRST 원본 분석 결과 붙여넣기. 서버 ffmpeg frame extraction으로 분석한
// trim/beat 결과를 ep.sourceFirstPlan에 반영하는 공용(비-하드코딩) import 기능.
export const RELEASE_CHANNEL = "alpha";
export const RC_ITERATION = 5;
export const RELEASE_LABEL = RELEASE_CHANNEL === "stable" ? "Stable" : RELEASE_CHANNEL === "alpha" ? `Alpha ${RC_ITERATION}` : RELEASE_CHANNEL === "beta" ? `Beta ${RC_ITERATION}` : RELEASE_CHANNEL === "rc" ? `Release Candidate (RC ${RC_ITERATION})` : RELEASE_CHANNEL;

export const BACKUP_FORMAT_VERSION_LIGHT = "1.1";
export const BACKUP_FORMAT_VERSION_FULL = "1.0";
export const APP_DISPLAY_NAME = "Content Production Tracker";
