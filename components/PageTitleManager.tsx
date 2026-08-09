"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

const APP_TITLE = "비답";

function getRouteTitle(pathname: string) {
  if (pathname === "/privacy") return "개인정보처리방침";
  if (pathname === "/") return "대시보드";
  if (pathname === "/menu") return "메뉴";
  if (pathname === "/login") return "로그인";
  if (pathname === "/mypage") return "내 정보";
  if (pathname === "/create-ocr") return "AI 빠답 스캔";
  if (pathname === "/create-manual") return "정답지 직접 만들기";
  if (pathname === "/shared") return "공유 답지 찾기";
  if (pathname === "/rooms") return "스터디 방";
  if (pathname === "/progress") return "학습 진행";
  if (pathname === "/insights") return "학습 인사이트";
  if (pathname === "/admin") return "관리자";
  if (pathname === "/admin/analytics") return "관리 분석";
  if (pathname === "/admin/reports") return "공유 신고 검토";

  if (pathname.startsWith("/edit/")) return "정답지 수정";
  if (pathname.startsWith("/grading/")) return "답안 채점";
  if (pathname.startsWith("/shared/group/")) return "공유 그룹";
  if (pathname.startsWith("/shared/")) return "공유 답지";
  if (pathname.includes("/exam/")) return "같이 시험보기";
  if (pathname.endsWith("/add-sheet")) return "공통 문제 추가";
  if (pathname.endsWith("/manage")) return "방 관리";
  if (pathname.startsWith("/rooms/")) return "방 상세";

  return "답을 잠그고 재도전";
}

export default function PageTitleManager() {
  const pathname = usePathname();

  useEffect(() => {
    const pageTitle = getRouteTitle(pathname);
    document.title = `${pageTitle} - ${APP_TITLE}`;
  }, [pathname]);

  return null;
}
