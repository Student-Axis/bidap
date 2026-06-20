"use client";

export const dynamic = "force-dynamic";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { onAuthStateChanged, User } from "firebase/auth";
import { auth } from "@/lib/firebase";
import { getAdminLearningAnalytics, getAdminStatus } from "@/app/actions";
import BidapSkeleton from "@/components/BidapSkeleton";

type WrongChoice = {
  answer: string;
  count: number;
};

type WrongQuestion = {
  questionNumber: number;
  correctAnswer: string;
  wrong: number;
  total: number;
  wrongChoices: WrongChoice[];
};

type SheetStat = {
  sheetId: number;
  title: string;
  pageLabel?: string | null;
  purpose: string;
  ownerEmail?: string | null;
  answerCount: number;
  participantCount: number;
  gradedCount: number;
  totalAnswered: number;
  correctCount: number;
  wrongCount: number;
  progressRate: number;
  answerRate: number;
  topWrongQuestions: WrongQuestion[];
};

type RecentWrongAttempt = {
  id: number;
  sheetId: number;
  sheetTitle: string;
  pageLabel?: string | null;
  questionNumber: number;
  selectedAnswer: string;
  correctAnswer: string;
  mode: string;
  createdAt: string;
  userEmail?: string | null;
};

type Analytics = {
  canViewAccuracy: boolean;
  totals: {
    userCount: number;
    sheetCount: number;
    progressCount: number;
    attemptCount: number;
    wrongAttemptCount: number;
  };
  sheets: SheetStat[];
  recentWrongAttempts: RecentWrongAttempt[];
};

function getPurposeLabel(purpose?: string) {
  if (purpose === "mock") return "모의고사";
  if (purpose === "exam") return "시험지";
  return "문제집";
}

function getModeLabel(mode?: string) {
  if (mode === "mock") return "모의고사";
  if (mode === "exam") return "시험지";
  if (mode === "room_exam") return "같이 시험";
  return "문제집";
}

export default function AdminAnalyticsPage() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [loading, setLoading] = useState(true);
  const [analytics, setAnalytics] = useState<Analytics | null>(null);
  const [expandedSheetIds, setExpandedSheetIds] = useState<number[]>([]);

  const loadAnalytics = useCallback(async (email: string | null | undefined) => {
    setLoading(true);
    try {
      const status = await getAdminStatus(email ?? null);
      setIsAdmin(status.isAdmin);
      const data = await getAdminLearningAnalytics(email ?? null);
      setAnalytics(data as Analytics);
      setExpandedSheetIds([]);
    } catch (error) {
      console.error(error);
      setIsAdmin(false);
      setAnalytics(null);
      setExpandedSheetIds([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      if (!currentUser) {
        router.push("/login");
        return;
      }
      void loadAnalytics(currentUser.email);
    });

    return () => unsubscribe();
  }, [loadAnalytics, router]);

  const toggleSheetDetail = (sheetId: number) => {
    setExpandedSheetIds((current) =>
      current.includes(sheetId) ? current.filter((id) => id !== sheetId) : [...current, sheetId],
    );
  };

  if (loading) {
    return <BidapSkeleton variant="stats" rows={6} fullScreen />;
  }

  return (
    <main className="min-h-screen bg-[#f7f8f4] pb-[calc(92px+env(safe-area-inset-bottom))] text-[#17201b] sm:pb-0">
      <header className="border-b border-[#d9ded4] bg-white">
        <div className="mx-auto flex max-w-7xl flex-col gap-3 px-3 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
          <div className="min-w-0">
            <h1 className="text-xl font-black sm:text-lg">학습 통계</h1>
            <p className="mt-0.5 truncate text-xs font-semibold text-[#667067]">
              {isAdmin ? "관리자 분석 모드" : "진행률 공개 모드"} · {user?.email || "익명 사용자"}
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:flex sm:shrink-0">
            <button
              type="button"
              onClick={() => void loadAnalytics(user?.email)}
              className="h-11 border border-[#214832] bg-[#eef6e9] px-3 text-sm font-black text-[#214832] hover:bg-[#dff3e2] sm:h-10 sm:text-xs"
            >
              새로고침
            </button>
            <button
              type="button"
              onClick={() => router.push(isAdmin ? "/admin" : "/")}
              className="h-11 border border-[#cfd7cc] bg-white px-3 text-sm font-bold text-[#566158] hover:bg-[#f1f4ef] sm:h-10 sm:text-xs"
            >
              {isAdmin ? "관리자" : "대시보드"}
            </button>
          </div>
        </div>
      </header>

      <section className="mx-auto grid max-w-7xl gap-3 px-3 py-3 sm:px-5 sm:py-4">
        {!isAdmin && (
          <section className="border border-[#cfd7cc] bg-[#eef6e9] p-3 text-xs font-bold leading-5 text-[#214832] sm:p-4">
            진행률은 모든 로그인 사용자가 볼 수 있습니다. 정답률, 오답 문항, 최근 오답 선택은 관리자에게만 표시됩니다.
          </section>
        )}

        <div className="grid grid-cols-2 gap-2 min-[430px]:grid-cols-3 md:grid-cols-5">
          {[
            ["정답지", analytics?.totals.sheetCount ?? 0],
            ["풀이 기록", analytics?.totals.progressCount ?? 0],
            ["전체 응답", analytics?.sheets.reduce((sum, sheet) => sum + sheet.totalAnswered, 0) ?? 0],
            ...(isAdmin
              ? [
                  ["사용자", analytics?.totals.userCount ?? 0],
                  ["오답 시도", analytics?.totals.wrongAttemptCount ?? 0],
                ]
              : [["참여 문제", analytics?.sheets.length ?? 0]]),
          ].map(([label, value]) => (
            <div key={label} className="min-h-24 border border-[#cfd7cc] bg-white p-3 shadow-xs sm:min-h-0 sm:p-4">
              <span className="block text-[11px] font-black text-[#667067]">{label}</span>
              <strong className="mt-2 block text-3xl font-black sm:text-2xl">{value}</strong>
            </div>
          ))}
        </div>

        <section className="border border-[#cfd7cc] bg-white p-3 shadow-xs sm:p-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-black">{isAdmin ? "정답지별 정답률" : "정답지별 진행률"}</h2>
              <p className="mt-1 text-xs font-semibold leading-5 text-[#667067]">
                {isAdmin
                  ? "저장된 풀이 기록 기준으로 정답률과 많이 틀린 문항을 계산합니다."
                  : "저장된 풀이 기록 기준으로 풀이 진행률만 계산합니다."}
              </p>
            </div>
            <span className="shrink-0 border border-[#214832] bg-[#eef6e9] px-2 py-1 text-xs font-black text-[#214832]">
              {analytics?.sheets.length ?? 0}
            </span>
          </div>

          <div className="mt-4 grid gap-3 lg:grid-cols-2">
            {(analytics?.sheets ?? []).length === 0 ? (
              <p className="border border-dashed border-[#cfd7cc] bg-[#fbfcfa] p-5 text-center text-xs font-bold text-[#667067] lg:col-span-2">
                아직 분석할 풀이 기록이 없습니다.
              </p>
            ) : (
              analytics?.sheets.map((sheet) => {
                const isExpanded = expandedSheetIds.includes(sheet.sheetId);
                return (
                  <article key={sheet.sheetId} className="border border-[#dfe4dc] bg-[#fbfcfa] p-3">
                    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
                      <div className="min-w-0">
                        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                          <h3 className="truncate text-sm font-black text-[#101612]">{sheet.title}</h3>
                          <span className="border border-[#cfd7cc] bg-white px-1.5 py-0.5 text-[10px] font-black text-[#566158]">
                            {getPurposeLabel(sheet.purpose)}
                          </span>
                        </div>
                        <p className="mt-1 break-words text-xs font-semibold leading-5 text-[#667067]">
                          {sheet.pageLabel || "과목 미입력"} · 소유자 {sheet.ownerEmail || "익명"}
                        </p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="text-xl font-black text-[#214832]">
                          {isAdmin ? sheet.answerRate : sheet.progressRate}%
                        </p>
                        <p className="text-[10px] font-bold text-[#667067]">{isAdmin ? "정답률" : "진행률"}</p>
                      </div>
                    </div>

                    <div className="mt-3 grid grid-cols-2 gap-2 text-center sm:grid-cols-4">
                      <div className="border border-[#dfe4dc] bg-white p-2">
                        <p className="text-sm font-black">{sheet.participantCount}</p>
                        <p className="mt-0.5 text-[10px] font-bold text-[#667067]">풀이자</p>
                      </div>
                      <div className="border border-[#dfe4dc] bg-white p-2">
                        <p className="text-sm font-black">{sheet.totalAnswered}</p>
                        <p className="mt-0.5 text-[10px] font-bold text-[#667067]">응답</p>
                      </div>
                      <div className="border border-[#dfe4dc] bg-white p-2">
                        <p className="text-sm font-black text-emerald-700">{isAdmin ? sheet.correctCount : sheet.answerCount}</p>
                        <p className="mt-0.5 text-[10px] font-bold text-[#667067]">{isAdmin ? "정답" : "문항"}</p>
                      </div>
                      <div className="border border-[#dfe4dc] bg-white p-2">
                        <p className={`text-sm font-black ${isAdmin ? "text-rose-600" : "text-[#214832]"}`}>
                          {isAdmin ? sheet.wrongCount : sheet.progressRate}%
                        </p>
                        <p className="mt-0.5 text-[10px] font-bold text-[#667067]">{isAdmin ? "오답" : "진행"}</p>
                      </div>
                    </div>

                    <div className="mt-3 h-2 overflow-hidden bg-[#e5e9e2]">
                      <div className="h-full bg-[#214832]" style={{ width: `${isAdmin ? sheet.answerRate : sheet.progressRate}%` }} />
                    </div>

                    {isAdmin && (
                      <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                      <p className="text-xs font-bold text-[#667067]">
                        많이 틀린 문항 {sheet.topWrongQuestions.length}개
                      </p>
                      <button
                        type="button"
                        onClick={() => toggleSheetDetail(sheet.sheetId)}
                        className="h-11 w-full border border-[#214832] bg-white px-3 text-sm font-black text-[#214832] hover:bg-[#eef6e9] sm:h-9 sm:w-auto sm:text-xs"
                      >
                        {isExpanded ? "접기" : "자세히 보기"}
                      </button>
                      </div>
                    )}

                    {isAdmin && isExpanded && (
                      <div className="mt-3 border-t border-[#dfe4dc] pt-3">
                        <p className="text-xs font-black text-[#566158]">많이 틀린 문항</p>
                        {sheet.topWrongQuestions.length === 0 ? (
                          <p className="mt-2 text-xs font-bold text-[#8a948c]">기록된 오답 문항이 없습니다.</p>
                        ) : (
                          <div className="mt-2 grid gap-2">
                            {sheet.topWrongQuestions.map((question) => (
                              <div key={question.questionNumber} className="border border-[#dfe4dc] bg-white p-2">
                                <div className="flex items-center justify-between gap-2">
                                  <p className="text-xs font-black text-[#101612]">{question.questionNumber}번</p>
                                  <p className="text-[11px] font-bold text-rose-600">
                                    오답 {question.wrong} / 응답 {question.total}
                                  </p>
                                </div>
                                <p className="mt-1 break-words text-[11px] font-semibold leading-5 text-[#667067]">
                                  정답 {question.correctAnswer} · 오답 선택{" "}
                                  {question.wrongChoices.map((choice) => `${choice.answer}(${choice.count})`).join(", ")}
                                </p>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </article>
                );
              })
            )}
          </div>
        </section>

        {isAdmin && (
          <section className="border border-[#cfd7cc] bg-white p-3 shadow-xs sm:p-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-black">최근 오답 선택</h2>
              <p className="mt-1 text-xs font-semibold leading-5 text-[#667067]">문제집에서 채점 버튼을 눌렀을 때 남은 오답 기록입니다.</p>
            </div>
            <span className="shrink-0 border border-[#214832] bg-[#eef6e9] px-2 py-1 text-xs font-black text-[#214832]">
              {analytics?.recentWrongAttempts.length ?? 0}
            </span>
          </div>

          <div className="mt-4 divide-y divide-[#edf0ec] border border-[#dfe4dc]">
            {(analytics?.recentWrongAttempts ?? []).length === 0 ? (
              <p className="p-5 text-center text-xs font-bold text-[#667067]">최근 오답 기록이 없습니다.</p>
            ) : (
              analytics?.recentWrongAttempts.map((attempt) => (
                <div key={attempt.id} className="grid gap-3 bg-white p-3 sm:grid-cols-[1fr_auto] sm:items-center">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-black text-[#101612]">
                      {attempt.sheetTitle} · {attempt.questionNumber}번
                    </p>
                    <p className="mt-1 break-words text-xs font-semibold leading-5 text-[#667067]">
                      {attempt.pageLabel || "과목 미입력"} · {getModeLabel(attempt.mode)} · 사용자 {attempt.userEmail || "익명 사용자"}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs font-black sm:justify-end">
                    <span className="border border-rose-200 bg-rose-50 px-2 py-1 text-rose-700">
                      선택 {attempt.selectedAnswer}
                    </span>
                    <span className="border border-emerald-200 bg-emerald-50 px-2 py-1 text-emerald-700">
                      정답 {attempt.correctAnswer}
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>
          </section>
        )}
      </section>
    </main>
  );
}
