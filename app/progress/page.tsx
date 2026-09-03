"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { onAuthStateChanged, User } from "firebase/auth";
import { auth } from "@/lib/firebase";
import { getAnswerSheetLearningInsight, getUserSheets } from "@/app/actions";
import BidapSkeleton from "@/components/BidapSkeleton";
import { getOfflineSheets, saveOfflineSheets } from "@/lib/offline-store";

type SheetPurpose = "workbook" | "mock" | "exam";
type StatusFilter = "all" | "active" | "wrong" | "new" | "done";
type PurposeFilter = "all" | SheetPurpose;

type UserSheet = {
  id?: number;
  title: string;
  pageLabel: string;
  answers: Array<{ number: number; answer: string }>;
  userAnswers?: Record<string | number, string> | null;
  isGraded?: boolean;
  purpose?: SheetPurpose;
};

type SheetLearningInsight = {
  sheetId: number;
  title: string;
  pageLabel: string;
  purpose: string;
  questionCount: number;
  answeredCount: number;
  progressRate: number;
  attemptCount: number;
  attemptedQuestionCount: number;
  solvedQuestionCount: number;
  correctAttemptCount: number;
  wrongAttemptCount: number;
  unresolvedWrongCount: number;
  overallAccuracy: number;
  choiceAccuracy: number;
  shortAccuracy: number;
  recoveryRate: number;
  averageWrongAttempts: number;
  maxCorrectStreak: number;
  mostWrongQuestions: Array<{
    questionNumber: number;
    displayNumber: number;
    unitName: string;
    wrongCount: number;
    latestSelectedAnswer: string;
    correctAnswer: string;
    topWrongAnswers: Array<{ answer: string; count: number }>;
  }>;
  unitAccuracy: Array<{ name: string; total: number; attempts: number; correct: number; accuracy: number }>;
  recentAttempts: Array<{
    questionNumber: number;
    displayNumber: number;
    unitName: string;
    selectedAnswer: string;
    correctAnswer: string;
    isCorrect: boolean;
    createdAt: string;
  }>;
};

function getPurposeLabel(purpose?: SheetPurpose) {
  if (purpose === "mock") return "모의고사";
  if (purpose === "exam") return "시험지";
  return "문제집";
}

function getRouteMode(purpose?: SheetPurpose) {
  return purpose ?? "workbook";
}

function formatAttemptDate(value: string) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("ko-KR", { month: "numeric", day: "numeric" });
}

function getStatus(sheet: UserSheet) {
  const total = sheet.answers.length;
  const userAnswers = sheet.userAnswers ?? {};
  const answered = Object.values(userAnswers).filter((value) => String(value ?? "").trim() !== "").length;
  const hasResult = Boolean(sheet.isGraded);
  const correct = hasResult
    ? sheet.answers.filter((answer) => {
        const selected = String(userAnswers[answer.number] ?? userAnswers[String(answer.number)] ?? "").trim();
        return selected !== "" && selected === answer.answer.trim();
      }).length
    : 0;
  const wrong = Math.max(0, answered - correct);
  const rate = total > 0 ? Math.round((answered / total) * 100) : 0;
  const correctRate = hasResult && answered > 0 ? Math.round((correct / answered) * 100) : 0;
  const wrongRate = hasResult && answered > 0 ? Math.round((wrong / answered) * 100) : 0;
  const correctBarRate = hasResult && total > 0 ? Math.round((correct / total) * 100) : 0;
  const wrongBarRate = hasResult && total > 0 ? Math.round((wrong / total) * 100) : 0;
  const base = { answered, correct, wrong, total, rate, correctRate, wrongRate, correctBarRate, wrongBarRate, hasResult };

  if (hasResult && wrong > 0) {
    return { key: "wrong" as const, label: "오답 남음", ...base };
  }
  if (hasResult) {
    return { key: "done" as const, label: "완료", ...base, rate: 100 };
  }
  if (answered > 0) {
    return { key: "active" as const, label: "진행중", ...base };
  }
  return { key: "new" as const, label: "대기", ...base, rate: 0 };
}

export default function ProgressPage() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [sheets, setSheets] = useState<UserSheet[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [purposeFilter, setPurposeFilter] = useState<PurposeFilter>("all");
  const [expandedSheetIds, setExpandedSheetIds] = useState<number[]>([]);
  const [insightDialogOpen, setInsightDialogOpen] = useState(false);
  const [insightLoading, setInsightLoading] = useState(false);
  const [insightError, setInsightError] = useState<string | null>(null);
  const [activeInsight, setActiveInsight] = useState<SheetLearningInsight | null>(null);
  const [offlineMode, setOfflineMode] = useState(false);

  const loadSheets = useCallback(async (currentUser: User, options?: { silent?: boolean }) => {
    const silent = Boolean(options?.silent);
    if (!silent) {
      setLoading(true);
    }
    try {
      const rows = await getUserSheets(currentUser.uid);
      const nextSheets = rows as UserSheet[];
      setSheets(nextSheets);
      saveOfflineSheets(currentUser.uid, nextSheets);
      setOfflineMode(false);
      setExpandedSheetIds((current) => {
        const ids = new Set(nextSheets.map((sheet) => sheet.id).filter((id): id is number => id !== undefined));
        return current.filter((id) => ids.has(id));
      });
    } catch (error) {
      console.error(error);
      const cachedSheets = getOfflineSheets<UserSheet>(currentUser.uid);
      if (cachedSheets.length > 0) {
        setSheets(cachedSheets);
        setOfflineMode(true);
      }
      if (!silent) {
        if (cachedSheets.length === 0) {
          alert(error instanceof Error ? error.message : "현황을 불러오지 못했습니다.");
        }
      }
    } finally {
      if (!silent) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      if (!currentUser) {
        router.push("/login");
        return;
      }
      const cachedSheets = getOfflineSheets<UserSheet>(currentUser.uid);
      if (cachedSheets.length > 0) {
        setSheets(cachedSheets);
        setOfflineMode(!navigator.onLine);
      }
      void loadSheets(currentUser);
    });

    return () => unsubscribe();
  }, [loadSheets, router]);

  useEffect(() => {
    if (!user) return;
    const timer = window.setInterval(() => {
      void loadSheets(user, { silent: true });
    }, 60 * 1000);

    return () => window.clearInterval(timer);
  }, [loadSheets, user]);

  const counts = useMemo(() => {
    return sheets.reduce(
      (acc, sheet) => {
        const status = getStatus(sheet).key;
        acc.all += 1;
        acc[status] += 1;
        return acc;
      },
      { all: 0, active: 0, wrong: 0, new: 0, done: 0 },
    );
  }, [sheets]);

  const filteredSheets = useMemo(() => {
    const cleanQuery = query.trim().toLowerCase();
    return sheets.filter((sheet) => {
      const purpose = sheet.purpose ?? "workbook";
      const status = getStatus(sheet);
      const searchableText = [sheet.title, sheet.pageLabel, getPurposeLabel(purpose), status.label, `${status.total}문항`]
        .join(" ")
        .toLowerCase();

      return (
        (cleanQuery === "" || searchableText.includes(cleanQuery)) &&
        (statusFilter === "all" || status.key === statusFilter) &&
        (purposeFilter === "all" || purpose === purposeFilter)
      );
    });
  }, [purposeFilter, query, sheets, statusFilter]);

  const toggleSheetDetail = (sheetId: number | undefined) => {
    if (sheetId === undefined) return;
    setExpandedSheetIds((current) =>
      current.includes(sheetId) ? current.filter((id) => id !== sheetId) : [...current, sheetId],
    );
  };

  const openSheetInsight = async (sheet: UserSheet) => {
    if (!user || sheet.id === undefined || insightLoading) return;

    setInsightDialogOpen(true);
    setInsightLoading(true);
    setInsightError(null);
    setActiveInsight(null);

    try {
      const insight = await getAnswerSheetLearningInsight(user.uid, sheet.id);
      setActiveInsight(insight as SheetLearningInsight);
    } catch (error) {
      console.error(error);
      setInsightError(error instanceof Error ? error.message : "문제집 인사이트를 불러오지 못했습니다.");
    } finally {
      setInsightLoading(false);
    }
  };

  const closeInsightDialog = () => {
    if (insightLoading) return;
    setInsightDialogOpen(false);
    setActiveInsight(null);
    setInsightError(null);
  };

  if (loading) {
    return <BidapSkeleton variant="stats" rows={6} fullScreen />;
  }

  return (
    <main className="min-h-screen bg-[#f6f7f6] text-[#1f2a23]">
      <header className="sticky top-0 z-20 border-b border-[#e9ece9] bg-white">
        <div className="mx-auto flex h-[64px] max-w-[1400px] items-center justify-between gap-3 px-4 sm:h-[70px] sm:px-8">
          <div className="flex min-w-0 flex-col gap-0.5">
            <h1 className="text-lg font-extrabold tracking-[-0.5px] text-[#1f2a23] sm:text-[23px]">문제집별 현황</h1>
            <span className="truncate text-xs font-medium text-[#8a948b] sm:text-[13.5px]">
              {user?.email || (user?.isAnonymous ? "익명 사용자" : "내 계정")} · {filteredSheets.length}/{sheets.length}개
            </span>
          </div>
          <button
            type="button"
            onClick={() => router.push("/")}
            className="inline-flex shrink-0 items-center gap-2 rounded-full border-[1.5px] border-[#cfd8d0] bg-transparent px-3 py-2.5 text-xs font-semibold text-[#36443b] transition-colors hover:border-[#2d6a46] hover:bg-[#eef3ef] sm:px-5 sm:text-sm"
          >
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 9.5 12 3l9 6.5V20a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z" /></svg>
            대시보드
          </button>
        </div>
      </header>

      <section className="mx-auto max-w-[1400px] px-4 pb-10 pt-5 sm:px-8 sm:pt-7">
        {offlineMode && (
          <div className="mb-4 rounded-2xl border border-[#bdd8c2] bg-[#eef6e9] px-4 py-3 text-sm font-bold leading-6 text-[#214832]">
            오프라인 저장본으로 현황을 표시하고 있습니다.
          </div>
        )}
        {/* Stat tabs */}
        <div className="mb-5 grid grid-cols-5 gap-2 sm:mb-[26px] sm:gap-3.5">
          {[
            ["all", "전체", counts.all],
            ["active", "진행", counts.active],
            ["wrong", "오답", counts.wrong],
            ["new", "대기", counts.new],
            ["done", "완료", counts.done],
          ].map(([key, label, count]) => {
            const active = statusFilter === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setStatusFilter(key as StatusFilter)}
                className={`flex flex-col items-center gap-1.5 rounded-2xl border-[1.5px] px-2 py-4 text-center transition-all sm:gap-2 sm:px-4 sm:py-[22px] ${
                  active
                    ? "border-[#214832] bg-[#214832]"
                    : "border-[#e6ebe6] bg-white hover:-translate-y-0.5 hover:shadow-[0_6px_18px_rgba(45,106,70,0.10)]"
                }`}
              >
                <span
                  className={`text-2xl font-extrabold leading-none tracking-[-1px] sm:text-[32px] ${
                    active ? "text-white" : "text-[#1f2a23]"
                  }`}
                >
                  {count}
                </span>
                <span className={`text-xs font-bold sm:text-sm ${active ? "text-[#cfe0d3]" : "text-[#5a675d]"}`}>
                  {label}
                </span>
              </button>
            );
          })}
        </div>

        {/* Search + filter */}
        <div className="mb-5 flex flex-col gap-3 sm:mb-[22px] sm:flex-row sm:flex-wrap sm:items-center sm:gap-3.5">
          <div className="relative min-w-0 flex-1 sm:min-w-[280px]">
            <svg
              width="17"
              height="17"
              viewBox="0 0 24 24"
              fill="none"
              stroke="#a7afa8"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="pointer-events-none absolute left-[18px] top-1/2 -translate-y-1/2"
            >
              <circle cx="11" cy="11" r="7" />
              <path d="m21 21-4.3-4.3" />
            </svg>
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="정답지 검색: 제목, 과목, 유형"
              className="w-full rounded-[14px] border-[1.5px] border-[#dde2dd] bg-white py-3.5 pl-[46px] pr-5 text-base font-medium text-[#1f2a23] outline-hidden placeholder:text-[#aab2ab] focus:border-[#2d6a46] sm:py-4 sm:text-[15.5px]"
            />
          </div>
          <div className="relative">
            <select
              value={purposeFilter}
              onChange={(event) => setPurposeFilter(event.target.value as PurposeFilter)}
              className="w-full cursor-pointer appearance-none rounded-[14px] border-[1.5px] border-[#dde2dd] bg-white py-3.5 pl-5 pr-[46px] text-base font-semibold text-[#36443b] outline-hidden focus:border-[#2d6a46] sm:min-w-[200px] sm:py-4 sm:text-[15.5px]"
              aria-label="유형 필터"
            >
              <option value="all">유형 전체</option>
              <option value="workbook">문제집</option>
              <option value="mock">모의고사</option>
              <option value="exam">시험지</option>
            </select>
            <span className="pointer-events-none absolute right-[18px] top-1/2 -translate-y-1/2 text-[11px] text-[#6b776e]">
              ▾
            </span>
          </div>
        </div>

        {/* List / empty state */}
        {filteredSheets.length === 0 ? (
          <div className="flex min-h-[320px] flex-col items-center justify-center gap-[18px] rounded-[18px] border-[1.5px] border-dashed border-[#d3dad3] bg-white p-10">
            <div className="flex h-[76px] w-[76px] items-center justify-center rounded-full bg-[#f0f4f0]">
              <svg width="38" height="38" viewBox="0 0 24 24" fill="none" stroke="#b3bdb4" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 3v18h18" />
                <rect x="7" y="11" width="3" height="6" />
                <rect x="13" y="7" width="3" height="10" />
              </svg>
            </div>
            <div className="text-center">
              <p className="mb-1.5 text-[17px] font-bold text-[#4f5b53]">조건에 맞는 현황이 없습니다.</p>
              <p className="text-sm font-medium text-[#9aa39c]">정답지를 만들거나 OCR 스캔으로 추가하면 여기에 표시됩니다.</p>
            </div>
          </div>
        ) : (
          <div className="grid gap-3.5 md:grid-cols-2 xl:grid-cols-3">
            {filteredSheets.map((sheet) => {
              const status = getStatus(sheet);
              const isExpanded = sheet.id !== undefined && expandedSheetIds.includes(sheet.id);
              return (
                <article
                  key={sheet.id ?? sheet.title}
                  className="rounded-2xl border-[1.5px] border-[#e6ebe6] bg-white p-4 text-left transition-shadow hover:shadow-[0_6px_18px_rgba(45,106,70,0.08)]"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <h2 className="truncate text-base font-extrabold text-[#1f2a23]">{sheet.title}</h2>
                        <span className="rounded-full border border-[#e6ebe6] bg-[#f6f7f6] px-2 py-0.5 text-[10px] font-bold text-[#5a675d]">
                          {getPurposeLabel(sheet.purpose)}
                        </span>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-start gap-1.5">
                      <span className="rounded-full border-[1.5px] border-[#214832] bg-[#eef6e9] px-2.5 py-1 text-[11px] font-bold text-[#214832]">
                        {status.label}
                      </span>
                      <details className="group relative">
                        <summary
                          className="flex h-8 w-8 cursor-pointer list-none items-center justify-center rounded-full text-2xl font-bold leading-none text-[#566158] hover:bg-[#eef3ef] [&::-webkit-details-marker]:hidden"
                          aria-label={`${sheet.title} 메뉴`}
                        >
                          ⋮
                        </summary>
                        <div className="absolute right-0 z-20 mt-1 grid min-w-32 overflow-hidden rounded-xl border border-[#dfe4dc] bg-white py-1 shadow-lg">
                          <button
                            type="button"
                            onClick={(event) => {
                              toggleSheetDetail(sheet.id);
                              event.currentTarget.closest("details")?.removeAttribute("open");
                            }}
                            className="px-4 py-2.5 text-left text-sm font-bold text-[#36443b] hover:bg-[#eef3ef]"
                          >
                            {isExpanded ? "상세 접기" : "상세 보기"}
                          </button>
                          <button
                            type="button"
                            onClick={(event) => {
                              event.currentTarget.closest("details")?.removeAttribute("open");
                              void openSheetInsight(sheet);
                            }}
                            disabled={sheet.id === undefined || insightLoading}
                            className="px-4 py-2.5 text-left text-sm font-bold text-[#214832] hover:bg-[#eef6e9] disabled:cursor-wait disabled:opacity-50"
                          >
                            인사이트
                          </button>
                          <button
                            type="button"
                            onClick={() => sheet.id && router.push(`/grading/${sheet.id}?mode=${getRouteMode(sheet.purpose)}`)}
                            className="px-4 py-2.5 text-left text-sm font-bold text-[#214832] hover:bg-[#eef6e9]"
                          >
                            문제집 열기
                          </button>
                        </div>
                      </details>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="mt-3.5 border-t border-[#eef1ee] pt-3.5">
                      <p className="truncate text-xs font-medium text-[#8a948b]">
                        {sheet.pageLabel || "과목 미입력"} · {status.answered}/{status.total}문항
                        {status.hasResult ? ` · 정답 ${status.correct} · 오답 ${status.wrong}` : " · 채점 전"}
                      </p>
                      <div className="mt-3 grid grid-cols-[minmax(0,1fr)_90px] items-center gap-2">
                        <div className="flex h-2 overflow-hidden rounded-full bg-[#e5e9e2]">
                          {status.hasResult ? (
                            <>
                              <div className="h-full bg-[#214832]" style={{ width: `${status.correctBarRate}%` }} />
                              <div className="h-full bg-[#c24132]" style={{ width: `${status.wrongBarRate}%` }} />
                            </>
                          ) : (
                            <div className="h-full bg-[#214832]" style={{ width: `${status.rate}%` }} />
                          )}
                        </div>
                        <div className="text-right leading-none">
                          {status.hasResult ? (
                            <>
                              <p className="text-[11px] font-bold text-[#214832]">정답률 {status.correctRate}%</p>
                              <p className="mt-1 text-[11px] font-bold text-[#c24132]">오답률 {status.wrongRate}%</p>
                            </>
                          ) : (
                            <p className="text-[11px] font-bold text-[#214832]">진행률 {status.rate}%</p>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      {insightDialogOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#101612]/55 px-3 py-4"
          role="dialog"
          aria-modal="true"
          onClick={closeInsightDialog}
        >
          <div
            className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-3xl border border-[#dfe4dc] bg-white shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-[#eef1ee] bg-white/95 px-4 py-4 backdrop-blur sm:px-5">
              <div className="min-w-0">
                <p className="text-[11px] font-black uppercase tracking-[0.16em] text-[#2d6a46]">Sheet Insight</p>
                <h2 className="mt-1 truncate text-xl font-extrabold text-[#1f2a23]">
                  {activeInsight?.title ?? "문제집 인사이트"}
                </h2>
                {activeInsight && (
                  <p className="mt-1 text-xs font-bold text-[#8a948b]">
                    {activeInsight.pageLabel || "과목 미입력"} · {getPurposeLabel(activeInsight.purpose as SheetPurpose)}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={closeInsightDialog}
                disabled={insightLoading}
                className="h-10 w-10 shrink-0 rounded-full border border-[#cfd8d0] bg-white text-lg font-black text-[#566158] disabled:cursor-wait disabled:opacity-45"
                aria-label="인사이트 닫기"
              >
                ×
              </button>
            </div>

            <div className="p-4 sm:p-5">
              {insightLoading ? (
                <div className="flex min-h-64 flex-col items-center justify-center rounded-2xl border border-dashed border-[#cfd8d0] bg-[#fbfcfa] text-center">
                  <p className="text-base font-black text-[#214832]">문제집 기록을 분석하는 중...</p>
                  <p className="mt-2 text-xs font-bold text-[#8a948b]">오답 기록과 진행률을 묶어서 보고 있습니다.</p>
                </div>
              ) : insightError ? (
                <div className="rounded-2xl border border-rose-200 bg-rose-50 p-5 text-sm font-bold text-rose-700">
                  {insightError}
                </div>
              ) : activeInsight ? (
                <div className="grid gap-4">
                  <div className="grid gap-2 sm:grid-cols-4">
                    {[
                      ["정확도", `${activeInsight.overallAccuracy}%`, `${activeInsight.correctAttemptCount}/${activeInsight.attemptCount} 시도`],
                      ["진행률", `${activeInsight.progressRate}%`, `${activeInsight.answeredCount}/${activeInsight.questionCount} 입력`],
                      ["오답 복구", `${activeInsight.recoveryRate}%`, `남은 오답 ${activeInsight.unresolvedWrongCount}개`],
                      ["연속 정답", `${activeInsight.maxCorrectStreak}`, "최대 기록"],
                    ].map(([label, value, hint]) => (
                      <div key={label} className="rounded-2xl border border-[#e6ebe6] bg-[#fbfcfa] p-3">
                        <p className="text-[11px] font-black text-[#667067]">{label}</p>
                        <p className="mt-1 text-2xl font-black text-[#214832]">{value}</p>
                        <p className="mt-1 truncate text-[11px] font-bold text-[#8a948b]">{hint}</p>
                      </div>
                    ))}
                  </div>

                  <div className="grid gap-3 lg:grid-cols-[1.05fr_0.95fr]">
                    <section className="rounded-2xl border border-[#e6ebe6] bg-white p-4">
                      <div className="flex items-center justify-between gap-3">
                        <h3 className="text-sm font-black text-[#1f2a23]">자주 틀린 문항</h3>
                        <span className="text-[11px] font-bold text-[#8a948b]">오답 횟수 기준</span>
                      </div>
                      {activeInsight.mostWrongQuestions.length === 0 ? (
                        <p className="mt-4 rounded-2xl bg-[#f6f7f6] p-4 text-center text-xs font-bold text-[#8a948b]">
                          아직 누적된 오답 문항이 없습니다.
                        </p>
                      ) : (
                        <div className="mt-3 grid gap-2">
                          {activeInsight.mostWrongQuestions.map((question) => (
                            <div key={question.questionNumber} className="rounded-2xl border border-[#edf0ec] bg-[#fbfcfa] p-3">
                              <div className="flex items-start justify-between gap-3">
                                <div className="min-w-0">
                                  <p className="text-sm font-black text-[#1f2a23]">
                                    {question.unitName ? `${question.unitName} · ` : ""}{question.displayNumber}번
                                  </p>
                                  <p className="mt-1 text-xs font-bold text-[#8a948b]">
                                    최근 선택 {question.latestSelectedAnswer} · 정답 {question.correctAnswer || "-"}
                                  </p>
                                </div>
                                <span className="shrink-0 rounded-full bg-[#fff1f0] px-2.5 py-1 text-[11px] font-black text-[#c24132]">
                                  오답 {question.wrongCount}
                                </span>
                              </div>
                              {question.topWrongAnswers.length > 0 && (
                                <div className="mt-2 flex flex-wrap gap-1.5">
                                  {question.topWrongAnswers.map((answer) => (
                                    <span key={`${question.questionNumber}-${answer.answer}`} className="rounded-full border border-[#f5c2bc] bg-white px-2 py-0.5 text-[10px] font-black text-[#a8201a]">
                                      {answer.answer} {answer.count}회
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </section>

                    <section className="rounded-2xl border border-[#e6ebe6] bg-white p-4">
                      <div className="flex items-center justify-between gap-3">
                        <h3 className="text-sm font-black text-[#1f2a23]">단원별 정확도</h3>
                        <span className="text-[11px] font-bold text-[#8a948b]">시도 기준</span>
                      </div>
                      {activeInsight.unitAccuracy.length === 0 ? (
                        <p className="mt-4 rounded-2xl bg-[#f6f7f6] p-4 text-center text-xs font-bold text-[#8a948b]">
                          단원별 시도 기록이 없습니다.
                        </p>
                      ) : (
                        <div className="mt-3 grid gap-3">
                          {activeInsight.unitAccuracy.map((unit) => (
                            <div key={unit.name}>
                              <div className="flex items-center justify-between gap-3">
                                <span className="truncate text-xs font-black text-[#1f2a23]">{unit.name}</span>
                                <span className="shrink-0 text-xs font-black text-[#214832]">{unit.accuracy}%</span>
                              </div>
                              <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-[#e5e9e2]">
                                <div className="h-full rounded-full bg-[#214832]" style={{ width: `${unit.accuracy}%` }} />
                              </div>
                              <p className="mt-1 text-[10px] font-bold text-[#8a948b]">
                                {unit.correct}/{unit.attempts} 시도 · 전체 {unit.total}문항
                              </p>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>
                  </div>

                  <section className="rounded-2xl border border-[#e6ebe6] bg-[#fbfcfa] p-4">
                    <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                      <h3 className="text-sm font-black text-[#1f2a23]">최근 시도</h3>
                      <p className="text-[11px] font-bold text-[#8a948b]">
                        평균 오답 시도 {activeInsight.averageWrongAttempts} · 객관식 {activeInsight.choiceAccuracy}% · 주관식 {activeInsight.shortAccuracy}%
                      </p>
                    </div>
                    {activeInsight.recentAttempts.length === 0 ? (
                      <p className="mt-3 text-xs font-bold text-[#8a948b]">채점 기록이 쌓이면 최근 시도가 표시됩니다.</p>
                    ) : (
                      <div className="mt-3 grid gap-2 sm:grid-cols-2">
                        {activeInsight.recentAttempts.map((attempt, index) => (
                          <div key={`${attempt.questionNumber}-${attempt.createdAt}-${index}`} className="flex items-center justify-between gap-2 rounded-2xl bg-white px-3 py-2">
                            <div className="min-w-0">
                              <p className="truncate text-xs font-black text-[#1f2a23]">
                                {attempt.unitName ? `${attempt.unitName} · ` : ""}{attempt.displayNumber}번
                              </p>
                              <p className="mt-0.5 truncate text-[11px] font-bold text-[#8a948b]">
                                선택 {attempt.selectedAnswer} · 정답 {attempt.correctAnswer}
                              </p>
                            </div>
                            <div className="shrink-0 text-right">
                              <p className={`text-xs font-black ${attempt.isCorrect ? "text-[#214832]" : "text-[#c24132]"}`}>
                                {attempt.isCorrect ? "정답" : "오답"}
                              </p>
                              <p className="mt-0.5 text-[10px] font-bold text-[#8a948b]">{formatAttemptDate(attempt.createdAt)}</p>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>

                  <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
                    <button
                      type="button"
                      onClick={() => router.push(`/grading/${activeInsight.sheetId}?mode=${getRouteMode(activeInsight.purpose as SheetPurpose)}`)}
                      className="h-12 rounded-2xl border border-[#214832] bg-[#214832] px-4 text-sm font-black text-white"
                    >
                      이 문제집 풀러가기
                    </button>
                    <button
                      type="button"
                      onClick={closeInsightDialog}
                      className="h-12 rounded-2xl border border-[#cfd8d0] bg-white px-4 text-sm font-black text-[#566158]"
                    >
                      닫기
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
