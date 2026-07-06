"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { onAuthStateChanged, User } from "firebase/auth";
import { auth } from "@/lib/firebase";
import { getUserLearningInsights, getUserSubjectLearningInsights } from "@/app/actions";
import BidapSkeleton from "@/components/BidapSkeleton";

type SheetPurpose = "workbook" | "exam" | "mock";

type LearningInsight = {
  purpose: SheetPurpose;
  sheetCount: number;
  questionCount: number;
  attemptCount: number;
  correctAttemptCount: number;
  wrongAttemptCount: number;
  overallAccuracy: number;
  choiceAccuracy: number;
  shortAccuracy: number;
  abandonRate: number;
  recoveryRate: number;
  averageWrongAttempts: number;
  maxCorrectStreak: number;
  unitAccuracy: Array<{ name: string; accuracy: number; correct: number; attempts: number }>;
};

type SubjectLearningInsight = {
  subject: string;
  sheetCount: number;
  questionCount: number;
  attemptCount: number;
  attemptedQuestionCount: number;
  correctAttemptCount: number;
  wrongAttemptCount: number;
  wrongQuestionCount: number;
  recoveredQuestionCount: number;
  overallAccuracy: number;
  choiceAccuracy: number;
  shortAccuracy: number;
  recoveryRate: number;
  averageWrongAttempts: number;
  maxCorrectStreak: number;
  purposeBreakdown: Array<{ purpose: SheetPurpose; count: number }>;
  weakUnits: Array<{ name: string; accuracy: number; correct: number; attempts: number }>;
};

const PURPOSES: Array<{ key: SheetPurpose; label: string; hint: string }> = [
  { key: "workbook", label: "문제집", hint: "일반 문제집 풀이 기준" },
  { key: "exam", label: "시험", hint: "시험지 채점 기준" },
  { key: "mock", label: "모고", hint: "모의고사 풀이 기준" },
];

function getPurposeLabel(purpose: SheetPurpose) {
  if (purpose === "mock") return "모고";
  if (purpose === "exam") return "시험";
  return "문제집";
}

function getEmptyInsight(purpose: SheetPurpose): LearningInsight {
  return {
    purpose,
    sheetCount: 0,
    questionCount: 0,
    attemptCount: 0,
    correctAttemptCount: 0,
    wrongAttemptCount: 0,
    overallAccuracy: 0,
    choiceAccuracy: 0,
    shortAccuracy: 0,
    abandonRate: 0,
    recoveryRate: 0,
    averageWrongAttempts: 0,
    maxCorrectStreak: 0,
    unitAccuracy: [],
  };
}

export default function InsightsPage() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [insights, setInsights] = useState<LearningInsight[]>([]);
  const [subjectInsights, setSubjectInsights] = useState<SubjectLearningInsight[]>([]);
  const [activePurpose, setActivePurpose] = useState<SheetPurpose>("workbook");
  const [activeSubject, setActiveSubject] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadingData, setLoadingData] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const loadInsights = useCallback(async (currentUser: User, options?: { silent?: boolean }) => {
    const silent = Boolean(options?.silent);
    if (!silent) {
      setLoadingData(true);
    }

    try {
      const [rows, subjectRows] = await Promise.all([
        getUserLearningInsights(currentUser.uid),
        getUserSubjectLearningInsights(currentUser.uid),
      ]);
      const nextSubjectInsights = subjectRows as SubjectLearningInsight[];
      setInsights(rows as LearningInsight[]);
      setSubjectInsights(nextSubjectInsights);
      setActiveSubject((current) => {
        if (nextSubjectInsights.some((insight) => insight.subject === current)) {
          return current;
        }
        return nextSubjectInsights[0]?.subject ?? "";
      });
      setErrorMessage(null);
    } catch (error) {
      console.error(error);
      setErrorMessage(error instanceof Error ? error.message : "학습 인사이트를 불러오지 못했습니다.");
    } finally {
      if (!silent) {
        setLoadingData(false);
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

      setLoading(false);
      void loadInsights(currentUser);
    });

    return () => unsubscribe();
  }, [loadInsights, router]);

  useEffect(() => {
    if (!user) return;
    const timer = window.setInterval(() => {
      void loadInsights(user, { silent: true });
    }, 60 * 1000);

    return () => window.clearInterval(timer);
  }, [loadInsights, user]);

  const activeInsight = useMemo(
    () => insights.find((insight) => insight.purpose === activePurpose) ?? getEmptyInsight(activePurpose),
    [activePurpose, insights],
  );

  const activeSubjectInsight = useMemo(
    () => subjectInsights.find((insight) => insight.subject === activeSubject) ?? subjectInsights[0] ?? null,
    [activeSubject, subjectInsights],
  );

  const totalSummary = useMemo(() => {
    return PURPOSES.reduce(
      (acc, item) => {
        const insight = insights.find((row) => row.purpose === item.key) ?? getEmptyInsight(item.key);
        acc.sheetCount += insight.sheetCount;
        acc.questionCount += insight.questionCount;
        acc.attemptCount += insight.attemptCount;
        acc.correctAttemptCount += insight.correctAttemptCount;
        return acc;
      },
      { sheetCount: 0, questionCount: 0, attemptCount: 0, correctAttemptCount: 0 },
    );
  }, [insights]);

  const totalAccuracy =
    totalSummary.attemptCount > 0
      ? Math.round((totalSummary.correctAttemptCount / totalSummary.attemptCount) * 100)
      : 0;

  if (loading) {
    return <BidapSkeleton variant="stats" fullScreen />;
  }

  return (
    <main className="min-h-screen bg-[#f1f2ec] px-3 py-4 text-[#17201b] sm:px-5 lg:px-8">
      <div className="mx-auto w-full max-w-7xl">
        <div className="mb-4 flex flex-col gap-3 border border-[#dfe7de] bg-white p-4 shadow-xs sm:flex-row sm:items-center sm:justify-between lg:rounded-[18px] lg:p-6">
          <div>
            <p className="text-[11px] font-black uppercase tracking-[0.16em] text-[#2d6a46]">Insight</p>
            <h1 className="mt-1 text-2xl font-black text-[#101612] sm:text-3xl">학습 인사이트</h1>
            <p className="mt-1 text-sm font-bold text-[#667067]">문제집, 시험, 모고별 풀이 통계를 한 번에 확인합니다.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => router.push("/")}
              className="h-11 border border-[#cfd7cc] bg-white px-4 text-sm font-black text-[#566158] hover:bg-[#f8fafc]"
            >
              대시보드
            </button>
            <button
              type="button"
              onClick={() => user && void loadInsights(user)}
              disabled={loadingData}
              className="h-11 border border-[#214832] bg-[#214832] px-4 text-sm font-black text-white disabled:cursor-wait disabled:opacity-50"
            >
              {loadingData ? "새로고침 중" : "새로고침"}
            </button>
          </div>
        </div>

        {errorMessage && (
          <div className="mb-4 border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-bold text-rose-700">
            {errorMessage}
          </div>
        )}

        <section className="mb-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {[
            ["전체 정확도", `${totalAccuracy}%`, `${totalSummary.correctAttemptCount}/${totalSummary.attemptCount} 시도`],
            ["저장 정답지", `${totalSummary.sheetCount}`, "전체 유형 합계"],
            ["전체 문항", `${totalSummary.questionCount}`, "보유 문항 기준"],
            ["현재 유형", getPurposeLabel(activePurpose), "아래 카드 기준"],
          ].map(([label, value, hint]) => (
            <div key={label} className="border border-[#e1e7df] bg-white p-4 shadow-xs lg:rounded-[14px]">
              <p className="text-[11px] font-black text-[#667067]">{label}</p>
              <p className="mt-1 text-2xl font-black text-[#214832]">{value}</p>
              <p className="mt-1 text-xs font-bold text-[#8a948c]">{hint}</p>
            </div>
          ))}
        </section>

        <section className="mb-4 border border-[#dfe7de] bg-white p-4 shadow-xs lg:rounded-[18px] lg:p-6">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <p className="text-[11px] font-black uppercase tracking-[0.16em] text-[#2d6a46]">Subject</p>
              <h2 className="mt-1 text-xl font-black text-[#101612]">과목별 인사이트</h2>
              <p className="mt-1 text-sm font-bold text-[#667067]">과목명 기준으로 풀이 정확도와 취약 단원을 확인합니다.</p>
            </div>
            <p className="text-xs font-black text-[#8a948c]">{subjectInsights.length}개 과목</p>
          </div>

          {subjectInsights.length === 0 ? (
            <div className="mt-4 border border-dashed border-[#ccd7cb] bg-[#fbfcfa] p-5 text-sm font-bold text-[#667067]">
              아직 과목별로 집계할 풀이 기록이 없습니다.
            </div>
          ) : (
            <>
              <div className="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
                {subjectInsights.map((insight) => {
                  const selected = activeSubjectInsight?.subject === insight.subject;
                  return (
                    <button
                      key={insight.subject}
                      type="button"
                      onClick={() => setActiveSubject(insight.subject)}
                      className={`border p-4 text-left transition ${
                        selected
                          ? "border-[#214832] bg-[#214832] text-white"
                          : "border-[#dfe4dc] bg-[#fbfcfa] text-[#17201b] hover:bg-[#f4f8f3]"
                      }`}
                    >
                      <p className="truncate text-sm font-black">{insight.subject}</p>
                      <p className={`mt-1 text-xs font-bold ${selected ? "text-white/75" : "text-[#667067]"}`}>
                        {insight.sheetCount}개 정답지 · {insight.questionCount}문항
                      </p>
                      <p className="mt-3 text-2xl font-black">{insight.overallAccuracy}%</p>
                      <p className={`text-xs font-bold ${selected ? "text-white/75" : "text-[#8a948c]"}`}>
                        {insight.correctAttemptCount}/{insight.attemptCount} 시도
                      </p>
                    </button>
                  );
                })}
              </div>

              {activeSubjectInsight && (
                <div className="mt-5 border border-[#214832] bg-[#17201b] p-4 text-white shadow-sm lg:rounded-[18px] lg:p-5">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <p className="text-[11px] font-black uppercase tracking-[0.16em] text-[#9ac9a8]">Insight Dialog</p>
                      <h3 className="mt-1 truncate text-2xl font-black">{activeSubjectInsight.subject}</h3>
                      <p className="mt-1 text-sm font-bold text-white/70">
                        {activeSubjectInsight.sheetCount}개 정답지 · {activeSubjectInsight.attemptedQuestionCount}개 문항 풀이 · {activeSubjectInsight.wrongAttemptCount}개 오답 시도
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {activeSubjectInsight.purposeBreakdown.map((item) => (
                        <span key={item.purpose} className="border border-white/20 bg-white/10 px-2.5 py-1 text-xs font-black text-white/80">
                          {getPurposeLabel(item.purpose)} {item.count}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="mt-5 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
                    {[
                      ["전체 정확도", `${activeSubjectInsight.overallAccuracy}%`, `${activeSubjectInsight.correctAttemptCount}/${activeSubjectInsight.attemptCount} 시도`],
                      ["객관식/주관식", `${activeSubjectInsight.choiceAccuracy}% / ${activeSubjectInsight.shortAccuracy}%`, "문항 유형별"],
                      ["오답 복구율", `${activeSubjectInsight.recoveryRate}%`, `${activeSubjectInsight.recoveredQuestionCount}/${activeSubjectInsight.wrongQuestionCount} 문항`],
                      ["평균 오답 시도", `${activeSubjectInsight.averageWrongAttempts}`, "오답 문항당"],
                      ["최대 연속 정답", `${activeSubjectInsight.maxCorrectStreak}`, "연속 맞춘 시도"],
                      ["풀이 문항", `${activeSubjectInsight.attemptedQuestionCount}`, `${activeSubjectInsight.questionCount}문항 중`],
                    ].map(([label, value, hint]) => (
                      <div key={label} className="border border-white/10 bg-white/10 p-3">
                        <p className="text-[11px] font-black text-white/55">{label}</p>
                        <p className="mt-1 text-xl font-black text-white">{value}</p>
                        <p className="mt-1 truncate text-xs font-bold text-white/55">{hint}</p>
                      </div>
                    ))}
                  </div>

                  <div className="mt-5 border border-white/10 bg-white/10 p-4">
                    <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                      <p className="text-base font-black text-white">취약 단원</p>
                      <p className="text-xs font-bold text-white/55">정확도가 낮은 순서</p>
                    </div>
                    {activeSubjectInsight.weakUnits.length === 0 ? (
                      <p className="mt-4 text-sm font-bold text-white/60">아직 단원별 시도 기록이 없습니다.</p>
                    ) : (
                      <div className="mt-4 grid gap-3">
                        {activeSubjectInsight.weakUnits.map((unit) => (
                          <div key={unit.name} className="grid grid-cols-[minmax(0,1fr)_56px] items-center gap-3">
                            <div className="min-w-0">
                              <div className="flex items-center justify-between gap-3">
                                <span className="truncate text-sm font-black text-white">{unit.name}</span>
                                <span className="shrink-0 text-xs font-bold text-white/60">{unit.correct}/{unit.attempts}</span>
                              </div>
                              <div className="mt-2 h-3 overflow-hidden bg-white/15">
                                <div className="h-full bg-[#f4b24b]" style={{ width: `${unit.accuracy}%` }} />
                              </div>
                            </div>
                            <p className="text-right text-sm font-black text-[#f7c66d]">{unit.accuracy}%</p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </section>

        <section className="border border-[#dfe7de] bg-white p-4 shadow-xs lg:rounded-[18px] lg:p-6">
          <div className="grid gap-2 sm:grid-cols-3">
            {PURPOSES.map((purpose) => {
              const insight = insights.find((row) => row.purpose === purpose.key) ?? getEmptyInsight(purpose.key);
              const selected = activePurpose === purpose.key;
              return (
                <button
                  key={purpose.key}
                  type="button"
                  onClick={() => setActivePurpose(purpose.key)}
                  className={`border p-4 text-left transition ${
                    selected
                      ? "border-[#214832] bg-[#214832] text-white"
                      : "border-[#dfe4dc] bg-[#fbfcfa] text-[#17201b] hover:bg-[#f4f8f3]"
                  }`}
                >
                  <p className="text-sm font-black">{purpose.label}</p>
                  <p className={`mt-1 text-xs font-bold ${selected ? "text-white/75" : "text-[#667067]"}`}>{purpose.hint}</p>
                  <p className="mt-3 text-2xl font-black">{insight.overallAccuracy}%</p>
                  <p className={`text-xs font-bold ${selected ? "text-white/75" : "text-[#8a948c]"}`}>
                    {insight.correctAttemptCount}/{insight.attemptCount} 시도
                  </p>
                </button>
              );
            })}
          </div>

          <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[
              ["전체 정확도", `${activeInsight.overallAccuracy}%`, `${activeInsight.correctAttemptCount}/${activeInsight.attemptCount} 시도`],
              ["객관식 정확도", `${activeInsight.choiceAccuracy}%`, "객관식 시도 기준"],
              ["주관식 정확도", `${activeInsight.shortAccuracy}%`, "주관식 시도 기준"],
              ["오답 복구율", `${activeInsight.recoveryRate}%`, `포기율 ${activeInsight.abandonRate}%`],
              ["평균 오답 시도", `${activeInsight.averageWrongAttempts}`, "오답 문항당"],
              ["최대 연속 정답", `${activeInsight.maxCorrectStreak}`, "연속 맞춘 시도"],
              ["정답지/문항", `${activeInsight.sheetCount}/${activeInsight.questionCount}`, "보유 기준"],
              ["오답 시도", `${activeInsight.wrongAttemptCount}`, "누적 오답"],
            ].map(([label, value, hint]) => (
              <div key={label} className="border border-[#e1e7df] bg-[#fbfcfa] p-4">
                <p className="text-[11px] font-black text-[#667067]">{label}</p>
                <p className="mt-1 text-2xl font-black text-[#214832]">{value}</p>
                <p className="mt-1 truncate text-xs font-bold text-[#8a948c]">{hint}</p>
              </div>
            ))}
          </div>

          <div className="mt-5 border border-[#edf0ec] bg-[#fbfcfa] p-4">
            <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-base font-black text-[#101612]">단원별 정확도</p>
              <p className="text-xs font-bold text-[#667067]">{getPurposeLabel(activePurpose)} 기준</p>
            </div>
            {activeInsight.unitAccuracy.length === 0 ? (
              <p className="mt-4 text-sm font-bold text-[#8a948c]">아직 단원별 시도 기록이 없습니다.</p>
            ) : (
              <div className="mt-4 grid gap-3">
                {activeInsight.unitAccuracy.map((unit) => (
                  <div key={unit.name} className="grid grid-cols-[minmax(0,1fr)_56px] items-center gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center justify-between gap-3">
                        <span className="truncate text-sm font-black text-[#17201b]">{unit.name}</span>
                        <span className="shrink-0 text-xs font-bold text-[#667067]">{unit.correct}/{unit.attempts}</span>
                      </div>
                      <div className="mt-2 h-3 overflow-hidden bg-[#e5e9e2]">
                        <div className="h-full bg-[#214832]" style={{ width: `${unit.accuracy}%` }} />
                      </div>
                    </div>
                    <p className="text-right text-sm font-black text-[#214832]">{unit.accuracy}%</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>
    </main>
  );
}
