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

type StudyMode = "workbook" | "mock" | "exam";
type ScorePreset = "korean" | "math" | "english" | "history" | "inquiry" | "custom";
type MockSubject = Exclude<ScorePreset, "custom">;
type ExamPointMode = "one" | "two" | "three" | "custom";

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

// 피로도가 가장 낮은 모노크롬 차콜 블랙 테마로 고정
const BLACK_OMR_THEME = {
  primary: "border-[#1e293b] text-[#1e293b]",
  fillBg: "bg-[#1e293b]",
  accentBg: "bg-[#f8fafc]",
  solidText: "text-[#1e293b]",
  cellBorder: "border-[#cbd5e1]"
};

const EMPTY_ANSWERS: ExtractedAnswer[] = [];
const SCORE_PRESET_LABELS: Record<ScorePreset, string> = {
  korean: "국어 45문항 / 100점",
  math: "수학 30문항 / 100점",
  english: "영어 45문항 / 100점",
  history: "한국사 20문항 / 50점",
  inquiry: "탐구 20문항 / 50점",
  custom: "자동 감지 불가 / 기본 1점",
};
const EXAM_POINT_MODE_LABELS: Record<ExamPointMode, string> = {
  one: "전체 1점",
  two: "전체 2점",
  three: "전체 3점",
  custom: "문항별 직접 입력",
};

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

function buildUniformScorePoints(answers: ExtractedAnswer[], point: number) {
  return Object.fromEntries(answers.map((item) => [item.number, point]));
}

function inferExamPointMode(
  answers: ExtractedAnswer[],
  points: Record<number, number>,
): ExamPointMode {
  const values = answers.map((item) => points[item.number]);
  if (values.length > 0 && values.every((point) => point === 1)) return "one";
  if (values.length > 0 && values.every((point) => point === 2)) return "two";
  if (values.length > 0 && values.every((point) => point === 3)) return "three";
  return "custom";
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
  const [workbookSubmitted, setWorkbookSubmitted] = useState<Record<string | number, boolean>>({});
  const [answerKindOverrides, setAnswerKindOverrides] = useState<Record<number, "choice" | "short">>({});
  const [scorePreset, setScorePreset] = useState<ScorePreset>("custom");
  const [examPointMode, setExamPointMode] = useState<ExamPointMode>("one");
  const [scorePoints, setScorePoints] = useState<Record<number, number>>({});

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
      const sheet = target as ScanResult;
      const storedKindOverrides =
        typeof window !== "undefined"
          ? window.localStorage.getItem(`bidap_kind_overrides_${uid}_${sheetId}`)
          : null;
      setActiveSheet(sheet);
      setAnswerKindOverrides(
        storedKindOverrides ? JSON.parse(storedKindOverrides) as Record<number, "choice" | "short"> : {},
      );
      setStudyMode(getAllowedMode(sheet));
      setExamineeTitle(target.title);
      setExamineeSubject(target.pageLabel);
      const detectedPreset = detectScorePreset(target.title, target.pageLabel, target.answers.length);
      setScorePreset(detectedPreset);
      const defaultScorePoints =
        sheet.purpose === "exam" && sheet.defaultScorePoints
          ? sheet.defaultScorePoints
          : buildScorePoints(target.answers as ExtractedAnswer[], detectedPreset);

      const progress = await getUserProgress(uid, sheetId);
      if (progress) {
        const nextScorePoints = progress.scorePoints ?? defaultScorePoints;
        setUserAnswers(progress.userAnswers ?? {});
        setIsGraded(progress.isGraded ?? false);
        setScorePoints(nextScorePoints);
        if (sheet.purpose === "exam") {
          setExamPointMode(inferExamPointMode(target.answers as ExtractedAnswer[], nextScorePoints));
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
        if (sheet.purpose === "exam") {
          setExamPointMode(inferExamPointMode(target.answers as ExtractedAnswer[], defaultScorePoints));
        }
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

  const scoreStats = useMemo(() => {
    const perfectScore = answersList.reduce(
      (total, item) => total + (scorePoints[item.number] ?? 0),
      0,
    );
    const earnedScore = answersList.reduce((total, item) => {
      const value = (userAnswers[item.number] ?? "").trim();
      if (value && value === item.answer.trim()) {
        return total + (scorePoints[item.number] ?? 0);
      }
      return total;
    }, 0);

    return {
      earned: earnedScore,
      perfect: perfectScore,
      missed: Math.max(0, perfectScore - earnedScore),
    };
  }, [answersList, scorePoints, userAnswers]);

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

  const applyScorePreset = (preset: ScorePreset) => {
    setScorePreset(preset);
    const nextPoints = buildScorePoints(answersList, preset);
    setScorePoints(nextPoints);
    if (user && activeSheet?.id) {
      void saveUserProgress(user.uid, activeSheet.id, userAnswers, isGraded, nextPoints);
    }
  };

  const applyExamPointMode = (mode: ExamPointMode) => {
    setExamPointMode(mode);
    if (mode === "custom") {
      return;
    }

    const pointByMode = {
      one: 1,
      two: 2,
      three: 3,
    }[mode];
    const nextPoints = buildUniformScorePoints(answersList, pointByMode);
    setScorePoints(nextPoints);
    if (user && activeSheet?.id) {
      void saveUserProgress(user.uid, activeSheet.id, userAnswers, isGraded, nextPoints);
    }
  };

  const updateScorePoint = (questionNumber: number, point: number) => {
    const safePoint = Math.max(0, point);
    const nextPoints = { ...scorePoints, [questionNumber]: safePoint };
    setScorePreset("custom");
    setExamPointMode("custom");
    setScorePoints(nextPoints);
    if (user && activeSheet?.id) {
      void saveUserProgress(user.uid, activeSheet.id, userAnswers, isGraded, nextPoints);
    }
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

      {studyMode !== "workbook" && (
        <section className="w-full max-w-7xl mb-3 grid gap-3 lg:mb-4 lg:grid-cols-[320px_minmax(0,1fr)]">
          <div className="bg-white border border-[#cfd7cc] p-4 shadow-xs">
            <p className="text-xs font-bold text-[#566158]">
              {studyMode === "mock" ? "모의고사 자동 점수" : "시험지 선택 배점 점수"}
            </p>
            <div className="mt-3 flex items-end gap-2">
              <span className="text-4xl font-black text-[#101612]">{isGraded ? scoreStats.earned : "--"}</span>
              <span className="pb-1 text-sm font-bold text-[#667067]">/ {scoreStats.perfect || "--"}점</span>
            </div>
            <p className="mt-2 text-xs font-semibold text-[#566158]">
              {isGraded
                ? `맞은 문항 ${gradingStats.correct}개 · 감점 ${scoreStats.missed}점`
                : studyMode === "mock"
                  ? "모의고사는 과목 프리셋으로 배점을 자동 계산합니다."
                  : "시험지는 배점 방식을 선택한 뒤 한 번에 점수를 계산합니다."}
            </p>
            {studyMode === "mock" ? (
              <>
                <label className="mt-4 block text-[11px] font-bold text-[#566158]">
                  모의고사 과목
                </label>
                <select
                  value={scorePreset}
                  onChange={(event) => applyScorePreset(event.target.value as ScorePreset)}
                  className="mt-1 h-11 w-full border border-[#cfd7cc] bg-[#f8fafc] px-2 text-sm font-bold text-[#1e293b] focus:outline-hidden sm:h-9 sm:text-xs"
                >
                  {Object.entries(SCORE_PRESET_LABELS).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </>
            ) : (
              <>
                <label className="mt-4 block text-[11px] font-bold text-[#566158]">
                  시험지 배점 방식
                </label>
                <select
                  value={examPointMode}
                  onChange={(event) => applyExamPointMode(event.target.value as ExamPointMode)}
                  className="mt-1 h-11 w-full border border-[#cfd7cc] bg-[#f8fafc] px-2 text-sm font-bold text-[#1e293b] focus:outline-hidden sm:h-9 sm:text-xs"
                >
                  {Object.entries(EXAM_POINT_MODE_LABELS).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </>
            )}
          </div>

          <div className="bg-white border border-[#cfd7cc] p-4 shadow-xs">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-bold text-[#566158]">문항별 배점</p>
                <h3 className="mt-1 text-sm font-black text-[#101612]">
                  {studyMode === "mock"
                    ? "자동 적용된 과목별 배점"
                    : "선택한 배점을 문항별로 수정 가능"}
                </h3>
              </div>
              <span className="text-xs font-bold text-[#214832]">
                총점 {scoreStats.perfect}점
              </span>
            </div>
            <div className="mt-3 grid max-h-40 grid-cols-3 gap-2 overflow-y-auto pr-1 sm:grid-cols-8 lg:max-h-32 lg:grid-cols-10">
              {answersList.map((item) => (
                <label
                  key={item.number}
                  className="grid grid-cols-[1fr_48px] items-center gap-1 border border-[#dfe4dc] bg-[#f8fafc] px-2 py-1"
                >
                  <span className="font-mono text-[11px] font-black text-[#566158]">
                    {item.number}
                  </span>
                  <input
                    type="number"
                    min={0}
                    value={scorePoints[item.number] ?? 0}
                    onChange={(event) => updateScorePoint(item.number, Number(event.target.value))}
                    disabled={studyMode === "mock"}
                    className="h-9 w-full border border-[#cbd5e1] bg-white text-center text-sm font-black focus:outline-hidden sm:h-7 sm:text-xs"
                    aria-label={`${item.number}번 배점`}
                  />
                </label>
              ))}
            </div>
          </div>
        </section>
      )}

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
              <div className="flex items-center gap-2">
                {currentWorkbookItem && (
                  <button
                    type="button"
                    onClick={() =>
                      updateWorkbookAnswerKind(
                        currentWorkbookItem.number,
                        currentWorkbookItem.kind === "choice" ? "short" : "choice",
                      )
                    }
                    className="h-10 border border-[#214832] bg-[#eef6e9] px-3 text-xs font-black text-[#214832] hover:bg-[#dff3e2] cursor-pointer"
                  >
                    {currentWorkbookItem.kind === "choice" ? "주관식으로 변경" : "객관식으로 변경"}
                  </button>
                )}
                <div className="text-xs font-bold text-[#566158]">
                  {workbookIndex + 1} / {answersList.length}
                </div>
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
