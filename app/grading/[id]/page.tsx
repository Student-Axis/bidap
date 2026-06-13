"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useParams } from "next/navigation";
import { auth } from "@/lib/firebase";
import { onAuthStateChanged, User } from "firebase/auth";
import {
  getAccessibleSheet,
  saveUserProgress,
  getUserProgress,
  recordAnswerAttempt,
  getAnswerAttemptHistory,
  createWrongOnlyAnswerSheet,
} from "@/app/actions";
import OmrLayout from "@/components/OmrLayout";

type ExtractedAnswer = {
  number: number;
  answer: string;
  kind: "choice" | "short";
  confidence: number;
  column: number;
};

type StudyMode = "workbook" | "mock" | "exam";
type ScorePreset = "korean" | "math" | "english" | "history" | "inquiry" | "custom";
type MockSubject = Exclude<ScorePreset, "custom">;

type ScanResult = {
  id?: number;
  title: string;
  pageLabel: string;
  columns: number;
  answers: ExtractedAnswer[];
  warnings: string[];
  ocrText?: string;
  purpose?: StudyMode;
  mockSubject?: MockSubject;
  defaultScorePoints?: Record<number, number> | null;
};

type AnswerAttempt = {
  id: number;
  questionNumber: number;
  selectedAnswer: string;
  isCorrect: boolean;
  mode: string;
  createdAt: string;
};

// 피로도가 가장 낮은 모노크롬 차콜 블랙 테마로 고정
const BLACK_OMR_THEME = {
  primary: "border-[#1e293b] text-[#1e293b]",
  fillBg: "bg-[#1e293b]",
  accentBg: "bg-[#f8fafc]",
  solidText: "text-[#1e293b]",
  cellBorder: "border-[#cbd5e1]"
};

const EMPTY_ANSWERS: ExtractedAnswer[] = [];

function detectScorePreset(title: string, subject: string, count: number): ScorePreset {
  const text = `${title} ${subject}`.toLowerCase();
  if (text.includes("수학") || text.includes("math")) return "math";
  if (text.includes("국어") || text.includes("언어")) return "korean";
  if (text.includes("영어") || text.includes("english")) return "english";
  if (text.includes("한국사")) return "history";
  if (text.includes("탐구") || text.includes("사회") || text.includes("과학")) return "inquiry";
  if (count === 30) return "math";
  if (count === 45) return "korean";
  if (count === 20) return "inquiry";
  return "custom";
}

function distributePoints(
  answers: ExtractedAnswer[],
  lowCount: number,
  middleCount: number,
  highPoint: number,
) {
  const sorted = [...answers].sort((left, right) => left.number - right.number);
  const result: Record<number, number> = {};

  sorted.forEach((item, index) => {
    if (index < lowCount) {
      result[item.number] = 2;
    } else if (index < lowCount + middleCount) {
      result[item.number] = 3;
    } else {
      result[item.number] = highPoint;
    }
  });

  return result;
}

function buildScorePoints(answers: ExtractedAnswer[], preset: ScorePreset) {
  if (answers.length === 0) return {};

  if (preset === "math" && answers.length === 30) {
    return distributePoints(answers, 5, 10, 4);
  }

  if ((preset === "korean" || preset === "english") && answers.length === 45) {
    return distributePoints(answers, 35, 10, 3);
  }

  if ((preset === "history" || preset === "inquiry") && answers.length === 20) {
    return distributePoints(answers, 10, 10, 3);
  }

  return Object.fromEntries(answers.map((item) => [item.number, 1]));
}

function getInitialStudyMode(): StudyMode {
  if (typeof window === "undefined") {
    return "exam";
  }

  const mode = new URLSearchParams(window.location.search).get("mode");
  return mode === "workbook" || mode === "mock" || mode === "exam" ? mode : "exam";
}

function getAllowedMode(sheet: ScanResult): StudyMode {
  return sheet.purpose ?? "workbook";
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
  const [omrMobileIndex, setOmrMobileIndex] = useState(0);
  const [workbookSubmitted, setWorkbookSubmitted] = useState<Record<string | number, boolean>>({});
  const [attemptHistory, setAttemptHistory] = useState<AnswerAttempt[]>([]);
  const [answerKindOverrides, setAnswerKindOverrides] = useState<Record<number, "choice" | "short">>({});
  const [scorePoints, setScorePoints] = useState<Record<number, number>>({});
  const [creatingWrongOnlySheet, setCreatingWrongOnlySheet] = useState(false);

  // OMR 기재용 메타 정보
  const [examineeTitle, setExamineeTitle] = useState("");
  const [examineeSubject, setExamineeSubject] = useState("");
  const [period, setPeriod] = useState("1");

  const fetchSheetWorkspace = useCallback(async (uid: string, sheetId: number) => {
    try {
      const target = await getAccessibleSheet(uid, sheetId);
      if (!target) {
        alert("일치하는 정답지 정보가 없습니다.");
        router.push("/");
        return;
      }
      const sheet = target as ScanResult;
      const storedKindOverrides =
        typeof window !== "undefined"
          ? window.localStorage.getItem(`bidap_kind_overrides_${uid}_${sheetId}`)
          : null;
      const storedWorkbookIndex =
        typeof window !== "undefined"
          ? Number(window.localStorage.getItem(`bidap_workbook_index_${uid}_${sheetId}`) ?? "0")
          : 0;
      const storedOmrIndex =
        typeof window !== "undefined"
          ? Number(window.localStorage.getItem(`bidap_omr_index_${uid}_${sheetId}`) ?? "0")
          : 0;
      const safeStoredWorkbookIndex = Number.isFinite(storedWorkbookIndex)
        ? Math.min(Math.max(storedWorkbookIndex, 0), Math.max(0, target.answers.length - 1))
        : 0;
      const safeStoredOmrIndex = Number.isFinite(storedOmrIndex)
        ? Math.min(Math.max(storedOmrIndex, 0), Math.max(0, target.answers.length - 1))
        : 0;
      setActiveSheet(sheet);
      setAnswerKindOverrides(
        storedKindOverrides ? JSON.parse(storedKindOverrides) as Record<number, "choice" | "short"> : {},
      );
      setWorkbookIndex(safeStoredWorkbookIndex);
      setOmrMobileIndex(safeStoredOmrIndex);
      setStudyMode(getAllowedMode(sheet));
      setExamineeTitle(target.title);
      setExamineeSubject(target.pageLabel);
      const detectedPreset = detectScorePreset(target.title, target.pageLabel, target.answers.length);
      const defaultScorePoints =
        sheet.purpose === "exam" && sheet.defaultScorePoints
          ? sheet.defaultScorePoints
          : buildScorePoints(target.answers as ExtractedAnswer[], detectedPreset);

      const progress = await getUserProgress(uid, sheetId);
      const attempts = await getAnswerAttemptHistory(uid, sheetId);
      setAttemptHistory(attempts as AnswerAttempt[]);
      if (progress) {
        const nextScorePoints = progress.scorePoints ?? defaultScorePoints;
        const hasAnyAnswer = Object.values(progress.userAnswers ?? {}).some((value) => String(value ?? "").trim() !== "");
        const nextIsGraded = Boolean(progress.isGraded && hasAnyAnswer);
        setUserAnswers(progress.userAnswers ?? {});
        setIsGraded(nextIsGraded);
        setScorePoints(nextScorePoints);
        if (progress.isGraded && !hasAnyAnswer) {
          void saveUserProgress(uid, sheetId, progress.userAnswers ?? {}, false, nextScorePoints);
        }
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
        setScorePoints(defaultScorePoints);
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
        forceGraded !== undefined ? forceGraded : isGraded,
        scorePoints
      );
    } catch (e) {
      console.error(e);
    }
  };

  const answersList = useMemo(
    () =>
      (activeSheet?.answers ?? EMPTY_ANSWERS).map((item) => ({
        ...item,
        kind: answerKindOverrides[item.number] ?? item.kind,
      })),
    [activeSheet, answerKindOverrides],
  );
  const allowedMode = activeSheet ? getAllowedMode(activeSheet) : studyMode;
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
  const currentWorkbookLocked = Boolean(currentWorkbookSubmitted && !currentWorkbookCorrect);
  const currentWorkbookWrongAttempts = useMemo(() => {
    if (!currentWorkbookItem) return [];
    return attemptHistory.filter((attempt) => attempt.questionNumber === currentWorkbookItem.number && !attempt.isCorrect);
  }, [attemptHistory, currentWorkbookItem]);
  const recentWrongAttempts = useMemo(
    () => attemptHistory.filter((attempt) => !attempt.isCorrect).slice(0, 8),
    [attemptHistory],
  );
  const wrongOnlyCount = useMemo(() => {
    const numbers = new Set<number>();

    answersList.forEach((item) => {
      const value = (userAnswers[item.number] ?? "").trim();
      if (value && value !== item.answer.trim()) {
        numbers.add(item.number);
      }
    });

    attemptHistory.forEach((attempt) => {
      if (attempt.isCorrect) return;
      const answer = answersList.find((item) => item.number === attempt.questionNumber);
      if (!answer) return;
      const currentValue = (userAnswers[attempt.questionNumber] ?? "").trim();
      if (currentValue !== answer.answer.trim()) {
        numbers.add(attempt.questionNumber);
      }
    });

    return numbers.size;
  }, [answersList, attemptHistory, userAnswers]);

  const moveToWorkbookIndex = (nextIndexOrUpdater: number | ((previous: number) => number)) => {
    setWorkbookIndex((previous) => {
      const rawNext =
        typeof nextIndexOrUpdater === "function"
          ? nextIndexOrUpdater(previous)
          : nextIndexOrUpdater;
      const next = Math.min(Math.max(rawNext, 0), Math.max(0, answersList.length - 1));
      if (user && activeSheet?.id && typeof window !== "undefined") {
        window.localStorage.setItem(`bidap_workbook_index_${user.uid}_${activeSheet.id}`, String(next));
      }
      return next;
    });
  };

  const moveToOmrMobileIndex = (nextIndex: number) => {
    const next = Math.min(Math.max(nextIndex, 0), Math.max(0, answersList.length - 1));
    setOmrMobileIndex(next);
    if (user && activeSheet?.id && typeof window !== "undefined") {
      window.localStorage.setItem(`bidap_omr_index_${user.uid}_${activeSheet.id}`, String(next));
    }
  };

  const updateAnswer = (num: number, val: string) => {
    if (studyMode === "workbook") {
      const target = answersList.find((item) => item.number === num);
      const locked =
        Boolean(workbookSubmitted[num]) &&
        target !== undefined &&
        String(userAnswers[num] ?? "").trim() !== target.answer.trim();
      if (locked) {
        return;
      }
    }

    const next = { ...userAnswers, [num]: val };
    setUserAnswers(next);
    if (studyMode === "workbook") {
      setWorkbookSubmitted((prev) => ({ ...prev, [num]: false }));
    }
    void syncProgress(next, studyMode === "workbook" ? workbookStats.complete : isGraded);
  };

  const updateWorkbookAnswerKind = (questionNumber: number, kind: "choice" | "short") => {
    if (!user || !activeSheet?.id) return;

    const nextOverrides = {
      ...answerKindOverrides,
      [questionNumber]: kind,
    };
    const nextAnswers = {
      ...userAnswers,
      [questionNumber]: "",
    };

    setAnswerKindOverrides(nextOverrides);
    setUserAnswers(nextAnswers);
    setWorkbookSubmitted((prev) => ({ ...prev, [questionNumber]: false }));
    window.localStorage.setItem(
      `bidap_kind_overrides_${user.uid}_${activeSheet.id}`,
      JSON.stringify(nextOverrides),
    );
    void syncProgress(nextAnswers, false);
  };

  const submitWorkbookAnswer = () => {
    if (!currentWorkbookItem || !user || !activeSheet?.id) return;
    if (currentWorkbookSubmitted) return;
    if (!currentWorkbookValue.trim()) {
      alert("답을 먼저 입력해 주세요.");
      return;
    }

    const isCorrectNow = currentWorkbookValue.trim() === currentWorkbookItem.answer.trim();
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
    void recordAnswerAttempt({
      userId: user.uid,
      sheetId: activeSheet.id,
      questionNumber: currentWorkbookItem.number,
      selectedAnswer: currentWorkbookValue.trim(),
      mode: "workbook",
    })
      .then((attempt) => {
        setAttemptHistory((prev) => [attempt as AnswerAttempt, ...prev].slice(0, 300));
      })
      .catch((error) => {
        console.error(error);
      });

    if (isCorrectNow && workbookIndex < answersList.length - 1) {
      window.setTimeout(() => {
        moveToWorkbookIndex((prev) => prev + 1);
      }, 1000);
    }
  };

  const handleCreateWrongOnlySheet = async () => {
    if (!user || !activeSheet?.id || creatingWrongOnlySheet) return;
    setCreatingWrongOnlySheet(true);
    try {
      const result = await createWrongOnlyAnswerSheet(user.uid, activeSheet.id);
      router.push(`/grading/${result.id}?mode=workbook`);
    } catch (error) {
      console.error(error);
      alert(error instanceof Error ? error.message : "오답만 풀기 정답지를 만들지 못했습니다.");
      setCreatingWrongOnlySheet(false);
    }
  };

  const moveWorkbook = (direction: -1 | 1) => {
    moveToWorkbookIndex((prev) => prev + direction);
  };

  const jumpToNextWorkbookTarget = () => {
    if (answersList.length === 0) return;
    const nextWrongOrEmpty = answersList.findIndex((item, index) => {
      if (index <= workbookIndex) return false;
      const value = (userAnswers[item.number] ?? "").trim();
      return value === "" || value !== item.answer.trim();
    });

    if (nextWrongOrEmpty >= 0) {
      moveToWorkbookIndex(nextWrongOrEmpty);
      return;
    }

    const firstWrongOrEmpty = answersList.findIndex((item) => {
      const value = (userAnswers[item.number] ?? "").trim();
      return value === "" || value !== item.answer.trim();
    });
    moveToWorkbookIndex(firstWrongOrEmpty >= 0 ? firstWrongOrEmpty : answersList.length - 1);
  };

  if (loading || !activeSheet) {
    return (
      <div className="min-h-screen bg-[#f7f8f4] flex items-center justify-center">
        <p className="text-sm font-semibold text-[#3d7655] animate-pulse">답안카드 템플릿 호출 중...</p>
      </div>
    );
  }

  return (
    <main className="min-h-screen bg-[#f1f2ec] p-3 lg:p-8 flex flex-col items-center">
      {/* 상단 가이드 제어 바 */}
      <div className="w-full max-w-7xl mb-3 bg-white border border-[#cfd7cc] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs lg:p-4">
        <div className="w-full min-w-0 sm:w-auto">
          <span className="text-xs font-bold text-[#566158]">학습 과목명: {examineeSubject}</span>
          <h2 className="truncate text-base font-black text-[#101612] sm:text-lg">{activeSheet.title} ({answersList.length}문항)</h2>
        </div>

        <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap sm:items-center">
          <div className="flex border border-[#cfd7cc] bg-[#f8fafc] p-1">
            <span className="flex h-10 w-full items-center justify-center bg-[#214832] px-3 text-xs font-bold text-white sm:h-auto sm:py-1.5">
              {allowedMode === "workbook"
                ? "문제집"
                : allowedMode === "mock"
                  ? "모의고사"
                  : "시험지"}
            </span>
          </div>

          {studyMode !== "workbook" && !isGraded ? (
            <button
              onClick={() => {
                setIsGraded(true);
                void syncProgress(userAnswers, true);
              }}
              className="h-11 bg-[#214832] px-3 text-xs font-bold text-white hover:bg-[#153021] cursor-pointer sm:h-auto sm:px-4 sm:py-2"
            >
              마킹 답안 채점 수행
            </button>
          ) : studyMode !== "workbook" ? (
            <>
              <button
                onClick={() => {
                  setIsGraded(false);
                  void syncProgress(userAnswers, false);
                }}
                className="h-11 bg-gray-800 px-3 text-xs font-bold text-white hover:bg-gray-700 cursor-pointer sm:h-auto sm:px-4 sm:py-2"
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
                  className="col-span-2 h-11 border border-rose-500 bg-white px-3 text-xs font-bold text-rose-600 hover:bg-rose-50 cursor-pointer sm:col-span-auto sm:h-auto sm:px-4 sm:py-2"
                >
                  오답 마킹 지우고 다시 시도
                </button>
              )}
            </>
          ) : null}

          <button
            onClick={() => router.push("/")}
            className="h-11 border border-gray-300 bg-white px-3 text-xs font-bold text-gray-700 hover:bg-gray-50 cursor-pointer sm:h-auto sm:px-4 sm:py-2"
          >
            대시보드 복귀
          </button>
        </div>
      </div>

      {studyMode === "workbook" ? (
        <div className="w-full max-w-7xl grid gap-3 pb-28 lg:grid-cols-[minmax(0,1fr)_320px] lg:gap-4 lg:pb-0">
          <section className="bg-white border border-[#cfd7cc] p-4 shadow-xs sm:p-5">
            <div className="flex flex-col gap-3 border-b border-[#dfe4dc] pb-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-xs font-bold text-[#566158]">문제집 모드 · 한 문제 입력 후 즉시 채점</p>
                <h3 className="mt-1 text-3xl font-black text-[#101612] sm:text-xl">
                  {currentWorkbookItem?.number ?? "-"}번 문제
                </h3>
              </div>
              <div className="grid grid-cols-[1fr_auto] items-center gap-2 sm:flex">
                {currentWorkbookItem && (
                  <button
                    type="button"
                    onClick={() =>
                      updateWorkbookAnswerKind(
                        currentWorkbookItem.number,
                        currentWorkbookItem.kind === "choice" ? "short" : "choice",
                      )
                    }
                    disabled={currentWorkbookLocked}
                    className="h-11 border border-[#214832] bg-[#eef6e9] px-3 text-sm font-black text-[#214832] hover:bg-[#dff3e2] cursor-pointer disabled:cursor-not-allowed disabled:border-[#d9ded4] disabled:bg-[#f4f6f2] disabled:text-[#9aa39c] sm:h-10 sm:text-xs"
                  >
                    {currentWorkbookItem.kind === "choice" ? "주관식으로 변경" : "객관식으로 변경"}
                  </button>
                )}
                <div className="text-right text-sm font-black text-[#566158] sm:text-xs sm:font-bold">
                  {workbookIndex + 1} / {answersList.length}
                </div>
              </div>
            </div>

            {currentWorkbookItem && (
              <div className="py-6 sm:py-8">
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
                          disabled={currentWorkbookLocked}
                          className={`h-16 border-2 text-xl font-black transition cursor-pointer disabled:cursor-not-allowed disabled:opacity-70 sm:h-14 sm:text-lg ${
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
                    disabled={currentWorkbookLocked}
                    className="h-16 w-full max-w-md border-2 border-[#cbd5e1] bg-[#f8fafc] px-4 text-center font-mono text-xl font-black focus:border-[#214832] focus:outline-hidden disabled:cursor-not-allowed disabled:opacity-70 sm:h-14 sm:text-lg"
                  />
                )}

                <div className="mt-5 min-h-16">
                  {currentWorkbookSubmitted && (
                    currentWorkbookCorrect ? (
                      <div className="border border-emerald-300 bg-emerald-50 px-4 py-3 text-base font-black text-emerald-700 sm:text-sm">
                        O 정답입니다. 1초 뒤 다음 문제로 이동합니다.
                      </div>
                    ) : (
                      <div className="border border-rose-300 bg-rose-50 px-4 py-3 text-base font-black text-rose-600 sm:text-sm">
                        X 오답으로 잠겼습니다. 오답만 풀기에서 다시 풀 수 있습니다.
                      </div>
                    )
                  )}
                </div>

                {currentWorkbookWrongAttempts.length > 0 && (
                  <div className="mt-3 border border-amber-300 bg-amber-50 px-4 py-3">
                    <p className="text-xs font-black text-amber-800">이 문제 오답 기록</p>
                    <p className="mt-1 text-sm font-bold text-amber-900">
                      전에 선택한 답:{" "}
                      {currentWorkbookWrongAttempts
                        .slice(0, 5)
                        .map((attempt) => attempt.selectedAnswer)
                        .join(" · ")}
                    </p>
                  </div>
                )}

                <div className="mt-4 hidden flex-wrap gap-2 sm:flex">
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
                    disabled={currentWorkbookSubmitted}
                    className="px-5 py-2 bg-[#214832] text-white text-xs font-bold hover:bg-[#153021] cursor-pointer disabled:cursor-not-allowed disabled:opacity-45"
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

                <div className="fixed inset-x-0 bottom-0 z-30 border-t border-[#cfd7cc] bg-white p-3 shadow-lg sm:hidden">
                  <div className="grid grid-cols-[52px_1fr_52px] gap-2">
                    <button
                      type="button"
                      onClick={() => moveWorkbook(-1)}
                      disabled={workbookIndex === 0}
                      className="h-12 border border-[#214832] bg-white text-sm font-black text-[#214832] disabled:opacity-40"
                    >
                      이전
                    </button>
                    <button
                      type="button"
                      onClick={submitWorkbookAnswer}
                      disabled={currentWorkbookSubmitted}
                      className="h-12 border border-[#214832] bg-[#214832] text-sm font-black text-white disabled:opacity-45"
                    >
                      이 문제 채점
                    </button>
                    <button
                      type="button"
                      onClick={() => moveWorkbook(1)}
                      disabled={workbookIndex === answersList.length - 1}
                      className="h-12 border border-[#214832] bg-white text-sm font-black text-[#214832] disabled:opacity-40"
                    >
                      다음
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={jumpToNextWorkbookTarget}
                    className="mt-2 h-10 w-full border border-[#214832] bg-[#eef6e9] text-xs font-black text-[#214832]"
                  >
                    다음 미완료/오답으로 이동
                  </button>
                </div>
              </div>
            )}
          </section>

          <aside className="bg-white border border-[#cfd7cc] p-4 shadow-xs sm:p-5">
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

            <button
              type="button"
              onClick={() => void handleCreateWrongOnlySheet()}
              disabled={creatingWrongOnlySheet || wrongOnlyCount === 0}
              className="mt-3 h-11 w-full border border-[#a8201a] bg-white text-xs font-black text-[#a8201a] hover:bg-rose-50 disabled:cursor-not-allowed disabled:border-[#d9ded4] disabled:text-[#9aa39c]"
            >
              {creatingWrongOnlySheet ? "오답 정답지 생성 중" : `오답만 풀기 만들기 ${wrongOnlyCount}`}
            </button>
            <div className="mt-5 grid grid-cols-6 gap-1.5 min-[420px]:grid-cols-8">
              {answersList.map((item, index) => {
                const value = (userAnswers[item.number] ?? "").trim();
                const submitted = workbookSubmitted[item.number] ?? false;
                const correct = value !== "" && value === item.answer.trim();
                return (
                  <button
                    key={item.number}
                    type="button"
                    onClick={() => moveToWorkbookIndex(index)}
                    className={`aspect-square text-xs font-black border cursor-pointer sm:text-[10px] ${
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

            <div className="mt-5 border-t border-[#dfe4dc] pt-4">
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-sm font-black text-[#101612]">최근 오답 기록</h3>
                <span className="text-xs font-black text-rose-600">{recentWrongAttempts.length}</span>
              </div>
              {recentWrongAttempts.length === 0 ? (
                <p className="mt-3 border border-dashed border-[#cfd7cc] bg-[#fbfcfa] p-3 text-xs font-bold text-[#667067]">
                  아직 기록된 오답 선택이 없습니다.
                </p>
              ) : (
                <div className="mt-3 divide-y divide-[#edf0ec] border border-[#dfe4dc]">
                  {recentWrongAttempts.map((attempt) => (
                    <button
                      key={attempt.id}
                      type="button"
                      onClick={() => {
                        const targetIndex = answersList.findIndex((item) => item.number === attempt.questionNumber);
                        if (targetIndex >= 0) moveToWorkbookIndex(targetIndex);
                      }}
                      className="flex w-full items-center justify-between gap-3 bg-white px-3 py-2 text-left hover:bg-[#fbfcfa]"
                    >
                      <span className="min-w-0">
                        <span className="block text-xs font-black text-[#101612]">{attempt.questionNumber}번</span>
                        <span className="mt-0.5 block truncate text-[11px] font-semibold text-[#667067]">
                          선택 {attempt.selectedAnswer}
                        </span>
                      </span>
                      <span className="shrink-0 text-[10px] font-bold text-[#8a948c]">
                        {new Date(attempt.createdAt).toLocaleDateString("ko-KR")}
                      </span>
                    </button>
                  ))}
                </div>
              )}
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
          mobileActiveIndex={omrMobileIndex}
          onMobileActiveIndexChange={moveToOmrMobileIndex}
        />
      )}
    </main>
  );
}
