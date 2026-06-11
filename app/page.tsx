"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { auth, signOut } from "@/lib/firebase";
import { onAuthStateChanged, User } from "firebase/auth";
import { getUserSheets, deleteAnswerSheet, shareAnswerSheet, unshareAnswerSheet, getAdminStatus, getUserProfile } from "@/app/actions";

const SHEET_CACHE_PREFIX = "bidap:sheets:";

type ExtractedAnswer = {
  number: number;
  answer: string;
  kind: "choice" | "short";
  confidence: number;
  column: number;
};

type SheetPurpose = "workbook" | "mock" | "exam";
type SheetBucket = "active" | "wrong" | "new" | "done";
type ShareBucket = "sharedMine" | "sharedReceived";
type StatusFilter = "all" | SheetBucket | ShareBucket;
type PurposeFilter = "all" | SheetPurpose;

type UserProfile = {
  nickname?: string | null;
  email?: string | null;
};

type ScanResult = {
  id?: number;
  title: string;
  pageLabel: string;
  answers: ExtractedAnswer[];
  userAnswers?: Record<string | number, string> | null;
  isGraded?: boolean;
  progressUpdatedAt?: string | null;
  purpose?: SheetPurpose;
  mockSubject?: string | null;
  warnings?: string[];
  isShared?: boolean;
  shareToken?: string | null;
  shareBlocked?: boolean;
  importedFromShare?: boolean;
};

function getAnsweredCount(sheet: ScanResult) {
  const answers = sheet.userAnswers ?? {};
  return Object.values(answers).filter((value) => String(value ?? "").trim() !== "").length;
}

function getCorrectCount(sheet: ScanResult) {
  const answers = sheet.userAnswers ?? {};
  return sheet.answers.filter((item) => {
    const userAnswer = String(answers[item.number] ?? "").trim();
    return userAnswer !== "" && userAnswer === item.answer.trim();
  }).length;
}

function getBucket(sheet: ScanResult): SheetBucket {
  const answeredCount = getAnsweredCount(sheet);
  const correctCount = getCorrectCount(sheet);
  const totalCount = sheet.answers.length;

  if (totalCount > 0 && answeredCount >= totalCount && correctCount < totalCount) {
    return "wrong";
  }
  if (sheet.isGraded || (totalCount > 0 && correctCount === totalCount)) {
    return "done";
  }
  if (answeredCount > 0) {
    return "active";
  }
  return "new";
}

function getPurposeLabel(purpose?: SheetPurpose) {
  if (purpose === "mock") return "모의고사";
  if (purpose === "exam") return "시험지";
  return "문제집";
}

function getRouteMode(purpose?: SheetPurpose) {
  return purpose ?? "workbook";
}

function getSheetCacheKey(userId: string) {
  return `${SHEET_CACHE_PREFIX}${userId}`;
}

function persistSheetCache(userId: string | undefined, sheets: ScanResult[]) {
  if (!userId || typeof window === "undefined") return;
  window.localStorage.setItem(getSheetCacheKey(userId), JSON.stringify(sheets));
}

export default function DashboardPage() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [mySheets, setMySheets] = useState<ScanResult[]>([]);
  const [isAdmin, setIsAdmin] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loadingSheets, setLoadingSheets] = useState(false);
  const [deletingSheetId, setDeletingSheetId] = useState<number | null>(null);
  const [sharingSheetId, setSharingSheetId] = useState<number | null>(null);
  const [shareDialog, setShareDialog] = useState<{ sheetId: number; title: string; url: string } | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [purposeFilter, setPurposeFilter] = useState<PurposeFilter>("all");

  const dashboardCounts = useMemo(() => {
    const ownSheets = mySheets.filter((sheet) => !sheet.importedFromShare);

    return {
      all: mySheets.length,
      active: ownSheets.filter((sheet) => getBucket(sheet) === "active").length,
      wrong: ownSheets.filter((sheet) => getBucket(sheet) === "wrong").length,
      new: ownSheets.filter((sheet) => getBucket(sheet) === "new").length,
      done: ownSheets.filter((sheet) => getBucket(sheet) === "done").length,
      sharedMine: mySheets.filter((sheet) => sheet.isShared && !sheet.importedFromShare).length,
      sharedReceived: mySheets.filter((sheet) => sheet.importedFromShare).length,
    };
  }, [mySheets]);

  const filteredSheets = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();

    return mySheets.filter((sheet) => {
      const bucket = getBucket(sheet);
      const purpose = sheet.purpose ?? "workbook";
      const bucketLabel =
        bucket === "active"
          ? "풀고있는 문제 진행중"
          : bucket === "wrong"
            ? "오답 남은 문제 다시풀기"
            : bucket === "done"
              ? "푼 문제 완료"
              : "아직 안푼 문제 대기";
      const searchableText = [
        sheet.title,
        sheet.pageLabel,
        getPurposeLabel(purpose),
        purpose,
        bucketLabel,
        sheet.isShared ? "내가 공유한 정답지 공유중 QR 링크" : "",
        sheet.importedFromShare ? "공유 받은 정답지 가져온 답지 공유불가" : "",
        `${sheet.answers.length}문항`,
        ...(sheet.warnings ?? []),
      ]
        .join(" ")
        .toLowerCase();

      const matchesSearch = query === "" || searchableText.includes(query);
      const matchesStatus =
        statusFilter === "all" ||
        (statusFilter === "sharedMine" && Boolean(sheet.isShared && !sheet.importedFromShare)) ||
        (statusFilter === "sharedReceived" && Boolean(sheet.importedFromShare)) ||
        (statusFilter !== "sharedMine" &&
          statusFilter !== "sharedReceived" &&
          !sheet.importedFromShare &&
          bucket === statusFilter);
      const matchesPurpose = purposeFilter === "all" || purpose === purposeFilter;

      return matchesSearch && matchesStatus && matchesPurpose;
    });
  }, [mySheets, purposeFilter, searchQuery, statusFilter]);

  const groupedSheets = useMemo(() => {
    const ownSheets = filteredSheets.filter((sheet) => !sheet.importedFromShare);

    return {
      sharedMine: filteredSheets.filter((sheet) => sheet.isShared && !sheet.importedFromShare),
      sharedReceived: filteredSheets.filter((sheet) => sheet.importedFromShare),
      active: ownSheets.filter((sheet) => getBucket(sheet) === "active"),
      wrong: ownSheets.filter((sheet) => getBucket(sheet) === "wrong"),
      new: ownSheets.filter((sheet) => getBucket(sheet) === "new"),
      done: ownSheets.filter((sheet) => getBucket(sheet) === "done"),
    };
  }, [filteredSheets]);

  const loadUserSheets = useCallback(async (uid: string, useCache = true) => {
    let hydratedFromCache = false;

    if (useCache && typeof window !== "undefined") {
      try {
        const cached = window.localStorage.getItem(getSheetCacheKey(uid));
        if (cached) {
          const parsed = JSON.parse(cached) as ScanResult[];
          setMySheets(parsed);
          hydratedFromCache = true;
        }
      } catch (error) {
        console.error(error);
      }
    }

    setLoadingSheets(!hydratedFromCache);
    try {
      const data = await getUserSheets(uid);
      const sheets = data as ScanResult[];
      setMySheets(sheets);
      if (typeof window !== "undefined") {
        window.localStorage.setItem(getSheetCacheKey(uid), JSON.stringify(sheets));
      }
    } catch (e) {
      console.error(e);
    } finally {
      setLoadingSheets(false);
    }
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      if (!currentUser) {
        // 비로그인 유저는 로그인 게이트로 강제 이동시킵니다.
        setIsAdmin(false);
        setProfile(null);
        router.push("/login");
      } else {
        setUser(currentUser);
        setLoading(false);
        void Promise.all([
          loadUserSheets(currentUser.uid),
          getUserProfile(currentUser.uid, currentUser.email)
            .then((userProfile) => setProfile(userProfile as UserProfile))
            .catch((error) => {
              console.error(error);
              setProfile(null);
            }),
          getAdminStatus(currentUser.email)
            .then((status) => setIsAdmin(status.isAdmin))
            .catch((error) => {
              console.error(error);
              setIsAdmin(false);
            }),
        ]);
      }
    });
    return () => unsubscribe();
  }, [router, loadUserSheets]);

  const handleDelete = async (sheetId: number, event: React.MouseEvent) => {
    event.stopPropagation();
    if (!Number.isFinite(sheetId)) {
      alert("삭제할 정답지 ID를 확인하지 못했습니다. 화면을 새로고침한 뒤 다시 시도해 주세요.");
      return;
    }
    if (!user || !confirm("정답지를 완전히 소거하시겠습니까? 관련된 사용자의 채점 진척 정보 또한 함께 일괄 삭제됩니다.")) return;
    setDeletingSheetId(sheetId);
    try {
      await deleteAnswerSheet(sheetId, user.uid);
      setMySheets((prev) => {
        const next = prev.filter((sheet) => sheet.id !== sheetId);
        persistSheetCache(user.uid, next);
        return next;
      });
      void loadUserSheets(user.uid);
    } catch (e) {
      console.error(e);
      alert(e instanceof Error ? e.message : "삭제 과정에서 오류가 발생했습니다.");
    } finally {
      setDeletingSheetId(null);
    }
  };

  const handleShare = async (sheet: ScanResult, event: React.MouseEvent) => {
    event.stopPropagation();
    if (!user || !sheet.id || sharingSheetId) return;
    if (sheet.importedFromShare) {
      alert("공유에서 가져온 정답지는 다시 공유할 수 없습니다.");
      return;
    }

    if (sheet.isShared) {
      if (!confirm("이 정답지 공유를 해제할까요?")) return;
      setSharingSheetId(sheet.id);
      try {
        await unshareAnswerSheet(sheet.id, user.uid);
        setMySheets((prev) => {
          const next = prev.map((item) =>
            item.id === sheet.id ? { ...item, isShared: false } : item,
          );
          persistSheetCache(user.uid, next);
          return next;
        });
      } catch (error) {
        console.error(error);
        alert(error instanceof Error ? error.message : "공유 해제 중 오류가 발생했습니다.");
      } finally {
        setSharingSheetId(null);
      }
      return;
    }

    setSharingSheetId(sheet.id);
    try {
      const result = await shareAnswerSheet(sheet.id, user.uid);
      const shareToken = String(result.shareToken);
      const shareUrl = `${window.location.origin}/shared/${shareToken}`;
      setMySheets((prev) => {
        const next = prev.map((item) =>
          item.id === sheet.id ? { ...item, isShared: true, shareToken } : item,
        );
        persistSheetCache(user.uid, next);
        return next;
      });
      await navigator.clipboard?.writeText(shareUrl);
      setShareDialog({ sheetId: sheet.id, title: sheet.title, url: shareUrl });
    } catch (error) {
      console.error(error);
      alert(error instanceof Error ? error.message : "공유 처리 중 오류가 발생했습니다.");
    } finally {
      setSharingSheetId(null);
    }
  };

  const handleLogout = async () => {
    if (confirm("로그아웃 하시겠습니까?")) {
      await signOut(auth);
      router.push("/login");
    }
  };

  const renderSheetRow = (sheet: ScanResult) => {
    const answeredCount = getAnsweredCount(sheet);
    const totalCount = sheet.answers.length;
    const progressRate = totalCount > 0 ? Math.round((answeredCount / totalCount) * 100) : 0;
    const bucket = getBucket(sheet);
    const bucketLabel = bucket === "active" ? "진행중" : bucket === "wrong" ? "오답" : bucket === "done" ? "완료" : "대기";

    return (
      <div
        key={sheet.id}
        onClick={() => router.push(`/grading/${sheet.id}?mode=${getRouteMode(sheet.purpose)}`)}
        className="cursor-pointer border-b border-[#edf0ec] px-3 py-3.5 transition last:border-b-0 hover:bg-[#fbfcfa] group"
      >
        <div className="flex min-w-0 items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <p className="min-w-0 truncate text-sm font-black text-[#101612] group-hover:text-[#214832]">
                {sheet.title}
              </p>
              <span className="shrink-0 border border-[#cfd7cc] bg-[#f8fafc] px-1.5 py-0.5 text-[10px] font-black text-[#566158]">
                {getPurposeLabel(sheet.purpose)}
              </span>
              {sheet.importedFromShare && (
                <span className="shrink-0 border border-[#dfe4dc] bg-white px-1.5 py-0.5 text-[10px] font-black text-[#667067]">
                  가져온 답지
                </span>
              )}
            </div>
            <p className="mt-1 truncate text-[11px] font-semibold text-[#667067]">
              {sheet.pageLabel || "과목 미입력"} · {answeredCount}/{totalCount}문항
            </p>
          </div>
          <span className="shrink-0 border border-[#dfe4dc] bg-white px-2 py-1 text-center text-[11px] font-black text-[#214832]">
            {bucketLabel}
          </span>
        </div>

        <div className="mt-2 grid grid-cols-[minmax(0,1fr)_34px] items-center gap-2">
          <div className="h-1.5 overflow-hidden bg-[#e5e9e2]">
            <div className="h-full bg-[#214832]" style={{ width: `${progressRate}%` }} />
          </div>
          <p className="text-right text-[10px] font-bold text-[#667067]">{progressRate}%</p>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2 min-[420px]:grid-cols-4">
          <button
            type="button"
            onClick={(event) => void handleShare(sheet, event)}
            disabled={sharingSheetId === sheet.id || sheet.shareBlocked || sheet.importedFromShare}
            className="h-11 border border-[#214832] bg-white px-2 text-xs font-bold text-[#214832] hover:bg-[#eef6e9] cursor-pointer disabled:cursor-wait disabled:opacity-50 md:h-8 md:text-[11px]"
          >
            {sharingSheetId === sheet.id ? "처리" : sheet.importedFromShare ? "공유불가" : sheet.isShared ? "공유 해제" : "공유"}
          </button>
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              router.push(`/grading/${sheet.id}?mode=${getRouteMode(sheet.purpose)}`);
            }}
            className="h-11 border border-[#214832] bg-[#eef6e9] px-2 text-xs font-bold text-[#214832] hover:bg-[#dff3e2] cursor-pointer md:h-8 md:text-[11px]"
          >
            열기
          </button>
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              router.push(`/edit/${sheet.id}`);
            }}
            className="h-11 border border-[#cfd7cc] bg-[#f8fafc] px-2 text-xs font-bold text-[#1e293b] hover:bg-white cursor-pointer md:h-8 md:text-[11px]"
          >
            수정
          </button>
          <button
            type="button"
            onClick={(event) => {
              if (sheet.id !== undefined) {
                void handleDelete(sheet.id, event);
              }
            }}
            aria-label={`${sheet.title} 삭제`}
            disabled={deletingSheetId === sheet.id}
            className="h-11 px-2 text-xs font-bold text-[#a8201a] hover:bg-red-50 cursor-pointer disabled:cursor-wait disabled:opacity-50 md:h-8 md:text-[11px]"
          >
            {deletingSheetId === sheet.id ? "삭제 중" : "삭제"}
          </button>
        </div>
      </div>
    );
  };

  const renderSheetSection = (
    title: string,
    description: string,
    sheets: ScanResult[],
    sectionKey?: string,
  ) => (
    <section key={sectionKey ?? title} className="border border-[#dfe4dc] bg-white">
      <div className="flex items-center justify-between border-b border-[#dfe4dc] bg-[#fbfcfa] px-3 py-2">
        <div className="min-w-0">
          <h3 className="text-sm font-black text-[#101612]">{title}</h3>
          <p className="mt-0.5 truncate text-[11px] font-semibold text-[#667067]">{description}</p>
        </div>
        <span className="text-xs font-black text-[#214832]">{sheets.length}</span>
      </div>
      {sheets.length === 0 ? (
        <p className="px-3 py-4 text-xs text-[#8a948c]">해당 정답지가 없습니다.</p>
      ) : (
        <div>{sheets.map(renderSheetRow)}</div>
      )}
    </section>
  );

  if (loading) {
    return (
      <div className="min-h-screen bg-[#f7f8f4] flex items-center justify-center">
        <p className="text-sm font-semibold text-[#3d7655] animate-pulse">보안 세션 및 대시보드 검증 중...</p>
      </div>
    );
  }

  return (
    <main className="min-h-screen bg-[#f7f8f4] text-[#17201b]">
      {/* 대시보드 헤더 */}
      <header className="border-b border-[#d9ded4] bg-white">
        <div className="mx-auto flex max-w-7xl flex-nowrap items-center justify-between gap-2 px-3 py-3 sm:gap-3 sm:px-5 sm:py-4">
          <div className="flex min-w-0 items-center gap-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/icon.svg" alt="비답" className="h-8 w-8 shrink-0" />
            <span className="truncate text-base font-black text-[#101612] sm:text-lg">비답 대시보드</span>
            <span className="hidden rounded bg-[#eef6e9] px-2 py-0.5 text-[10px] font-black text-[#214832] sm:inline">BIDAP DASHBOARD</span>
          </div>
          <div className="flex min-w-fit shrink-0 flex-nowrap items-center gap-1.5 text-xs sm:gap-2">
            <span className="hidden max-w-[240px] truncate font-semibold text-[#566158] sm:inline">
              {profile?.nickname || user?.email || "체험 모드 회원"}
            </span>
            <button
              type="button"
              onClick={() => router.push("/mypage")}
              className="h-10 whitespace-nowrap border border-[#214832] bg-white px-3 font-black text-[#214832] transition hover:bg-[#f2faf3] sm:h-auto sm:px-2.5 sm:py-1.5"
            >
              내 정보
            </button>
            {isAdmin && (
              <button
                type="button"
                onClick={() => router.push("/admin")}
                className="h-10 whitespace-nowrap border border-[#214832] bg-[#eef6e9] px-3 font-black text-[#214832] transition hover:bg-[#dff3e2] sm:h-auto sm:px-2.5 sm:py-1.5"
              >
                관리자
              </button>
            )}
            <button
              onClick={handleLogout}
              className="h-10 whitespace-nowrap border border-[#cfd7cc] bg-white px-3 font-bold transition hover:bg-red-50 hover:text-red-600 cursor-pointer sm:h-auto sm:px-2.5 sm:py-1.5"
            >
              로그아웃
            </button>
          </div>
        </div>
      </header>

      <section className="mx-auto max-w-7xl px-3 py-3 sm:px-5 sm:py-5">
        <div className="grid gap-3 sm:gap-4">
          <div className="grid gap-3">
            <div className="border border-[#cfd7cc] bg-white p-3 shadow-xs sm:p-4">
              <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                <div>
                  <h2 className="text-base font-black text-[#101612]">새 정답지 구성</h2>
                  <p className="mt-0.5 text-xs font-semibold text-[#566158]">
                    OCR 또는 수동 OMR로 채점 기준 답안을 등록합니다.
                  </p>
                </div>
                <div className="grid gap-2 sm:grid-cols-2 lg:w-[760px] xl:grid-cols-4">
                  <button
                    onClick={() => router.push("/create-ocr")}
                    className="min-h-14 border border-[#214832] bg-[#fdfefe] px-4 py-3 text-left transition hover:bg-[#f2faf3] cursor-pointer"
                  >
                    <span className="text-xs font-black text-[#214832]">OCR 촬영 스캔</span>
                    <p className="mt-1 text-[11px] font-semibold text-[#526058]">사진에서 정답 번호 추출</p>
                  </button>

                  <button
                    onClick={() => router.push("/create-manual")}
                    className="min-h-14 border border-[#cfd7cc] bg-white px-4 py-3 text-left transition hover:bg-[#fcfcfa] cursor-pointer"
                  >
                    <span className="text-xs font-black text-[#101612]">수동 OMR 기입</span>
                    <p className="mt-1 text-[11px] font-semibold text-[#566158]">문제집/모의고사/시험지 생성</p>
                  </button>
                  <button
                    onClick={() => router.push("/shared")}
                    className="min-h-14 border border-[#cfd7cc] bg-white px-4 py-3 text-left transition hover:bg-[#fcfcfa] cursor-pointer"
                  >
                    <span className="text-xs font-black text-[#101612]">공유 답지 찾기</span>
                    <p className="mt-1 text-[11px] font-semibold text-[#566158]">이름 검색 · 링크 · QR</p>
                  </button>
                  <button
                    onClick={() => router.push("/rooms")}
                    className="min-h-14 border border-[#214832] bg-[#eef6e9] px-4 py-3 text-left transition hover:bg-[#dff3e2] cursor-pointer"
                  >
                    <span className="text-xs font-black text-[#214832]">스터디 방</span>
                    <p className="mt-1 text-[11px] font-semibold text-[#526058]">친구 진행률 · 공통 문제</p>
                  </button>
                </div>
              </div>
            </div>

          </div>

          <div className="border border-[#cfd7cc] bg-white p-3 shadow-xs sm:p-4">
            <div className="flex flex-col gap-3 border-b border-[#dfe4dc] pb-3 lg:flex-row lg:items-end lg:justify-between">
              <div>
                <h2 className="text-base font-black text-[#101612]">내 저장 정답지</h2>
                <p className="mt-0.5 text-xs font-semibold text-[#667067]">
                  {filteredSheets.length}개 표시 중 · 전체 {mySheets.length}개
                </p>
              </div>

              <div className="grid gap-2 lg:grid-cols-[260px_170px_150px]">
                <label className="block">
                  <span className="sr-only">문제 검색</span>
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(event) => setSearchQuery(event.target.value)}
                    placeholder="문제 검색: 제목, 과목, 유형"
                    className="h-12 w-full border border-[#cfd7cc] bg-[#f8fafc] px-3 text-base font-bold text-[#101612] outline-hidden placeholder:text-sm placeholder:text-[#8a948c] focus:border-[#214832] sm:h-9 sm:text-xs"
                  />
                </label>

                <select
                  value={statusFilter}
                  onChange={(event) => setStatusFilter(event.target.value as StatusFilter)}
                  className="h-12 border border-[#cfd7cc] bg-[#f8fafc] px-3 text-sm font-black text-[#101612] outline-hidden focus:border-[#214832] sm:h-9 sm:text-xs"
                  aria-label="상태 필터"
                >
                  <option value="all">상태 전체</option>
                  <option value="active">풀고있는 문제</option>
                  <option value="wrong">오답 남은 문제</option>
                  <option value="new">아직 안푼 문제</option>
                  <option value="done">푼 문제</option>
                  <option value="sharedMine">내가 공유한 정답지</option>
                  <option value="sharedReceived">공유 받은 정답지</option>
                </select>

                <select
                  value={purposeFilter}
                  onChange={(event) => setPurposeFilter(event.target.value as PurposeFilter)}
                  className="h-12 border border-[#cfd7cc] bg-[#f8fafc] px-3 text-sm font-black text-[#101612] outline-hidden focus:border-[#214832] sm:h-9 sm:text-xs"
                  aria-label="유형 필터"
                >
                  <option value="all">유형 전체</option>
                  <option value="workbook">문제집</option>
                  <option value="mock">모의고사</option>
                  <option value="exam">시험지</option>
                </select>
              </div>
            </div>

            <div className="mt-3 flex gap-2 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible sm:pb-0">
              {[
                ["all", "전체", dashboardCounts.all],
                ["active", "풀고있는 문제", dashboardCounts.active],
                ["wrong", "오답 남은 문제", dashboardCounts.wrong],
                ["new", "아직 안푼 문제", dashboardCounts.new],
                ["done", "푼 문제", dashboardCounts.done],
              ].map(([value, label, count]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setStatusFilter(value as StatusFilter)}
                  className={`h-10 shrink-0 border px-3 text-xs font-black transition cursor-pointer sm:h-auto sm:py-1.5 sm:text-[11px] ${
                    statusFilter === value
                      ? "border-[#214832] bg-[#214832] text-white"
                      : "border-[#cfd7cc] bg-[#f8fafc] text-[#566158] hover:bg-white"
                  }`}
                >
                  {label} {count}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setStatusFilter("sharedMine")}
                className={`h-10 shrink-0 border px-3 text-xs font-black transition cursor-pointer sm:h-auto sm:py-1.5 sm:text-[11px] ${
                  statusFilter === "sharedMine"
                    ? "border-[#214832] bg-[#214832] text-white"
                    : "border-[#cfd7cc] bg-[#fbfcfa] text-[#214832] hover:bg-white"
                }`}
              >
                내가 공유 {dashboardCounts.sharedMine}
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter("sharedReceived")}
                className={`h-10 shrink-0 border px-3 text-xs font-black transition cursor-pointer sm:h-auto sm:py-1.5 sm:text-[11px] ${
                  statusFilter === "sharedReceived"
                    ? "border-[#214832] bg-[#214832] text-white"
                    : "border-[#cfd7cc] bg-[#fbfcfa] text-[#566158] hover:bg-white"
                }`}
              >
                공유 받음 {dashboardCounts.sharedReceived}
              </button>
            </div>

            <div className="mt-3 grid gap-3 md:max-h-[calc(100vh-285px)] md:overflow-y-auto md:pr-1 xl:grid-cols-3">
              {loadingSheets ? (
                <p className="col-span-full py-8 text-center text-xs text-[#566158]">로컬 클라이언트 통신 중...</p>
              ) : mySheets.length === 0 ? (
                <p className="col-span-full py-12 text-center text-xs text-[#566158]">아직 정답지가 존재하지 않습니다. 상단 옵션을 통해 정답지를 제작하세요.</p>
              ) : filteredSheets.length === 0 ? (
                <div className="col-span-full flex min-h-[260px] items-center justify-center border border-dashed border-[#cfd7cc] bg-[#fbfcfa]">
                  <p className="text-xs font-bold text-[#667067]">검색/필터 조건에 맞는 정답지가 없습니다.</p>
                </div>
              ) : (
                <>
                  {[
                    {
                      key: "sharedMine" as StatusFilter,
                      title: "내가 공유한 정답지",
                      description: "내 계정에서 공유 링크와 QR을 열어둔 정답지",
                      sheets: groupedSheets.sharedMine,
                    },
                    {
                      key: "sharedReceived" as StatusFilter,
                      title: "공유 받은 정답지",
                      description: "공유 답지 찾기에서 내 정답지로 가져온 답지",
                      sheets: groupedSheets.sharedReceived,
                    },
                    {
                      key: "active" as StatusFilter,
                      title: "풀고있는 문제",
                      description: "내가 만든 정답지 중 답안을 입력하다가 아직 채점 완료하지 않은 정답지",
                      sheets: groupedSheets.active,
                    },
                    {
                      key: "wrong" as StatusFilter,
                      title: "오답 남은 문제",
                      description: "내가 만든 정답지 중 틀린 답이 남아 다시 풀어야 하는 정답지",
                      sheets: groupedSheets.wrong,
                    },
                    {
                      key: "new" as StatusFilter,
                      title: "아직 안푼 문제",
                      description: "내가 만든 정답지 중 아직 답안을 입력하지 않은 정답지",
                      sheets: groupedSheets.new,
                    },
                    {
                      key: "done" as StatusFilter,
                      title: "푼 문제",
                      description: "내가 만든 정답지 중 채점 완료 또는 문제집 완료로 저장된 정답지",
                      sheets: groupedSheets.done,
                    },
                  ]
                    .filter((section) => statusFilter === "all" || statusFilter === section.key)
                    .map((section) =>
                      renderSheetSection(section.title, section.description, section.sheets, section.key),
                    )}
                </>
              )}
            </div>
          </div>

        </div>
      </section>
      {shareDialog && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 px-3 py-6"
          role="dialog"
          aria-modal="true"
          onClick={() => setShareDialog(null)}
        >
          <div
            className="w-full max-w-sm border border-[#cfd7cc] bg-white p-4 shadow-xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-black text-[#214832]">공유 QR</p>
                <h2 className="mt-1 line-clamp-2 text-base font-black text-[#101612]">{shareDialog.title}</h2>
              </div>
              <button
                type="button"
                onClick={() => setShareDialog(null)}
                className="h-9 w-9 shrink-0 border border-[#cfd7cc] bg-white text-lg font-black"
                aria-label="공유 QR 닫기"
              >
                ×
              </button>
            </div>

            <div className="mt-4 border border-[#dfe4dc] bg-[#fbfcfa] p-3 text-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={`https://api.qrserver.com/v1/create-qr-code/?size=260x260&data=${encodeURIComponent(shareDialog.url)}`}
                alt="공유 QR 코드"
                className="mx-auto h-[240px] w-[240px] max-w-full"
              />
            </div>

            <input
              readOnly
              value={shareDialog.url}
              className="mt-3 h-11 w-full border border-[#cfd7cc] bg-[#f8fafc] px-2 text-xs font-bold text-[#566158]"
              onFocus={(event) => event.currentTarget.select()}
            />

            <div className="mt-3 grid gap-2">
              <button
                type="button"
                onClick={() => void navigator.clipboard?.writeText(shareDialog.url)}
                className="h-11 border border-[#214832] bg-[#214832] text-xs font-black text-white"
              >
                링크 복사
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
