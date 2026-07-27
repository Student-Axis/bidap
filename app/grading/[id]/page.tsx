"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useParams } from "next/navigation";
import { auth } from "@/lib/firebase";
import { onAuthStateChanged, User } from "firebase/auth";
import {
  getAccessibleSheet,
  saveUserProgress,
  getUserProgress,
  recordAnswerAttempt,
  getAnswerAttemptHistory,
  clearAnswerAttemptHistory,
} from "@/app/actions";
import BidapLoading from "@/components/BidapLoading";
import OmrLayout from "@/components/OmrLayout";
import {
  addOfflineAttempt,
  clearOfflineAttempts,
  findOfflineSheet,
  getOfflineAttempts,
  getOfflineProgress,
  saveOfflineAttempts,
  saveOfflineProgress,
  saveOfflineSheets,
  getOfflineSheets,
} from "@/lib/offline-store";

type ExtractedAnswer = {
  number: number;
  answer: string;
  kind: "choice" | "short";
  confidence: number;
  column: number;
  unitName?: string;
  unitIndex?: number;
  unitRowSpan?: number;
  isUnitStart?: boolean;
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

type OmrRetrySnapshot = {
  wrongChoices: Record<number, string[]>;
  correctNumbers: number[];
};

type WorkbookGradeToast = {
  id: number;
  correctCount: number;
  wrongNumbers: number[];
  firstWrongIndex: number | null;
};

type WorkbookUnitGroup = {
  key: string;
  identity: string;
  name: string;
  startIndex: number;
  endIndex: number;
  total: number;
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
const WORKBOOK_CORRECT_ADVANCE_DELAY_MS = 1000;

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

function getQuestionPoint(points: Record<number, number>, questionNumber: number) {
  const rawPoint = points[questionNumber] ?? (points as Record<string, number>)[String(questionNumber)] ?? 1;
  const point = Number(rawPoint);
  return Number.isFinite(point) ? point : 0;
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

function createEmptyOmrRetrySnapshot(): OmrRetrySnapshot {
  return { wrongChoices: {}, correctNumbers: [] };
}

function buildOmrRetrySnapshot(
  answers: ExtractedAnswer[],
  userAnswers: Record<string | number, string>,
): OmrRetrySnapshot {
  const correctNumbers: number[] = [];

  answers.forEach((item) => {
    const value = String(userAnswers[item.number] ?? userAnswers[String(item.number)] ?? "").trim();
    if (!value) return;

    if (value === item.answer.trim()) {
      correctNumbers.push(item.number);
      return;
    }
  });

  return { wrongChoices: {}, correctNumbers };
}

function mergeOmrRetrySnapshot(previous: OmrRetrySnapshot, next: OmrRetrySnapshot): OmrRetrySnapshot {
  return {
    wrongChoices: {},
    correctNumbers: Array.from(new Set(next.correctNumbers)),
  };
}

function findFirstWrongAnswerIndex(
  answers: ExtractedAnswer[],
  userAnswers: Record<string | number, string>,
) {
  return answers.findIndex((item) => {
    const value = String(userAnswers[item.number] ?? userAnswers[String(item.number)] ?? "").trim();
    return value !== item.answer.trim();
  });
}

function formatWrongNumbers(numbers: number[]) {
  if (numbers.length === 0) return "";
  const shown = numbers.slice(0, 4).join(", ");
  const restCount = numbers.length - 4;
  return restCount > 0 ? `${shown}번 외 ${restCount}개` : `${shown}번`;
}

function normalizeClientAttemptMode(mode: string | undefined) {
  return mode === "mock" || mode === "exam" || mode === "room_exam" ? mode : "workbook";
}

function isLatestAttemptUnchanged(
  attempts: AnswerAttempt[],
  questionNumber: number,
  selectedAnswer: string,
  isCorrect: boolean,
  mode: string,
) {
  const targetMode = normalizeClientAttemptMode(mode);
  const latestAttempt = attempts.find(
    (attempt) =>
      attempt.questionNumber === questionNumber &&
      normalizeClientAttemptMode(attempt.mode) === targetMode,
  );

  return Boolean(
    latestAttempt &&
    latestAttempt.selectedAnswer.trim() === selectedAnswer.trim() &&
    latestAttempt.isCorrect === isCorrect,
  );
}

function mergeSyncedAttempt(
  attempts: AnswerAttempt[],
  attempt: AnswerAttempt,
  optimisticAttemptId?: number,
) {
  const withoutDuplicate = attempts.filter(
    (item) => item.id !== attempt.id && item.id !== optimisticAttemptId,
  );

  return [attempt, ...withoutDuplicate].slice(0, 300);
}

export default function GradingPage() {
  const router = useRouter();
  const params = useParams();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  const [activeSheet, setActiveSheet] = useState<ScanResult | null>(null);
  const [userAnswers, setUserAnswers] = useState<Record<string | number, string>>({});
  const [isGraded, setIsGraded] = useState(false);
  const [gradedAnswers, setGradedAnswers] = useState<Record<string | number, string>>({});
  const [studyMode, setStudyMode] = useState<StudyMode>(getInitialStudyMode);
  const [workbookIndex, setWorkbookIndex] = useState(0);
  const [omrMobileIndex, setOmrMobileIndex] = useState(0);
  const [workbookSubmitted, setWorkbookSubmitted] = useState<Record<string | number, boolean>>({});
  const [revealedWorkbookAnswers, setRevealedWorkbookAnswers] = useState<Record<string | number, boolean>>({});
  const [attemptHistory, setAttemptHistory] = useState<AnswerAttempt[]>([]);
  const [answerKindOverrides, setAnswerKindOverrides] = useState<Record<number, "choice" | "short">>({});
  const [scorePoints, setScorePoints] = useState<Record<number, number>>({});
  const [omrRetrySnapshot, setOmrRetrySnapshot] = useState<OmrRetrySnapshot>(createEmptyOmrRetrySnapshot);
  const [omrFocusSignal, setOmrFocusSignal] = useState(0);
  const [clearingAttemptQuestion, setClearingAttemptQuestion] = useState<number | null>(null);
  const [clearingAllData, setClearingAllData] = useState(false);
  const [gradingAllWorkbook, setGradingAllWorkbook] = useState(false);
  const [revealingWorkbookQuestion, setRevealingWorkbookQuestion] = useState<number | null>(null);
  const [workbookGradeToast, setWorkbookGradeToast] = useState<WorkbookGradeToast | null>(null);
  const [offlineMode, setOfflineMode] = useState(false);
  const autoGradeTimerRef = useRef<number | null>(null);
  const workbookAutoAdvanceTimerRef = useRef<number | null>(null);
  const workbookGradeToastTimerRef = useRef<number | null>(null);
  const workbookGradeToastIdRef = useRef(0);
  const revealingWorkbookQuestionRef = useRef<number | null>(null);

  // OMR 기재용 메타 정보
  const [examineeTitle, setExamineeTitle] = useState("");
  const [examineeSubject, setExamineeSubject] = useState("");
  const [period, setPeriod] = useState("1");

  useEffect(() => {
    if (!activeSheet?.title) return;
    document.title = `${activeSheet.title} 채점 - 비답`;
  }, [activeSheet?.title]);

  const fetchSheetWorkspace = useCallback(async (uid: string, sheetId: number) => {
    try {
      let target = null as Awaited<ReturnType<typeof getAccessibleSheet>> | ScanResult | null;
      try {
        target = await getAccessibleSheet(uid, sheetId);
        if (target) {
          const cachedSheets = getOfflineSheets<ScanResult>(uid);
          const sheet = target as ScanResult;
          saveOfflineSheets(uid, [
            sheet,
            ...cachedSheets.filter((item) => item.id !== sheet.id),
          ]);
          setOfflineMode(false);
        }
      } catch (error) {
        console.error(error);
        target = findOfflineSheet<ScanResult>(uid, sheetId);
        setOfflineMode(Boolean(target));
      }

      if (!target) {
        alert("일치하는 정답지 정보가 없습니다. 오프라인으로 쓰려면 먼저 온라인 상태에서 대시보드를 한 번 열어 주세요.");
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
      const parsedKindOverrides = storedKindOverrides
        ? JSON.parse(storedKindOverrides) as Record<number, "choice" | "short">
        : {};
      const restoredAnswers = (target.answers as ExtractedAnswer[]).map((answer) => ({
        ...answer,
        kind: parsedKindOverrides[answer.number] ?? answer.kind,
      }));

      setActiveSheet(sheet);
      setAnswerKindOverrides(parsedKindOverrides);
      setRevealedWorkbookAnswers({});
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

      let progress = getOfflineProgress(uid, sheetId);
      let attempts = getOfflineAttempts(uid, sheetId) as AnswerAttempt[];
      try {
        const serverProgress = await getUserProgress(uid, sheetId);
        const serverAttempts = await getAnswerAttemptHistory(uid, sheetId);
        const pendingProgress = progress?.pendingSync ? progress : null;
        if (pendingProgress) {
          void saveUserProgress(
            uid,
            sheetId,
            pendingProgress.userAnswers,
            Boolean(pendingProgress.isGraded),
            (pendingProgress.scorePoints ?? defaultScorePoints) as Record<number, number>,
          )
            .then(() => {
              saveOfflineProgress(uid, sheetId, {
                userAnswers: pendingProgress.userAnswers,
                isGraded: pendingProgress.isGraded,
                scorePoints: (pendingProgress.scorePoints ?? defaultScorePoints) as Record<string | number, number>,
                pendingSync: false,
              });
            })
            .catch((error) => {
              console.error(error);
              setOfflineMode(true);
            });
        } else {
          progress = serverProgress as typeof progress;
        }
        attempts = serverAttempts as AnswerAttempt[];
        if (serverProgress && !pendingProgress) {
          saveOfflineProgress(uid, sheetId, {
            userAnswers: serverProgress.userAnswers ?? {},
            scorePoints: serverProgress.scorePoints ?? null,
            isGraded: Boolean(serverProgress.isGraded),
          });
        }
        saveOfflineAttempts(uid, sheetId, attempts);
        setOfflineMode(false);
      } catch (error) {
        console.error(error);
        setOfflineMode(true);
      }
      setAttemptHistory(attempts as AnswerAttempt[]);
      if (progress) {
        const nextScorePoints = progress.scorePoints ?? defaultScorePoints;
        const hasAnyAnswer = Object.values(progress.userAnswers ?? {}).some((value) => String(value ?? "").trim() !== "");
        const nextIsGraded = Boolean(progress.isGraded && hasAnyAnswer);
        setUserAnswers(progress.userAnswers ?? {});
        setIsGraded(nextIsGraded);
        setGradedAnswers(nextIsGraded ? progress.userAnswers ?? {} : {});
        setOmrRetrySnapshot(
          nextIsGraded
            ? buildOmrRetrySnapshot(restoredAnswers, progress.userAnswers ?? {})
            : createEmptyOmrRetrySnapshot(),
        );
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
        setGradedAnswers({});
        setWorkbookSubmitted({});
        setOmrRetrySnapshot(createEmptyOmrRetrySnapshot());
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
    const nextIsGraded = forceGraded !== undefined ? forceGraded : isGraded;
    saveOfflineProgress(user.uid, activeSheet.id, {
      userAnswers: updated,
      isGraded: nextIsGraded,
      scorePoints,
    }, { pendingSync: true });
    try {
      await saveUserProgress(
        user.uid,
        activeSheet.id,
        updated,
        nextIsGraded,
        scorePoints
      );
      saveOfflineProgress(user.uid, activeSheet.id, {
        userAnswers: updated,
        isGraded: nextIsGraded,
        scorePoints,
      });
      setOfflineMode(false);
    } catch (e) {
      console.error(e);
      setOfflineMode(true);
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

  const workbookUnits = useMemo<WorkbookUnitGroup[]>(() => {
    const units: WorkbookUnitGroup[] = [];

    answersList.forEach((item, index) => {
      const unitName = item.unitName?.trim();
      const name = unitName || "전체";
      const identity = unitName
        ? item.unitIndex !== undefined
          ? `unit:${item.unitIndex}`
          : `name:${unitName}`
        : "all";
      const current = units.at(-1);
      const shouldStartUnit = !current || item.isUnitStart || current.identity !== identity;

      if (shouldStartUnit) {
        units.push({
          key: `${identity}:${index}`,
          identity,
          name,
          startIndex: index,
          endIndex: index,
          total: 1,
        });
        return;
      }

      current.endIndex = index;
      current.total += 1;
    });

    return units;
  }, [answersList]);

  const getWorkbookDisplayQuestionNumber = useCallback(
    (item: ExtractedAnswer, index: number) => {
      if (!item.unitName) {
        return item.number;
      }

      const unitStartIndex = answersList.findIndex((candidate, candidateIndex) => {
        const sameUnit =
          item.unitIndex !== undefined && candidate.unitIndex !== undefined
            ? candidate.unitIndex === item.unitIndex
            : candidate.unitName === item.unitName;
        return sameUnit && (candidate.isUnitStart || candidateIndex === 0);
      });

      if (unitStartIndex < 0) {
        const fallbackStartIndex = answersList.findIndex((candidate) =>
          item.unitIndex !== undefined && candidate.unitIndex !== undefined
            ? candidate.unitIndex === item.unitIndex
            : candidate.unitName === item.unitName,
        );
        return fallbackStartIndex >= 0 ? index - fallbackStartIndex + 1 : item.number;
      }

      return index - unitStartIndex + 1;
    },
    [answersList],
  );

  const workbookStats = useMemo(() => {
    let entered = 0;
    const attemptedNumbers = new Set<number>();
    const solvedNumbers = new Set<number>();

    attemptHistory.forEach((attempt) => {
      attemptedNumbers.add(attempt.questionNumber);
      if (attempt.isCorrect) {
        solvedNumbers.add(attempt.questionNumber);
      }
    });

    answersList.forEach((item) => {
      const value = String(userAnswers[item.number] ?? userAnswers[String(item.number)] ?? "").trim();
      const submitted = Boolean(workbookSubmitted[item.number] ?? workbookSubmitted[String(item.number)]);

      if (value !== "") {
        entered += 1;
      }

      if (submitted) {
        attemptedNumbers.add(item.number);
      }

      if (submitted && value !== "" && value === item.answer.trim()) {
        solvedNumbers.add(item.number);
      }
    });

    return {
      entered,
      attempted: attemptedNumbers.size,
      remaining: Math.max(0, answersList.length - entered),
      total: answersList.length,
      complete: answersList.length > 0 && solvedNumbers.size === answersList.length,
    };
  }, [answersList, attemptHistory, userAnswers, workbookSubmitted]);

  const scoreSummary = useMemo(() => {
    let totalScore = 0;
    let earnedScore = 0;
    let answered = 0;
    let correct = 0;
    const sourceAnswers = isGraded ? gradedAnswers : userAnswers;

    answersList.forEach((item) => {
      const point = getQuestionPoint(scorePoints, item.number);
      const value = String(sourceAnswers[item.number] ?? sourceAnswers[String(item.number)] ?? "").trim();
      totalScore += point;

      if (value !== "") {
        answered += 1;
      }

      if (value !== "" && value === item.answer.trim()) {
        correct += 1;
        earnedScore += point;
      }
    });

    return {
      totalScore,
      earnedScore,
      answered,
      correct,
      wrong: Math.max(0, answered - correct),
    };
  }, [answersList, gradedAnswers, isGraded, scorePoints, userAnswers]);

  const currentWorkbookItem = answersList[workbookIndex];
  const currentWorkbookUnitIndex = Math.max(
    0,
    workbookUnits.findIndex((unit) => workbookIndex >= unit.startIndex && workbookIndex <= unit.endIndex),
  );
  const currentWorkbookUnit = workbookUnits[currentWorkbookUnitIndex];
  const currentWorkbookUnitItems = currentWorkbookUnit
    ? answersList.slice(currentWorkbookUnit.startIndex, currentWorkbookUnit.endIndex + 1)
    : answersList;
  const currentWorkbookDisplayNumber = currentWorkbookItem
    ? getWorkbookDisplayQuestionNumber(currentWorkbookItem, workbookIndex)
    : "-";
  const currentWorkbookValue = currentWorkbookItem
    ? userAnswers[currentWorkbookItem.number] ?? ""
    : "";
  const currentWorkbookSubmitted = currentWorkbookItem
    ? workbookSubmitted[currentWorkbookItem.number] ?? false
    : false;
  const isWorkbookAnswerRevealed = (questionNumber: number) =>
    Boolean(revealedWorkbookAnswers[questionNumber] ?? revealedWorkbookAnswers[String(questionNumber)]) ||
    attemptHistory.some(
      (attempt) =>
        attempt.questionNumber === questionNumber &&
        !attempt.isCorrect &&
        attempt.selectedAnswer === "포기",
    );
  const currentWorkbookAnswerRevealed = currentWorkbookItem
    ? isWorkbookAnswerRevealed(currentWorkbookItem.number)
    : false;
  const isWorkbookQuestionLocked = (questionNumber: number) => {
    const target = answersList.find((item) => item.number === questionNumber);
    const value = String(userAnswers[questionNumber] ?? "").trim();
    if (!target) return false;
    if (Boolean(workbookSubmitted[questionNumber]) && value !== "" && value === target.answer.trim()) return true;

    return attemptHistory.some(
      (attempt) =>
        attempt.questionNumber === questionNumber &&
        attempt.isCorrect &&
        attempt.selectedAnswer === target.answer.trim(),
    );
  };
  const currentWorkbookCorrect =
    currentWorkbookItem &&
    currentWorkbookValue.trim() !== "" &&
    currentWorkbookValue.trim() === currentWorkbookItem.answer.trim();
  const currentWorkbookLocked = currentWorkbookItem
    ? isWorkbookQuestionLocked(currentWorkbookItem.number)
    : false;
  const currentWorkbookAnswerBlocked = currentWorkbookLocked || currentWorkbookAnswerRevealed;
  const currentWorkbookRevealPending = currentWorkbookItem
    ? revealingWorkbookQuestion === currentWorkbookItem.number
    : false;
  const currentWorkbookCanRevealAnswer = Boolean(currentWorkbookItem) &&
    !currentWorkbookLocked &&
    !currentWorkbookAnswerRevealed &&
    !currentWorkbookRevealPending;
  const attemptsByQuestion = useMemo(() => {
    const grouped = new Map<number, AnswerAttempt[]>();
    attemptHistory
      .slice()
      .sort((left, right) => {
        const createdDiff = new Date(left.createdAt).getTime() - new Date(right.createdAt).getTime();
        return createdDiff || left.id - right.id;
      })
      .forEach((attempt) => {
        const current = grouped.get(attempt.questionNumber) ?? [];
        current.push(attempt);
        grouped.set(attempt.questionNumber, current);
      });
    return grouped;
  }, [attemptHistory]);
  const wrongAttemptsByQuestion = useMemo(() => {
    const grouped = new Map<number, AnswerAttempt[]>();
    attemptHistory
      .filter((attempt) => !attempt.isCorrect)
      .slice()
      .sort((left, right) => {
        const createdDiff = new Date(left.createdAt).getTime() - new Date(right.createdAt).getTime();
        return createdDiff || left.id - right.id;
      })
      .forEach((attempt) => {
        const current = grouped.get(attempt.questionNumber) ?? [];
        current.push(attempt);
        grouped.set(attempt.questionNumber, current);
      });
    return grouped;
  }, [attemptHistory]);
  const currentWorkbookAttempts = useMemo(
    () => (currentWorkbookItem ? attemptsByQuestion.get(currentWorkbookItem.number) ?? [] : []),
    [attemptsByQuestion, currentWorkbookItem],
  );
  const currentWorkbookWrongAttempts = useMemo(
    () => (currentWorkbookItem ? wrongAttemptsByQuestion.get(currentWorkbookItem.number) ?? [] : []),
    [currentWorkbookItem, wrongAttemptsByQuestion],
  );
  const currentWorkbookWrongChoiceSet = useMemo(
    () => new Set(currentWorkbookWrongAttempts.map((attempt) => attempt.selectedAnswer)),
    [currentWorkbookWrongAttempts],
  );
  const currentWorkbookAttemptStackLabel = currentWorkbookAttempts
    .map((attempt) => `${attempt.selectedAnswer || "포기"}${attempt.isCorrect ? " O" : " X"}`)
    .join(" -> ");
  const disabledChoiceMap = useMemo(() => {
    const result: Record<number, string[]> = {};
    wrongAttemptsByQuestion.forEach((attempts, questionNumber) => {
      const answerKind = answersList.find((item) => item.number === questionNumber)?.kind;
      if (answerKind !== "choice") return;
      result[questionNumber] = Array.from(new Set(attempts.map((attempt) => attempt.selectedAnswer)));
    });
    return result;
  }, [answersList, wrongAttemptsByQuestion]);

  const isWorkbookItemSolved = (
    item: ExtractedAnswer,
    answers: Record<string | number, string>,
    submitted: Record<string | number, boolean>,
  ) => {
    const value = String(answers[item.number] ?? answers[String(item.number)] ?? "").trim();
    const wasSubmitted = Boolean(submitted[item.number] ?? submitted[String(item.number)]);
    if (wasSubmitted && value !== "" && value === item.answer.trim()) return true;

    return attemptHistory.some(
      (attempt) =>
        attempt.questionNumber === item.number &&
        attempt.isCorrect &&
        attempt.selectedAnswer === item.answer.trim(),
    );
  };

  const workbookUnitStats = new Map<string, { entered: number; attempted: number; solved: number; total: number }>();
  workbookUnits.forEach((unit) => {
    const unitItems = answersList.slice(unit.startIndex, unit.endIndex + 1);
    const stats = { entered: 0, attempted: 0, solved: 0, total: unitItems.length };

    unitItems.forEach((item) => {
      const value = String(userAnswers[item.number] ?? userAnswers[String(item.number)] ?? "").trim();
      const submitted = Boolean(workbookSubmitted[item.number] ?? workbookSubmitted[String(item.number)]);
      const attempted = submitted || attemptsByQuestion.has(item.number);

      if (value !== "") stats.entered += 1;
      if (attempted) stats.attempted += 1;
      if (isWorkbookItemSolved(item, userAnswers, workbookSubmitted)) stats.solved += 1;
    });

    workbookUnitStats.set(unit.key, stats);
  });

  const findNextWorkbookUnsolvedIndex = (
    currentIndex: number,
    answers: Record<string | number, string>,
    submitted: Record<string | number, boolean>,
    options: { wrap?: boolean } = {},
  ) => {
    for (let index = currentIndex + 1; index < answersList.length; index += 1) {
      if (!isWorkbookItemSolved(answersList[index], answers, submitted)) {
        return index;
      }
    }

    if (options.wrap) {
      const stopIndex = Math.min(Math.max(currentIndex, 0), answersList.length - 1);
      for (let index = 0; index <= stopIndex; index += 1) {
        if (!isWorkbookItemSolved(answersList[index], answers, submitted)) {
          return index;
        }
      }
    }

    return -1;
  };

  const hasOtherUncheckedWorkbookAnswer = (
    currentQuestionNumber: number,
    answers: Record<string | number, string>,
    submitted: Record<string | number, boolean>,
  ) => answersList.some((item) => {
    if (item.number === currentQuestionNumber) return false;

    const value = String(answers[item.number] ?? answers[String(item.number)] ?? "").trim();
    const wasSubmitted = Boolean(submitted[item.number] ?? submitted[String(item.number)]);
    return value !== "" && !wasSubmitted;
  });

  const findNextOmrUnansweredIndex = (
    currentIndex: number,
    answers: Record<string | number, string>,
  ) => {
    if (answersList.length === 0) return -1;

    for (let offset = 1; offset <= answersList.length; offset += 1) {
      const index = (currentIndex + offset) % answersList.length;
      const item = answersList[index];
      const value = String(answers[item.number] ?? answers[String(item.number)] ?? "").trim();
      if (value === "") {
        return index;
      }
    }

    return -1;
  };

  const isOmrAnswerWrong = (
    item: ExtractedAnswer,
    answers: Record<string | number, string>,
  ) => {
    const value = String(answers[item.number] ?? answers[String(item.number)] ?? "").trim();
    return value !== item.answer.trim();
  };

  const findNextOmrWrongIndex = (
    currentIndex: number,
    answers: Record<string | number, string>,
  ) => {
    if (answersList.length === 0) return -1;

    const safeCurrentIndex = Math.min(Math.max(currentIndex, 0), answersList.length - 1);
    if (isOmrAnswerWrong(answersList[safeCurrentIndex], answers)) {
      return safeCurrentIndex;
    }

    for (let offset = 1; offset < answersList.length; offset += 1) {
      const index = (safeCurrentIndex + offset) % answersList.length;
      if (isOmrAnswerWrong(answersList[index], answers)) {
        return index;
      }
    }

    return -1;
  };

  const getOmrAutoAdvanceIndex = (
    currentIndex: number,
    nextAnswers: Record<string | number, string>,
  ) => {
    if (isGraded) {
      return null;
    }

    const nextUnansweredIndex = findNextOmrUnansweredIndex(currentIndex, nextAnswers);
    return nextUnansweredIndex >= 0 ? nextUnansweredIndex : null;
  };

  const omrCorrectNumberSet = useMemo(
    () => new Set(omrRetrySnapshot.correctNumbers.map((number) => String(number))),
    [omrRetrySnapshot.correctNumbers],
  );
  const hasOmrRetryHistory = useMemo(
    () => omrRetrySnapshot.correctNumbers.length > 0,
    [omrRetrySnapshot.correctNumbers],
  );
  const omrActionLabel = hasOmrRetryHistory || isGraded ? "재채점" : "채점";

  useEffect(() => {
    return () => {
      if (autoGradeTimerRef.current !== null) {
        window.clearTimeout(autoGradeTimerRef.current);
      }
      if (workbookAutoAdvanceTimerRef.current !== null) {
        window.clearTimeout(workbookAutoAdvanceTimerRef.current);
      }
      if (workbookGradeToastTimerRef.current !== null) {
        window.clearTimeout(workbookGradeToastTimerRef.current);
      }
    };
  }, []);

  const clearAutoGradeTimer = () => {
    if (autoGradeTimerRef.current !== null) {
      window.clearTimeout(autoGradeTimerRef.current);
      autoGradeTimerRef.current = null;
    }
  };

  const clearWorkbookAutoAdvanceTimer = () => {
    if (workbookAutoAdvanceTimerRef.current !== null) {
      window.clearTimeout(workbookAutoAdvanceTimerRef.current);
      workbookAutoAdvanceTimerRef.current = null;
    }
  };

  const dismissWorkbookGradeToast = () => {
    if (workbookGradeToastTimerRef.current !== null) {
      window.clearTimeout(workbookGradeToastTimerRef.current);
      workbookGradeToastTimerRef.current = null;
    }
    setWorkbookGradeToast(null);
  };

  const showWorkbookGradeToast = (toast: Omit<WorkbookGradeToast, "id">) => {
    if (workbookGradeToastTimerRef.current !== null) {
      window.clearTimeout(workbookGradeToastTimerRef.current);
    }

    workbookGradeToastIdRef.current += 1;
    setWorkbookGradeToast({
      id: workbookGradeToastIdRef.current,
      ...toast,
    });
    workbookGradeToastTimerRef.current = window.setTimeout(() => {
      setWorkbookGradeToast(null);
      workbookGradeToastTimerRef.current = null;
    }, 8500);
  };

  const clearWorkbookRevealPending = (questionNumber: number) => {
    if (revealingWorkbookQuestionRef.current === questionNumber) {
      revealingWorkbookQuestionRef.current = null;
    }
    setRevealingWorkbookQuestion((current) => (current === questionNumber ? null : current));
  };

  const recordWrongAttemptsForAnswers = (answers: Record<string | number, string>) => {
    if (!user || !activeSheet?.id) return;

    let pendingAttemptHistory = attemptHistory;
    const wrongAnswers = answersList
      .map((item) => {
        const selectedAnswer = String(answers[item.number] ?? answers[String(item.number)] ?? "").trim();
        return { item, selectedAnswer };
      })
      .filter(({ item, selectedAnswer }) => selectedAnswer !== "" && selectedAnswer !== item.answer.trim());

    wrongAnswers.forEach(({ item, selectedAnswer }) => {
      if (isLatestAttemptUnchanged(pendingAttemptHistory, item.number, selectedAnswer, false, studyMode)) {
        return;
      }

      const offlineAttempt = addOfflineAttempt(user.uid, activeSheet.id as number, {
        questionNumber: item.number,
        selectedAnswer,
        isCorrect: false,
        mode: studyMode,
      });
      pendingAttemptHistory = mergeSyncedAttempt(pendingAttemptHistory, offlineAttempt as AnswerAttempt);
      setAttemptHistory((prev) => mergeSyncedAttempt(prev, offlineAttempt as AnswerAttempt));
      void recordAnswerAttempt({
        userId: user.uid,
        sheetId: activeSheet.id as number,
        questionNumber: item.number,
        selectedAnswer,
        mode: studyMode,
      })
        .then((attempt) => {
          const syncedAttempt = attempt as AnswerAttempt;
          saveOfflineAttempts(user.uid, activeSheet.id as number, [
            syncedAttempt,
            ...getOfflineAttempts(user.uid, activeSheet.id as number).filter(
              (item) => item.id !== offlineAttempt.id && item.id !== syncedAttempt.id,
            ),
          ]);
          setAttemptHistory((prev) => mergeSyncedAttempt(prev, syncedAttempt, offlineAttempt.id));
          setOfflineMode(false);
        })
        .catch((error) => {
          console.error(error);
          setOfflineMode(true);
        });
    });
  };

  const gradeOmrAnswers = (answers: Record<string | number, string>) => {
    clearAutoGradeTimer();
    const wasAlreadyGraded = isGraded;
    const nextSnapshot = buildOmrRetrySnapshot(answersList, answers);
    const firstWrongIndex = findFirstWrongAnswerIndex(answersList, answers);
    const nextWrongIndex = wasAlreadyGraded
      ? findNextOmrWrongIndex(omrMobileIndex, answers)
      : firstWrongIndex;
    setOmrRetrySnapshot((previous) => mergeOmrRetrySnapshot(previous, nextSnapshot));
    setIsGraded(true);
    setGradedAnswers(answers);
    recordWrongAttemptsForAnswers(answers);
    if (nextWrongIndex >= 0) {
      moveToOmrMobileIndex(nextWrongIndex);
      setOmrFocusSignal((signal) => signal + 1);
    }
    void syncProgress(answers, true);
  };

  const scheduleAutoGradeIfAllAnswered = (nextAnswers: Record<string | number, string>) => {
    clearAutoGradeTimer();
    if (studyMode === "workbook" || answersList.length === 0) {
      return;
    }

    const allAnswered = answersList.every((item) =>
      String(nextAnswers[item.number] ?? nextAnswers[String(item.number)] ?? "").trim() !== "",
    );
    if (!allAnswered) {
      return;
    }

    autoGradeTimerRef.current = window.setTimeout(() => {
      gradeOmrAnswers(nextAnswers);
    }, 1000);
  };

  const canUpdateOmrAnswer = (questionNumber: number) => {
    if (studyMode === "workbook") return true;
    if (omrCorrectNumberSet.has(String(questionNumber))) return false;

    return true;
  };

  const moveToWorkbookIndex = (nextIndexOrUpdater: number | ((previous: number) => number)) => {
    clearWorkbookAutoAdvanceTimer();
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

  const scheduleWorkbookAdvance = (
    currentIndex: number,
    nextAnswers: Record<string | number, string>,
    nextSubmitted: Record<string | number, boolean>,
    delayMs = WORKBOOK_CORRECT_ADVANCE_DELAY_MS,
    options: { fallbackNext?: boolean } = {},
  ) => {
    clearWorkbookAutoAdvanceTimer();
    if (studyMode !== "workbook" || currentIndex < 0 || answersList.length <= 1) {
      return;
    }

    workbookAutoAdvanceTimerRef.current = window.setTimeout(() => {
      const nextUnsolved = findNextWorkbookUnsolvedIndex(currentIndex, nextAnswers, nextSubmitted, { wrap: true });
      workbookAutoAdvanceTimerRef.current = null;
      if (nextUnsolved >= 0 && nextUnsolved !== currentIndex) {
        moveToWorkbookIndex(nextUnsolved);
        return;
      }
      if (options.fallbackNext && currentIndex < answersList.length - 1) {
        moveToWorkbookIndex(currentIndex + 1);
      }
    }, delayMs);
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
      if (isWorkbookQuestionLocked(num) || isWorkbookAnswerRevealed(num)) {
        return;
      }
    } else if (!canUpdateOmrAnswer(num)) {
      return;
    }

    const currentAnswerIndex = answersList.findIndex((item) => item.number === num);
    const currentAnswerItem = currentAnswerIndex >= 0 ? answersList[currentAnswerIndex] : null;
    const next = { ...userAnswers, [num]: val };
    setUserAnswers(next);
    if (studyMode === "workbook") {
      const nextSubmitted = { ...workbookSubmitted, [num]: false };
      setWorkbookSubmitted(nextSubmitted);
      const shouldAutoAdvance = hasOtherUncheckedWorkbookAnswer(num, userAnswers, workbookSubmitted);
      if (currentAnswerItem?.kind === "choice" && val.trim() !== "" && shouldAutoAdvance) {
        scheduleWorkbookAdvance(currentAnswerIndex, next, nextSubmitted, 180);
      }
    }
    const nextGradedState = studyMode === "workbook" ? workbookStats.complete : false;
    void syncProgress(next, nextGradedState);
    scheduleAutoGradeIfAllAnswered(next);
  };

  const updateWorkbookAnswerKind = (questionNumber: number, kind: "choice" | "short") => {
    if (!user || !activeSheet?.id) return;
    if (isWorkbookQuestionLocked(questionNumber)) return;
    if (isWorkbookAnswerRevealed(questionNumber)) return;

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
    clearWorkbookAutoAdvanceTimer();
    const sheetId = activeSheet.id;
    if (currentWorkbookSubmitted) return;
    if (currentWorkbookAnswerBlocked) return;
    const submittedAnswer = currentWorkbookValue.trim();
    if (!submittedAnswer) {
      alert("답을 먼저 입력해 주세요.");
      return;
    }

    const isCorrectNow = submittedAnswer === currentWorkbookItem.answer.trim();
    const nextAnswers = isCorrectNow
      ? userAnswers
      : {
          ...userAnswers,
          [currentWorkbookItem.number]: "",
        };
    const nextSubmitted = {
      ...workbookSubmitted,
      [currentWorkbookItem.number]: true,
    };
    if (!isCorrectNow) {
      setUserAnswers(nextAnswers);
    }
    setWorkbookSubmitted(nextSubmitted);
    const willComplete = answersList.every((item) => {
      const value = (nextAnswers[item.number] ?? "").trim();
      return item.number === currentWorkbookItem.number
        ? submittedAnswer === item.answer.trim()
        : value !== "" && value === item.answer.trim();
    });
    void syncProgress(nextAnswers, willComplete);
    if (!isLatestAttemptUnchanged(attemptHistory, currentWorkbookItem.number, submittedAnswer, isCorrectNow, "workbook")) {
      const offlineAttempt = addOfflineAttempt(user.uid, sheetId, {
        questionNumber: currentWorkbookItem.number,
        selectedAnswer: submittedAnswer,
        isCorrect: isCorrectNow,
        mode: "workbook",
      });
      setAttemptHistory((prev) => mergeSyncedAttempt(prev, offlineAttempt as AnswerAttempt));
      void recordAnswerAttempt({
        userId: user.uid,
        sheetId,
        questionNumber: currentWorkbookItem.number,
        selectedAnswer: submittedAnswer,
        mode: "workbook",
      })
        .then((attempt) => {
          const syncedAttempt = attempt as AnswerAttempt;
          saveOfflineAttempts(user.uid, sheetId, [
            syncedAttempt,
            ...getOfflineAttempts(user.uid, sheetId).filter(
              (item) => item.id !== offlineAttempt.id && item.id !== syncedAttempt.id,
            ),
          ]);
          setAttemptHistory((prev) => mergeSyncedAttempt(prev, syncedAttempt, offlineAttempt.id));
          setOfflineMode(false);
        })
        .catch((error) => {
          console.error(error);
          setOfflineMode(true);
        });
    }

    if (isCorrectNow) {
      scheduleWorkbookAdvance(workbookIndex, nextAnswers, nextSubmitted, WORKBOOK_CORRECT_ADVANCE_DELAY_MS, {
        fallbackNext: true,
      });
    }
  };

  const gradeAllWorkbookAnswers = async () => {
    if (!user || !activeSheet?.id || gradingAllWorkbook) return;

    const sheetId = activeSheet.id;
    const targets = answersList
      .map((item) => {
        const selectedAnswer = String(userAnswers[item.number] ?? userAnswers[String(item.number)] ?? "").trim();
        return { item, selectedAnswer };
      })
      .filter(
        ({ item, selectedAnswer }) =>
          selectedAnswer !== "" &&
          !isWorkbookQuestionLocked(item.number) &&
          !isWorkbookAnswerRevealed(item.number),
      );

    if (targets.length === 0) {
      alert("채점할 입력 답안이 없습니다.");
      return;
    }

    setGradingAllWorkbook(true);
    const nextAnswers = { ...userAnswers };
    const nextSubmitted = { ...workbookSubmitted };
    const attemptRecords: Array<{ item: ExtractedAnswer; selectedAnswer: string; offlineAttempt: AnswerAttempt }> = [];
    const offlineAttempts: AnswerAttempt[] = [];
    let pendingAttemptHistory = attemptHistory;

    const gradedTargets = targets.map(({ item, selectedAnswer }) => ({
      item,
      selectedAnswer,
      isCorrect: selectedAnswer === item.answer.trim(),
    }));
    const correctCount = gradedTargets.filter((target) => target.isCorrect).length;
    const wrongTargets = gradedTargets.filter((target) => !target.isCorrect);

    gradedTargets.forEach(({ item, selectedAnswer, isCorrect }) => {
      nextSubmitted[item.number] = true;
      if (!isCorrect) {
        nextAnswers[item.number] = "";
      }

      if (isLatestAttemptUnchanged(pendingAttemptHistory, item.number, selectedAnswer, isCorrect, "workbook")) {
        return;
      }

      const offlineAttempt = addOfflineAttempt(user.uid, sheetId, {
        questionNumber: item.number,
        selectedAnswer,
        isCorrect,
        mode: "workbook",
      }) as AnswerAttempt;
      offlineAttempts.push(offlineAttempt);
      attemptRecords.push({ item, selectedAnswer, offlineAttempt });
      pendingAttemptHistory = mergeSyncedAttempt(pendingAttemptHistory, offlineAttempt);
    });

    const willComplete = answersList.every((item) => {
      const value = String(nextAnswers[item.number] ?? nextAnswers[String(item.number)] ?? "").trim();
      return value !== "" && value === item.answer.trim();
    });

    setUserAnswers(nextAnswers);
    setWorkbookSubmitted(nextSubmitted);
    if (offlineAttempts.length > 0) {
      setAttemptHistory(pendingAttemptHistory);
    }
    void syncProgress(nextAnswers, willComplete);

    try {
      const serverAttempts = await Promise.all(
        attemptRecords.map(({ item, selectedAnswer }) =>
          recordAnswerAttempt({
            userId: user.uid,
            sheetId,
            questionNumber: item.number,
            selectedAnswer,
            mode: "workbook",
          }),
        ),
      );
      const syncedAttempts = serverAttempts as AnswerAttempt[];
      if (syncedAttempts.length > 0) {
        saveOfflineAttempts(
          user.uid,
          sheetId,
          syncedAttempts.reduce<AnswerAttempt[]>(
            (attempts, attempt, index) =>
              mergeSyncedAttempt(attempts, attempt, attemptRecords[index].offlineAttempt.id),
            getOfflineAttempts(user.uid, sheetId),
          ),
        );
        setAttemptHistory((prev) =>
          syncedAttempts.reduce<AnswerAttempt[]>(
            (attempts, attempt, index) =>
              mergeSyncedAttempt(attempts, attempt, attemptRecords[index].offlineAttempt.id),
            prev,
          ),
        );
        setOfflineMode(false);
      }
    } catch (error) {
      console.error(error);
      setOfflineMode(true);
    } finally {
      setGradingAllWorkbook(false);
    }

    const firstWrongIndex = wrongTargets.length > 0
      ? answersList.findIndex((item) => item.number === wrongTargets[0].item.number)
      : -1;
    const nextIndex = firstWrongIndex >= 0
      ? firstWrongIndex
      : findNextWorkbookUnsolvedIndex(workbookIndex, nextAnswers, nextSubmitted, { wrap: true });
    if (nextIndex >= 0) {
      moveToWorkbookIndex(nextIndex);
    }
    showWorkbookGradeToast({
      correctCount,
      wrongNumbers: wrongTargets.map(({ item }) => item.number),
      firstWrongIndex: nextIndex >= 0 ? nextIndex : null,
    });
  };

  const revealCurrentWorkbookAnswer = () => {
    if (!currentWorkbookItem || !user || !activeSheet?.id) return;
    const sheetId = activeSheet.id;
    const questionNumber = currentWorkbookItem.number;
    if (!currentWorkbookCanRevealAnswer || revealingWorkbookQuestionRef.current === questionNumber) return;

    revealingWorkbookQuestionRef.current = questionNumber;
    setRevealingWorkbookQuestion(questionNumber);
    if (!confirm("이 문제를 포기 처리하고 정답을 확인할까요?")) {
      clearWorkbookRevealPending(questionNumber);
      return;
    }

    clearWorkbookAutoAdvanceTimer();
    const nextAnswers = {
      ...userAnswers,
      [questionNumber]: "",
    };
    const nextSubmitted = {
      ...workbookSubmitted,
      [questionNumber]: true,
    };

    setUserAnswers(nextAnswers);
    setWorkbookSubmitted(nextSubmitted);
    setRevealedWorkbookAnswers((prev) => ({ ...prev, [questionNumber]: true }));
    void syncProgress(nextAnswers, false);

    if (!isLatestAttemptUnchanged(attemptHistory, questionNumber, "포기", false, "workbook")) {
      const offlineAttempt = addOfflineAttempt(user.uid, sheetId, {
        questionNumber,
        selectedAnswer: "포기",
        isCorrect: false,
        mode: "workbook",
      });
      setAttemptHistory((prev) => mergeSyncedAttempt(prev, offlineAttempt as AnswerAttempt));
      void recordAnswerAttempt({
        userId: user.uid,
        sheetId,
        questionNumber,
        selectedAnswer: "포기",
        mode: "workbook",
      })
        .then((attempt) => {
          const syncedAttempt = attempt as AnswerAttempt;
          saveOfflineAttempts(user.uid, sheetId, [
            syncedAttempt,
            ...getOfflineAttempts(user.uid, sheetId).filter(
              (item) => item.id !== offlineAttempt.id && item.id !== syncedAttempt.id,
            ),
          ]);
          setAttemptHistory((prev) => mergeSyncedAttempt(prev, syncedAttempt, offlineAttempt.id));
          setOfflineMode(false);
        })
        .catch((error) => {
          console.error(error);
          setOfflineMode(true);
        })
        .finally(() => {
          clearWorkbookRevealPending(questionNumber);
        });
      return;
    }

    clearWorkbookRevealPending(questionNumber);
  };

  const handleClearAttemptStack = async (questionNumber: number) => {
    if (!user || !activeSheet?.id || clearingAttemptQuestion !== null) return;
    setClearingAttemptQuestion(questionNumber);
    clearWorkbookRevealPending(questionNumber);
    clearOfflineAttempts(user.uid, activeSheet.id, questionNumber);
    setAttemptHistory((prev) => prev.filter((attempt) => attempt.questionNumber !== questionNumber));
    setWorkbookSubmitted((prev) => ({ ...prev, [questionNumber]: false }));
    setRevealedWorkbookAnswers((prev) => {
      const next = { ...prev };
      delete next[questionNumber];
      delete next[String(questionNumber)];
      return next;
    });
    try {
      await clearAnswerAttemptHistory({
        userId: user.uid,
        sheetId: activeSheet.id,
        questionNumber,
      });
      setOfflineMode(false);
    } catch (error) {
      console.error(error);
      setOfflineMode(true);
    } finally {
      setClearingAttemptQuestion(null);
    }
  };

  const handleClearCurrentAttemptStack = async () => {
    if (!currentWorkbookItem) return;
    await handleClearAttemptStack(currentWorkbookItem.number);
  };

  const handleClearAllSelectionData = async () => {
    if (!user || !activeSheet?.id || clearingAllData) return;
    if (!confirm("이 정답지의 입력 답안과 오답 기록을 모두 지울까요?")) return;

    const emptyAnswers = Object.fromEntries(answersList.map((item) => [item.number, ""]));
    setClearingAllData(true);
    clearOfflineAttempts(user.uid, activeSheet.id);
    saveOfflineProgress(user.uid, activeSheet.id, {
      userAnswers: emptyAnswers,
      isGraded: false,
      scorePoints,
    }, { pendingSync: true });
    try {
      clearAutoGradeTimer();
      await Promise.all([
        saveUserProgress(user.uid, activeSheet.id, emptyAnswers, false, scorePoints),
        clearAnswerAttemptHistory({
          userId: user.uid,
          sheetId: activeSheet.id,
        }),
      ]);

      setUserAnswers(emptyAnswers);
      setGradedAnswers({});
      setIsGraded(false);
      setWorkbookSubmitted({});
      setRevealedWorkbookAnswers({});
      setAttemptHistory([]);
      revealingWorkbookQuestionRef.current = null;
      setRevealingWorkbookQuestion(null);
      setOmrRetrySnapshot(createEmptyOmrRetrySnapshot());
      moveToWorkbookIndex(0);
      moveToOmrMobileIndex(0);
      saveOfflineProgress(user.uid, activeSheet.id, {
        userAnswers: emptyAnswers,
        isGraded: false,
        scorePoints,
      });
      setOfflineMode(false);
    } catch (error) {
      console.error(error);
      setUserAnswers(emptyAnswers);
      setGradedAnswers({});
      setIsGraded(false);
      setWorkbookSubmitted({});
      setRevealedWorkbookAnswers({});
      setAttemptHistory([]);
      revealingWorkbookQuestionRef.current = null;
      setRevealingWorkbookQuestion(null);
      setOmrRetrySnapshot(createEmptyOmrRetrySnapshot());
      moveToWorkbookIndex(0);
      moveToOmrMobileIndex(0);
      setOfflineMode(true);
    } finally {
      setClearingAllData(false);
    }
  };

  const moveWorkbook = (direction: -1 | 1) => {
    moveToWorkbookIndex((prev) => prev + direction);
  };

  const moveToWorkbookUnit = (unitIndex: number) => {
    const targetUnit = workbookUnits[unitIndex];
    if (!targetUnit) return;
    moveToWorkbookIndex(targetUnit.startIndex);
  };

  const moveWorkbookUnit = (direction: -1 | 1) => {
    moveToWorkbookUnit(currentWorkbookUnitIndex + direction);
  };

  const handleNextWorkbook = () => {
    const nextUnsolved = findNextWorkbookUnsolvedIndex(workbookIndex, userAnswers, workbookSubmitted);
    if (nextUnsolved >= 0) {
      moveToWorkbookIndex(nextUnsolved);
    } else {
      moveWorkbook(1);
    }
  };

  const activeOmrItem = studyMode === "workbook" ? null : answersList[omrMobileIndex];
  const activeOmrWrongAttempts = activeOmrItem
    ? wrongAttemptsByQuestion.get(activeOmrItem.number) ?? []
    : [];
  const activeOmrWrongStackLabel = activeOmrWrongAttempts.map((attempt) => attempt.selectedAnswer).join(" -> ");
  const workbookToastTarget =
    workbookGradeToast?.firstWrongIndex !== null && workbookGradeToast?.firstWrongIndex !== undefined
      ? answersList[workbookGradeToast.firstWrongIndex]
      : null;

  if (loading || !activeSheet) {
    return <BidapLoading message="답안카드를 꺼내는 중..." />;
  }

  return (
    <main className="min-h-screen bg-[#f1f2ec] p-3 lg:p-8 flex flex-col items-center">
      {workbookGradeToast && (
        <div
          key={workbookGradeToast.id}
          role="status"
          aria-live="polite"
          className="fixed inset-x-3 bottom-20 z-[80] mx-auto max-w-md border border-[#214832] bg-white p-4 shadow-xl sm:bottom-6"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-black text-[#101612]">
                {workbookGradeToast.correctCount}개 맞았어요
              </p>
              <p className="mt-1 text-xs font-bold leading-5 text-[#566158]">
                {workbookGradeToast.wrongNumbers.length > 0
                  ? `${formatWrongNumbers(workbookGradeToast.wrongNumbers)} 틀렸어요.`
                  : "틀린 문제가 없어요."}
              </p>
            </div>
            <button
              type="button"
              onClick={dismissWorkbookGradeToast}
              className="h-8 w-8 shrink-0 border border-[#cfd7cc] bg-white text-sm font-black text-[#566158] hover:bg-[#f1f4ef]"
              aria-label="채점 알림 닫기"
            >
              ×
            </button>
          </div>
          {workbookToastTarget && (
            <button
              type="button"
              onClick={() => {
                if (workbookGradeToast.firstWrongIndex !== null) {
                  moveToWorkbookIndex(workbookGradeToast.firstWrongIndex);
                }
                dismissWorkbookGradeToast();
              }}
              className="mt-3 h-10 w-full border border-[#214832] bg-[#214832] px-3 text-xs font-black text-white hover:bg-[#153021]"
            >
              {workbookToastTarget.number}번으로 이동하기
            </button>
          )}
        </div>
      )}
      {offlineMode && (
        <div className="mb-3 w-full max-w-7xl border border-[#bdd8c2] bg-[#eef6e9] px-4 py-3 text-sm font-bold leading-6 text-[#214832]">
          오프라인 저장본으로 풀이 중입니다. 입력한 답과 진행률은 이 기기에 먼저 저장됩니다.
        </div>
      )}
      {/* 상단 가이드 제어 바 */}
      <div className="w-full max-w-7xl mb-3 bg-white border border-[#cfd7cc] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs lg:p-4">
        <div className="w-full min-w-0 sm:w-auto">
          <span className="text-xs font-bold text-[#566158]">학습 과목명: {examineeSubject}</span>
          <h2 className="truncate text-base font-black text-[#101612] sm:text-lg">{activeSheet.title} ({answersList.length}문항)</h2>
        </div>

        <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap sm:items-center">
          {studyMode !== "workbook" && (
            <div className="col-span-2 border border-[#214832] bg-[#f8fbf5] px-3 py-2 text-right sm:min-w-44 sm:text-left">
              <p className="text-[10px] font-black text-[#566158]">
                {studyMode === "mock" ? "모의고사 총점" : "시험지 총점"}
              </p>
              <p className="mt-0.5 text-base font-black text-[#214832]">
                {isGraded ? `${scoreSummary.earnedScore} / ${scoreSummary.totalScore}점` : `총점 ${scoreSummary.totalScore}점`}
              </p>
              {isGraded && (
                <p className="mt-0.5 text-[10px] font-bold text-[#667067]">
                  정답 {scoreSummary.correct} · 오답 {scoreSummary.wrong} · 입력 {scoreSummary.answered}/{answersList.length}
                </p>
              )}
            </div>
          )}
          {studyMode !== "workbook" && (
            <button
              onClick={() => gradeOmrAnswers(userAnswers)}
              className="h-11 bg-[#214832] px-3 text-xs font-bold text-white hover:bg-[#153021] cursor-pointer sm:h-auto sm:px-4 sm:py-2"
            >
              {omrActionLabel}
            </button>
          )}
          {studyMode === "workbook" && (
            <button
              type="button"
              onClick={() => void gradeAllWorkbookAnswers()}
              disabled={gradingAllWorkbook}
              className="h-11 border border-[#214832] bg-[#214832] px-3 text-xs font-bold text-white hover:bg-[#153021] cursor-pointer disabled:cursor-wait disabled:opacity-45 sm:h-auto sm:px-4 sm:py-2"
            >
              {gradingAllWorkbook ? "채점 중" : "모두 채점하기"}
            </button>
          )}

          <button
            type="button"
            onClick={() => void handleClearAllSelectionData()}
            disabled={clearingAllData}
            className="h-11 border border-[#a8201a] bg-white px-3 text-xs font-bold text-[#a8201a] hover:bg-red-50 cursor-pointer disabled:cursor-wait disabled:opacity-45 sm:h-auto sm:px-4 sm:py-2"
          >
            {clearingAllData ? "지우는 중" : "선택 지우기"}
          </button>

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
                {currentWorkbookItem?.unitName && (
                  <p className="mt-1 inline-flex rounded-full bg-[#eef6e9] px-2 py-1 text-xs font-black text-[#214832]">
                    {currentWorkbookItem.unitName}
                  </p>
                )}
                <h3 className="mt-1 text-3xl font-black text-[#101612] sm:text-xl">
                  {currentWorkbookDisplayNumber}번 문제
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
                    disabled={currentWorkbookAnswerBlocked}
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

            {workbookUnits.length > 1 && currentWorkbookUnit && (
              <div className="mt-4 border-b border-[#dfe4dc] pb-4">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="text-[11px] font-black text-[#667067]">단원 페이지</p>
                    <p className="mt-1 text-sm font-black text-[#214832]">
                      {currentWorkbookUnitIndex + 1}/{workbookUnits.length} · {currentWorkbookUnit.name}
                    </p>
                  </div>
                  <div className="grid grid-cols-2 gap-2 sm:flex">
                    <button
                      type="button"
                      onClick={() => moveWorkbookUnit(-1)}
                      disabled={currentWorkbookUnitIndex === 0}
                      className="h-10 border border-[#cfd7cc] bg-white px-3 text-xs font-black text-[#566158] disabled:opacity-40"
                    >
                      이전 단원
                    </button>
                    <button
                      type="button"
                      onClick={() => moveWorkbookUnit(1)}
                      disabled={currentWorkbookUnitIndex === workbookUnits.length - 1}
                      className="h-10 border border-[#cfd7cc] bg-white px-3 text-xs font-black text-[#566158] disabled:opacity-40"
                    >
                      다음 단원
                    </button>
                  </div>
                </div>
                <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
                  {workbookUnits.map((unit, unitIndex) => {
                    const stats = workbookUnitStats.get(unit.key);
                    const isCurrentUnit = unitIndex === currentWorkbookUnitIndex;

                    return (
                      <button
                        key={unit.key}
                        type="button"
                        onClick={() => moveToWorkbookUnit(unitIndex)}
                        className={`min-w-[138px] border px-3 py-2 text-left transition ${
                          isCurrentUnit
                            ? "border-[#214832] bg-[#214832] text-white shadow-sm"
                            : "border-[#dfe4dc] bg-[#fbfcfa] text-[#566158] hover:border-[#9fbd9b] hover:bg-white"
                        }`}
                      >
                        <p className="truncate text-xs font-black">{unit.name}</p>
                        <p className={`mt-1 text-[10px] font-bold ${isCurrentUnit ? "text-white/80" : "text-[#667067]"}`}>
                          {stats?.solved ?? 0}/{stats?.total ?? unit.total} 정답 · {stats?.attempted ?? 0} 채점
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {currentWorkbookItem && (
              <div className="py-6 sm:py-8">
                {currentWorkbookItem.kind === "choice" ? (
                  <div className="grid grid-cols-5 gap-2 sm:max-w-md">
                    {[1, 2, 3, 4, 5].map((choice) => {
                      const value = String(choice);
                      const selected = currentWorkbookValue === value;
                      const previouslyWrong = currentWorkbookWrongChoiceSet.has(value);
                      return (
                        <button
                          key={choice}
                          type="button"
                          onClick={() => updateAnswer(currentWorkbookItem.number, selected ? "" : value)}
                          disabled={currentWorkbookAnswerBlocked || previouslyWrong}
                          className={`relative h-16 border-2 text-xl font-black transition cursor-pointer disabled:cursor-not-allowed sm:h-14 sm:text-lg ${
                            previouslyWrong
                              ? "border-[#cfd7cc] bg-[#eef1ec] text-[#8a948d] opacity-80 line-through"
                              : selected
                              ? "border-[#214832] bg-[#214832] text-white"
                              : "border-[#cbd5e1] bg-[#f8fafc] text-[#1e293b] hover:bg-white"
                          }`}
                        >
                          {choice}
                          {previouslyWrong && (
                            <span className="absolute inset-x-1 bottom-1 truncate text-[9px] font-black leading-none no-underline">
                              내가 선택
                            </span>
                          )}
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
                    disabled={currentWorkbookAnswerBlocked}
                    className="h-16 w-full max-w-md border-2 border-[#cbd5e1] bg-[#f8fafc] px-4 text-center font-mono text-xl font-black focus:border-[#214832] focus:outline-hidden disabled:cursor-not-allowed disabled:opacity-70 sm:h-14 sm:text-lg"
                  />
                )}

                {currentWorkbookAttempts.length > 0 && (
                  <div className="mt-4 border border-[#dfe4dc] bg-[#fbfcfa] p-3">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0">
                        <p className="text-[11px] font-black text-[#667067]">이 문제 시도 기록</p>
                        <p className="mt-1 break-words font-mono text-base font-black text-[#214832]">
                          {currentWorkbookAttemptStackLabel}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleClearCurrentAttemptStack()}
                        disabled={clearingAttemptQuestion === currentWorkbookItem.number}
                        className="h-10 shrink-0 border border-[#a8201a] bg-white px-3 text-xs font-black text-[#a8201a] disabled:cursor-wait disabled:opacity-45"
                      >
                        {clearingAttemptQuestion === currentWorkbookItem.number ? "지우는 중" : "기록 지우기"}
                      </button>
                    </div>
                  </div>
                )}

                <div className="mt-5 min-h-16">
                  {currentWorkbookAnswerRevealed ? (
                    <div className="border border-amber-300 bg-amber-50 px-4 py-3 text-base font-black text-amber-700 sm:text-sm">
                      답을 포기하고 확인했습니다. 정답은 <span className="font-mono">{currentWorkbookItem.answer}</span> 입니다.
                    </div>
                  ) : currentWorkbookSubmitted && (
                    currentWorkbookCorrect ? (
                      <div className={`border px-4 py-3 text-base font-black sm:text-sm ${
                        currentWorkbookWrongAttempts.length > 0
                          ? "border-orange-300 bg-orange-50 text-orange-700"
                          : "border-emerald-300 bg-emerald-50 text-emerald-700"
                      }`}>
                        {currentWorkbookWrongAttempts.length > 0
                          ? "O 다시 풀어 맞췄습니다. 1초 뒤 다음 미완료 문제로 이동합니다."
                          : "O 정답입니다. 1초 뒤 다음 미완료 문제로 이동합니다."}
                      </div>
                    ) : (
                      <div className="border border-rose-300 bg-rose-50 px-4 py-3 text-base font-black text-rose-600 sm:text-sm">
                        X 오답입니다. 답을 바꾸고 이 페이지에서 다시 채점할 수 있습니다.
                      </div>
                    )
                  )}
                </div>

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
                    disabled={currentWorkbookSubmitted || currentWorkbookAnswerBlocked || !currentWorkbookValue.trim()}
                    className="px-5 py-2 bg-[#214832] text-white text-xs font-bold hover:bg-[#153021] cursor-pointer disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    이 문제 채점
                  </button>
                  <button
                    type="button"
                    onClick={revealCurrentWorkbookAnswer}
                    disabled={!currentWorkbookCanRevealAnswer}
                    className="px-5 py-2 border border-amber-400 bg-amber-50 text-xs font-bold text-amber-700 hover:bg-amber-100 cursor-pointer disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    {currentWorkbookRevealPending ? "확인 중" : "답 포기하고 확인"}
                  </button>
                  <button
                    type="button"
                    onClick={handleNextWorkbook}
                    disabled={workbookIndex === answersList.length - 1}
                    className="px-4 py-2 border border-[#cfd7cc] bg-white text-xs font-bold text-[#566158] disabled:opacity-40 cursor-pointer"
                  >
                    다음
                  </button>
                </div>

                <div className="fixed inset-x-0 bottom-0 z-30 border-t border-[#cfd7cc] bg-white p-3 shadow-lg sm:hidden">
                  <div className="grid grid-cols-[48px_1fr_1fr_48px] gap-2">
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
                      disabled={currentWorkbookSubmitted || currentWorkbookAnswerBlocked || !currentWorkbookValue.trim()}
                      className="h-12 border border-[#214832] bg-[#214832] text-sm font-black text-white disabled:opacity-45"
                    >
                      이 문제 채점
                    </button>
                    <button
                      type="button"
                      onClick={revealCurrentWorkbookAnswer}
                      disabled={!currentWorkbookCanRevealAnswer}
                      className="h-12 border border-amber-400 bg-amber-50 text-sm font-black text-amber-700 disabled:opacity-45"
                    >
                      {currentWorkbookRevealPending ? "확인 중" : "포기 확인"}
                    </button>
                    <button
                      type="button"
                      onClick={handleNextWorkbook}
                      disabled={workbookIndex === answersList.length - 1}
                      className="h-12 border border-[#214832] bg-white text-sm font-black text-[#214832] disabled:opacity-40"
                    >
                      다음
                    </button>
                  </div>
                </div>
              </div>
            )}
          </section>

          <aside className="bg-white border border-[#cfd7cc] p-4 shadow-xs sm:p-5">
            <h3 className="text-sm font-black text-[#101612]">문제집 진행</h3>
            <div className="mt-4 grid grid-cols-3 gap-2 text-center">
              <div className="border border-[#dfe4dc] bg-[#f8fafc] p-3">
                <p className="text-lg font-black">{workbookStats.entered}</p>
                <p className="mt-1 text-[10px] font-bold text-[#667067]">입력</p>
              </div>
              <div className="border border-[#dfe4dc] bg-[#f8fafc] p-3">
                <p className="text-lg font-black text-[#214832]">{workbookStats.attempted}</p>
                <p className="mt-1 text-[10px] font-bold text-[#667067]">채점</p>
              </div>
              <div className="border border-[#dfe4dc] bg-[#f8fafc] p-3">
                <p className="text-lg font-black text-[#566158]">{workbookStats.remaining}</p>
                <p className="mt-1 text-[10px] font-bold text-[#667067]">미입력</p>
              </div>
            </div>

            <div className="mt-3 border border-[#dfe4dc] bg-[#fbfcfa] px-3 py-2 text-xs font-black text-[#566158]">
              전체 문항 {workbookStats.total}개 · 시도 기록 {attemptHistory.length}개
            </div>
            {currentWorkbookUnit && (
              <div className="mt-3 border border-[#cfe0d3] bg-[#eef6e9] px-3 py-2">
                <p className="truncate text-xs font-black text-[#214832]">{currentWorkbookUnit.name}</p>
                <p className="mt-0.5 text-[11px] font-bold text-[#4d7a5e]">
                  단원 {currentWorkbookUnitIndex + 1}/{workbookUnits.length} · {currentWorkbookUnit.total}문항
                </p>
              </div>
            )}
            <div className="mt-5 grid grid-cols-4 gap-2 min-[420px]:grid-cols-5 sm:grid-cols-4">
              {currentWorkbookUnitItems.map((item, unitItemIndex) => {
                const index = currentWorkbookUnit ? currentWorkbookUnit.startIndex + unitItemIndex : unitItemIndex;
                const value = String(userAnswers[item.number] ?? userAnswers[String(item.number)] ?? "").trim();
                const submitted = workbookSubmitted[item.number] ?? false;
                const solved = isWorkbookItemSolved(item, userAnswers, workbookSubmitted);
                const hadWrongAttempt = wrongAttemptsByQuestion.has(item.number);
                const attempted = submitted || attemptsByQuestion.has(item.number);
                const displayQuestionNumber = getWorkbookDisplayQuestionNumber(item, index);
                const isCurrent = workbookIndex === index;
                return (
                  <button
                    key={item.number}
                    type="button"
                    onClick={() => moveToWorkbookIndex(index)}
                    className={`relative flex aspect-[3/4] min-h-16 flex-col items-center justify-between border px-1.5 py-2 text-xs font-black shadow-xs transition cursor-pointer sm:min-h-18 sm:text-[10px] ${
                      isCurrent
                        ? "scale-[1.04] border-[#f59e0b] ring-4 ring-[#f59e0b]/40 ring-offset-1"
                        : ""
                    } ${
                      solved && hadWrongAttempt
                        ? "border-orange-400 bg-orange-100 text-orange-800"
                        : solved
                        ? "bg-[#214832] border-[#214832] text-white"
                        : attempted
                          ? "border-rose-300 bg-rose-50 text-rose-700"
                        : value
                          ? "bg-slate-700 border-slate-700 text-white"
                          : "bg-[#f8fafc] border-[#cbd5e1] text-[#566158]"
                    }`}
                    title={item.unitName ? `${item.unitName} ${displayQuestionNumber}번` : `${item.number}번`}
                  >
                    {isCurrent && (
                      <span className="absolute -top-2 left-1/2 -translate-x-1/2 border border-[#f59e0b] bg-[#fffbeb] px-1.5 py-0.5 text-[8px] font-black leading-none text-[#9a3412] shadow-xs">
                        현재
                      </span>
                    )}
                    <span className="w-full truncate text-[9px] font-black opacity-75">
                      {item.unitName ?? "문제"}
                    </span>
                    <span className="text-lg leading-none sm:text-base">{displayQuestionNumber}</span>
                    <span className="text-[9px] font-black opacity-75">
                      {solved && hadWrongAttempt ? "재정답" : solved ? "정답" : attempted ? "오답" : value ? "입력" : "대기"}
                    </span>
                  </button>
                );
              })}
            </div>
          </aside>
        </div>
      ) : (
        <div className="w-full">
          {activeOmrItem && activeOmrWrongAttempts.length > 0 && (
            <div className="mx-auto mb-3 w-full max-w-7xl border border-[#dfe4dc] bg-white p-3 shadow-xs">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="text-[11px] font-black text-[#667067]">{activeOmrItem.number}번 오답 기록</p>
                  <p className="mt-1 break-words font-mono text-base font-black text-[#a8201a]">
                    {activeOmrWrongStackLabel}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleClearAttemptStack(activeOmrItem.number)}
                  disabled={clearingAttemptQuestion === activeOmrItem.number}
                  className="h-10 shrink-0 border border-[#a8201a] bg-white px-3 text-xs font-black text-[#a8201a] disabled:cursor-wait disabled:opacity-45"
                >
                  {clearingAttemptQuestion === activeOmrItem.number ? "지우는 중" : "기록 지우기"}
                </button>
              </div>
            </div>
          )}
          <OmrLayout
            mode="grading"
            palette={BLACK_OMR_THEME}
            title={examineeTitle}
            setTitle={setExamineeTitle}
            subject={examineeSubject}
            setSubject={setExamineeSubject}
            answersList={answersList}
            userAnswers={userAnswers}
            gradedAnswers={gradedAnswers}
            onChangeAnswer={updateAnswer}
            isGraded={isGraded}
            answersLocked={false}
            disabledChoiceMap={disabledChoiceMap}
            lockedQuestionNumbers={omrRetrySnapshot.correctNumbers}
            actionLabel={omrActionLabel}
            statusLabel={isGraded ? "채점 완료" : "채점 대기"}
            onAction={() => gradeOmrAnswers(userAnswers)}
            period={period}
            setPeriod={setPeriod}
            mobileActiveIndex={omrMobileIndex}
            onMobileActiveIndexChange={moveToOmrMobileIndex}
            focusActiveQuestionSignal={omrFocusSignal}
            getAutoAdvanceIndex={getOmrAutoAdvanceIndex}
          />
        </div>
      )}
    </main>
  );
}
