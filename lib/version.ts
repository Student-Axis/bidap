export const APP_VERSION = "0.0.1";
export const APP_VERSION_LABEL = `v${APP_VERSION}`;
export const APP_RELEASE_DATE = "2026-06-13";
export const APP_RELEASE_CHANNEL = "alpha";

export const APP_VERSION_HISTORY = [
  {
    version: APP_VERSION_LABEL,
    date: APP_RELEASE_DATE,
    channel: APP_RELEASE_CHANNEL,
    title: "BIDAP 첫 추적 버전",
    changes: [
      "AI/OCR 정답 추출과 수동 OMR 정답지 생성",
      "문제집, 모의고사, 시험지 모드",
      "정답지 공유, QR 공유, 그룹 공유",
      "방, 같이 시험보기, 공동 문제 관리",
      "문제집 오답 기록, 오답만 풀기 정답지 자동 생성",
      "문제집별 현황, 익명 로그인, PWA 설치 지원",
      "관리자 신고 검토와 학습 통계",
    ],
  },
];
