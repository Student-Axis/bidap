"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useParams } from "next/navigation";
import { auth } from "@/lib/firebase";
import { onAuthStateChanged, User } from "firebase/auth";
import { getUserSheets, saveUserProgress, getUserProgress } from "@/app/actions";
import OmrLayout from "@/components/OmrLayout";

type ExtractedAnswer = {
  number: number;
  answer: string;
  kind: "choice" | "short";
  confidence: number;
  column: number;
};

type ScanResult = {
  id?: number;
  title: string;
  pageLabel: string;
  columns: number;
  answers: ExtractedAnswer[];
  warnings: string[];
  ocrText?: string;
};

type StudyMode = "workbook" | "exam";

// 피로도가 가장 낮은 모노크롬 차콜 블랙 테마로 고정
const BLACK_OMR_THEME = {
  primary: "border-[#1e293b] text-[#1e293b]",
  fillBg: "bg-[#1e293b]",
  accentBg: "bg-[#f8fafc]",
  solidText: "text-[#1e293b]",
  cellBorder: "border-[#cbd5e1]"
};

const EMPTY_ANSWERS: ExtractedAnswer[] = [];

function getInitialStudyMode(): StudyMode {
  if (typeof window === "undefined") {
    return "exam";
  }

  const mode = new URLSearchParams(window.location.search).get("mode");
  return mode === "workbook" || mode === "exam" ? mode : "exam";
}

export default function GradingPage() {
  const router = useRouter();
  const params = useParams();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  const [activeSheet, setActiveSheet] = useState<ScanResult | null>(null);
  const [userAnswers, setUserAnswers] = useState<Record<string | number, string>>({});
  const [isGraded, setIsGraded] = useState(false);
  const [studyMode, setStudyMode] = useState<StudyMode>(getInitialStudyMode);
  const [workbookIndex, setWorkbookIndex] = useState(0);
  const [workbookSubmitted, setWorkbookSubmitted] = useState<Record<string | number, boolean>>({});

  // OMR 기재용 메타 정보
  const [examineeTitle, setExamineeTitle] = useState("");
  const [examineeSubject, setExamineeSubject] = useState("");
  const [period, setPeriod] = useState("1");

  const fetchSheetWorkspace = useCallback(async (uid: string, sheetId: number) => {
    try {
      const allSheets = await getUserSheets(uid);
      const target = allSheets.find((s) => s.id === sheetId);
      if (!target) {
        alert("일치하는 정답지 정보가 없습니다.");
        router.push("/");
        return;
      }
      setActiveSheet(target as ScanResult);
      setExamineeTitle(target.title);
      setExamineeSubject(target.pageLabel);

      const progress = await getUserProgress(uid, sheetId);
      if (progress) {
        setUserAnswers(progress.userAnswers ?? {});
        setIsGraded(progress.isGraded ?? false);
        const submitted: Record<string | number, boolean> = {};
        target.answers.forEach((ans: ExtractedAnswer) => {
          if ((progress.userAnswers?.[ans.number] ?? "").trim() !== "") {
            submitted[ans.number] = true;
          }
        });
        setWorkbookSubmitted(submitted);
      } else {
        const clean: Record<string | number, string> = {};
        target.answers.forEach((ans: ExtractedAnswer) => {
          clean[ans.number] = "";
        });
        setUserAnswers(clean);
        setWorkbookSubmitted({});
      }
    } catch (e) {
      console.error(e);
    }
  }, [router]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      if (!currentUser) {
        router.push("/login");
      } else {
        setUser(currentUser);
        setLoading(false);
        if (params?.id) {
          await fetchSheetWorkspace(currentUser.uid, Number(params.id));
        }
      }
    });
    return () => unsubscribe();
  }, [router, params, fetchSheetWorkspace]);

  const syncProgress = async (updated: Record<string | number, string>, forceGraded?: boolean) => {
    if (!user || !activeSheet?.id) return;
    try {
      await saveUserProgress(
        user.uid,
        activeSheet.id,
        updated,
        forceGraded !== undefined ? forceGraded : isGraded
      );
    } catch (e) {
      console.error(e);
    }
  };

  const answersList = activeSheet?.answers ?? EMPTY_ANSWERS;
  const gradingStats = useMemo(() => {
    if (answersList.length === 0) {
      return { correct: 0, incorrect: 0, total: 0, rate: 0, allCorrect: false };
    }

    let correct = 0;
    answersList.forEach((item) => {
      const uAns = (userAnswers[item.number] ?? "").trim();
      const cAns = item.answer.trim();
      if (uAns === cAns) correct++;
    });

    const incorrect = answersList.length - correct;
    return {
      correct,
      incorrect,
      total: answersList.length,
      rate: Math.round((correct / answersList.length) * 100),
      allCorrect: correct === answersList.length,
    };
  }, [answersList, userAnswers]);

  const workbookStats = useMemo(() => {
    let solved = 0;
    let correct = 0;

    answersList.forEach((item) => {
      const value = (userAnswers[item.number] ?? "").trim();
      if (value !== "") {
        solved += 1;
      }
      if (value !== "" && value === item.answer.trim()) {
        correct += 1;
      }
    });

    return {
      solved,
      correct,
      remaining: Math.max(0, answersList.length - correct),
      complete: answersList.length > 0 && correct === answersList.length,
    };
  }, [answersList, userAnswers]);

  const currentWorkbookItem = answersList[workbookIndex];
  const currentWorkbookValue = currentWorkbookItem
    ? userAnswers[currentWorkbookItem.number] ?? ""
    : "";
  const currentWorkbookSubmitted = currentWorkbookItem
    ? workbookSubmitted[currentWorkbookItem.number] ?? false
    : false;
  const currentWorkbookCorrect =
    currentWorkbookItem &&
    currentWorkbookValue.trim() !== "" &&
    currentWorkbookValue.trim() === currentWorkbookItem.answer.trim();

  const updateAnswer = (num: number, val: string) => {
    const next = { ...userAnswers, [num]: val };
    setUserAnswers(next);
    if (studyMode === "workbook") {
      setWorkbookSubmitted((prev) => ({ ...prev, [num]: false }));
    }
    void syncProgress(next, studyMode === "exam" ? isGraded : workbookStats.complete);
  };

  const submitWorkbookAnswer = () => {
    if (!currentWorkbookItem) return;
    if (!currentWorkbookValue.trim()) {
      alert("답을 먼저 입력해 주세요.");
      return;
    }

    const nextSubmitted = {
      ...workbookSubmitted,
      [currentWorkbookItem.number]: true,
    };
    setWorkbookSubmitted(nextSubmitted);
    const willComplete = answersList.every((item) => {
      const value = (userAnswers[item.number] ?? "").trim();
      return item.number === currentWorkbookItem.number
        ? currentWorkbookValue.trim() === item.answer.trim()
        : value !== "" && value === item.answer.trim();
    });
    void syncProgress(userAnswers, willComplete);
  };

  const moveWorkbook = (direction: -1 | 1) => {
    setWorkbookIndex((prev) => {
      const next = Math.min(Math.max(prev + direction, 0), answersList.length - 1);
      return next;
    });
  };

  const jumpToNextWorkbookTarget = () => {
    if (answersList.length === 0) return;
    const nextWrongOrEmpty = answersList.findIndex((item, index) => {
      if (index <= workbookIndex) return false;
      const value = (userAnswers[item.number] ?? "").trim();
      return value === "" || value !== item.answer.trim();
    });

    if (nextWrongOrEmpty >= 0) {
      setWorkbookIndex(nextWrongOrEmpty);
      return;
    }

    const firstWrongOrEmpty = answersList.findIndex((item) => {
      const value = (userAnswers[item.number] ?? "").trim();
      return value === "" || value !== item.answer.trim();
    });
    setWorkbookIndex(firstWrongOrEmpty >= 0 ? firstWrongOrEmpty : answersList.length - 1);
  };

  if (loading || !activeSheet) {
    return (
      <div className="min-h-screen bg-[#f7f8f4] flex items-center justify-center">
        <p className="text-sm font-semibold text-[#3d7655] animate-pulse">답안카드 템플릿 호출 중...</p>
      </div>
    );
  }

  return (
    <main className="min-h-screen bg-[#f1f2ec] p-4 lg:p-8 flex flex-col items-center">
      {/* 상단 가이드 제어 바 */}
      <div className="w-full max-w-7xl mb-4 bg-white border border-[#cfd7cc] p-4 flex flex-col sm:flex-row items-center justify-between gap-4 shadow-xs">
        <div>
          <span className="text-xs font-bold text-[#566158]">학습 과목명: {examineeSubject}</span>
          <h2 className="text-lg font-black text-[#101612]">{activeSheet.title} ({answersList.length}문항)</h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex border border-[#cfd7cc] bg-[#f8fafc] p-1">
            <button
              type="button"
              onClick={() => {
                setStudyMode("workbook");
                setIsGraded(false);
              }}
              className={`px-3 py-1.5 text-xs font-bold transition cursor-pointer ${
                studyMode === "workbook"
                  ? "bg-[#214832] text-white"
                  : "text-[#566158] hover:bg-white"
              }`}
            >
              문제집
            </button>
            <button
              type="button"
              onClick={() => setStudyMode("exam")}
              className={`px-3 py-1.5 text-xs font-bold transition cursor-pointer ${
                studyMode === "exam"
                  ? "bg-[#214832] text-white"
                  : "text-[#566158] hover:bg-white"
              }`}
            >
              시험지
            </button>
          </div>

          {studyMode === "exam" && !isGraded ? (
            <button
              onClick={() => {
                setIsGraded(true);
                void syncProgress(userAnswers, true);
              }}
              className="px-4 py-2 bg-[#214832] text-white text-xs font-bold hover:bg-[#153021] cursor-pointer"
            >
              마킹 답안 채점 수행
            </button>
          ) : studyMode === "exam" ? (
            <>
              <button
                onClick={() => {
                  setIsGraded(false);
                  void syncProgress(userAnswers, false);
                }}
                className="px-4 py-2 bg-gray-800 text-white text-xs font-bold hover:bg-gray-700 cursor-pointer"
              >
                마킹 답안 이어서 수정
              </button>
              {gradingStats.incorrect > 0 && (
                <button
                  onClick={() => {
                    const updated = { ...userAnswers };
                    answersList.forEach((item) => {
                      const isCorrect = (userAnswers[item.number] ?? "").trim() === item.answer.trim();
                      if (!isCorrect) {
                        updated[item.number] = "";
                      }
                    });
                    setUserAnswers(updated);
                    setIsGraded(false);
                    void syncProgress(updated, false);
                  }}
                  className="px-4 py-2 bg-white border border-rose-500 text-rose-600 text-xs font-bold hover:bg-rose-50 cursor-pointer"
                >
                  오답 마킹 지우고 다시 시도
                </button>
              )}
            </>
          ) : null}

          <button
            onClick={() => router.push("/")}
            className="px-4 py-2 bg-white border border-gray-300 text-gray-700 text-xs font-bold hover:bg-gray-50 cursor-pointer"
          >
            대시보드 복귀
          </button>
        </div>
      </div>

      {studyMode === "workbook" ? (
        <div className="w-full max-w-7xl grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <section className="bg-white border border-[#cfd7cc] p-5 shadow-xs">
            <div className="flex flex-col gap-3 border-b border-[#dfe4dc] pb-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-xs font-bold text-[#566158]">문제집 모드 · 한 문제 입력 후 즉시 채점</p>
                <h3 className="mt-1 text-xl font-black text-[#101612]">
                  {currentWorkbookItem?.number ?? "-"}번 문제
                </h3>
              </div>
              <div className="text-xs font-bold text-[#566158]">
                {workbookIndex + 1} / {answersList.length}
              </div>
            </div>

            {currentWorkbookItem && (
              <div className="py-8">
                {currentWorkbookItem.kind === "choice" ? (
                  <div className="grid grid-cols-5 gap-2 sm:max-w-md">
                    {[1, 2, 3, 4, 5].map((choice) => {
                      const value = String(choice);
                      const selected = currentWorkbookValue === value;
                      return (
                        <button
                          key={choice}
                          type="button"
                          onClick={() => updateAnswer(currentWorkbookItem.number, selected ? "" : value)}
                          className={`h-14 border-2 text-lg font-black transition cursor-pointer ${
                            selected
                              ? "border-[#214832] bg-[#214832] text-white"
                              : "border-[#cbd5e1] bg-[#f8fafc] text-[#1e293b] hover:bg-white"
                          }`}
                        >
                          {choice}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <input
                    type="text"
                    value={currentWorkbookValue}
                    onChange={(event) => updateAnswer(currentWorkbookItem.number, event.target.value)}
                    placeholder="단답형 답 입력"
                    className="h-14 w-full max-w-md border-2 border-[#cbd5e1] bg-[#f8fafc] px-4 text-center font-mono text-lg font-black focus:border-[#214832] focus:outline-hidden"
                  />
                )}

                <div className="mt-6 min-h-16">
                  {currentWorkbookSubmitted && (
                    currentWorkbookCorrect ? (
                      <div className="border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-700">
                        O 정답입니다. 다음 문제로 넘어가도 좋아요.
                      </div>
                    ) : (
                      <div className="border border-rose-300 bg-rose-50 px-4 py-3 text-sm font-bold text-rose-600">
                        X 다시 풀어보세요. 정답 번호는 공개하지 않습니다.
                      </div>
                    )
                  )}
                </div>

                <div className="mt-4 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => moveWorkbook(-1)}
                    disabled={workbookIndex === 0}
                    className="px-4 py-2 border border-[#cfd7cc] bg-white text-xs font-bold text-[#566158] disabled:opacity-40 cursor-pointer"
                  >
                    이전
                  </button>
                  <button
                    type="button"
                    onClick={submitWorkbookAnswer}
                    className="px-5 py-2 bg-[#214832] text-white text-xs font-bold hover:bg-[#153021] cursor-pointer"
                  >
                    이 문제 채점
                  </button>
                  <button
                    type="button"
                    onClick={jumpToNextWorkbookTarget}
                    className="px-4 py-2 border border-[#cfd7cc] bg-[#f8fafc] text-xs font-bold text-[#1e293b] hover:bg-white cursor-pointer"
                  >
                    다음 미완료/오답
                  </button>
                  <button
                    type="button"
                    onClick={() => moveWorkbook(1)}
                    disabled={workbookIndex === answersList.length - 1}
                    className="px-4 py-2 border border-[#cfd7cc] bg-white text-xs font-bold text-[#566158] disabled:opacity-40 cursor-pointer"
                  >
                    다음
                  </button>
                </div>
              </div>
            )}
          </section>

          <aside className="bg-white border border-[#cfd7cc] p-5 shadow-xs">
            <h3 className="text-sm font-black text-[#101612]">문제집 진행</h3>
            <div className="mt-4 grid grid-cols-3 gap-2 text-center">
              <div className="border border-[#dfe4dc] bg-[#f8fafc] p-3">
                <p className="text-lg font-black">{workbookStats.solved}</p>
                <p className="mt-1 text-[10px] font-bold text-[#667067]">입력</p>
              </div>
              <div className="border border-[#dfe4dc] bg-[#f8fafc] p-3">
                <p className="text-lg font-black text-emerald-700">{workbookStats.correct}</p>
                <p className="mt-1 text-[10px] font-bold text-[#667067]">맞춤</p>
              </div>
              <div className="border border-[#dfe4dc] bg-[#f8fafc] p-3">
                <p className="text-lg font-black text-rose-600">{workbookStats.remaining}</p>
                <p className="mt-1 text-[10px] font-bold text-[#667067]">남음</p>
              </div>
            </div>
            <div className="mt-5 grid grid-cols-8 gap-1.5">
              {answersList.map((item, index) => {
                const value = (userAnswers[item.number] ?? "").trim();
                const submitted = workbookSubmitted[item.number] ?? false;
                const correct = value !== "" && value === item.answer.trim();
                return (
                  <button
                    key={item.number}
                    type="button"
                    onClick={() => setWorkbookIndex(index)}
                    className={`aspect-square text-[10px] font-black border cursor-pointer ${
                      workbookIndex === index
                        ? "ring-2 ring-[#214832] ring-offset-1"
                        : ""
                    } ${
                      submitted
                        ? correct
                          ? "bg-emerald-600 border-emerald-600 text-white"
                          : "bg-rose-500 border-rose-500 text-white"
                        : value
                          ? "bg-slate-700 border-slate-700 text-white"
                          : "bg-[#f8fafc] border-[#cbd5e1] text-[#566158]"
                    }`}
                  >
                    {item.number}
                  </button>
                );
              })}
            </div>
          </aside>
        </div>
      ) : (
        <OmrLayout
          mode="grading"
          palette={BLACK_OMR_THEME}
          title={examineeTitle}
          setTitle={setExamineeTitle}
          subject={examineeSubject}
          setSubject={setExamineeSubject}
          answersList={answersList}
          userAnswers={userAnswers}
          onChangeAnswer={(num, val) => {
            const next = { ...userAnswers, [num]: val };
            setUserAnswers(next);
            void syncProgress(next);
          }}
          isGraded={isGraded}
          onAction={() => {
            const nextState = !isGraded;
            setIsGraded(nextState);
            void syncProgress(userAnswers, nextState);
          }}
          period={period}
          setPeriod={setPeriod}
        />
      )}
    </main>
  );
}
