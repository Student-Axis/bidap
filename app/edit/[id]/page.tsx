"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { onAuthStateChanged, User } from "firebase/auth";
import { getUserSheets, updateAnswerSheet } from "@/app/actions";
import { auth } from "@/lib/firebase";
import OmrLayout from "@/components/OmrLayout";

type ExtractedAnswer = {
  number: number;
  answer: string;
  kind: "choice" | "short";
  confidence: number;
  column: number;
};

type SheetPurpose = "workbook" | "mock" | "exam";
type MockSubject = "korean" | "math" | "english" | "history" | "inquiry";
type ExamPointMode = "one" | "two" | "three" | "hundred" | "custom";
type ScorePointValue = number | "";

type ScanResult = {
  id?: number;
  title: string;
  pageLabel: string;
  columns: number;
  answers: ExtractedAnswer[];
  warnings: string[];
  ocrText?: string;
  purpose?: SheetPurpose;
  mockSubject?: MockSubject;
  defaultScorePoints?: Record<number, number> | null;
};

const BLACK_OMR_THEME = {
  primary: "border-[#1e293b] text-[#1e293b]",
  fillBg: "bg-[#1e293b]",
  accentBg: "bg-[#f8fafc]",
  solidText: "text-[#1e293b]",
  cellBorder: "border-[#cbd5e1]",
};

const EXAM_POINT_MODE_LABELS: Record<ExamPointMode, string> = {
  one: "전체 1점",
  two: "전체 2점",
  three: "전체 3점",
  hundred: "100점으로 맞추기",
  custom: "문항별 직접 입력",
};

function getPointByMode(mode: Exclude<ExamPointMode, "hundred" | "custom">) {
  return {
    one: 1,
    two: 2,
    three: 3,
  }[mode];
}

function buildUniformScorePoints(answers: ExtractedAnswer[], point: number) {
  return Object.fromEntries(answers.map((item) => [item.number, point]));
}

function syncExamScorePoints(
  answers: ExtractedAnswer[],
  mode: ExamPointMode,
  previous: Record<number, ScorePointValue> = {},
) {
  if (mode === "hundred") {
    if (answers.length === 0) return {};
    const basePoint = Math.floor(100 / answers.length);
    let remainder = 100 - basePoint * answers.length;

    return Object.fromEntries(
      answers.map((item) => {
        const extra = remainder > 0 ? 1 : 0;
        remainder -= extra;
        return [item.number, basePoint + extra];
      }),
    );
  }

  if (mode !== "custom") {
    return buildUniformScorePoints(answers, getPointByMode(mode));
  }

  return Object.fromEntries(
    answers.map((item) => [item.number, previous[item.number] ?? 1]),
  );
}

function normalizeScorePoints(
  answers: ExtractedAnswer[],
  points: Record<number, ScorePointValue>,
) {
  return Object.fromEntries(
    answers.map((item) => {
      const point = points[item.number];
      return [item.number, typeof point === "number" && Number.isFinite(point) ? Math.max(0, point) : 0];
    }),
  );
}

function inferExamPointMode(
  answers: ExtractedAnswer[],
  points: Record<number, ScorePointValue>,
): ExamPointMode {
  const values = answers.map((item) => points[item.number]);
  if (values.length > 0 && values.every((point) => point === 1)) return "one";
  if (values.length > 0 && values.every((point) => point === 2)) return "two";
  if (values.length > 0 && values.every((point) => point === 3)) return "three";
  if (answers.length > 0 && values.reduce<number>((sum, point) => sum + Number(point || 0), 0) === 100) return "hundred";
  return "custom";
}

function buildEditedAnswers(
  count: number,
  previous: ExtractedAnswer[],
  startNumber: number,
) {
  const safeCount = Math.max(1, count);
  const nextList: ExtractedAnswer[] = [];

  for (let index = 0; index < safeCount; index++) {
    const number = startNumber + index;
    const exist = previous.find((item) => item.number === number);
    nextList.push(
      exist ?? {
        number,
        answer: "",
        kind: "choice",
        confidence: 100,
        column: Math.ceil((index + 1) / 20),
      },
    );
  }

  return nextList.map((item, index) => ({
    ...item,
    column: Math.ceil((index + 1) / 20),
  }));
}

export default function EditAnswerSheetPage() {
  const router = useRouter();
  const params = useParams();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [sheet, setSheet] = useState<ScanResult | null>(null);
  const [title, setTitle] = useState("");
  const [subject, setSubject] = useState("");
  const [period, setPeriod] = useState("1");
  const [questionCount, setQuestionCount] = useState(1);
  const [startNumber, setStartNumber] = useState(1);
  const [answers, setAnswers] = useState<ExtractedAnswer[]>([]);
  const [examPointMode, setExamPointMode] = useState<ExamPointMode>("one");
  const [examScorePoints, setExamScorePoints] = useState<Record<number, ScorePointValue>>({});

  const loadSheet = useCallback(
    async (uid: string, sheetId: number) => {
      try {
        const sheets = await getUserSheets(uid);
        const target = sheets.find((item) => item.id === sheetId) as ScanResult | undefined;
        if (!target) {
          alert("수정할 정답지를 찾지 못했습니다.");
          router.push("/");
          return;
        }

        const sortedAnswers = [...target.answers].sort(
          (left, right) => left.number - right.number,
        );
        setSheet(target);
        setTitle(target.title);
        setSubject(target.pageLabel);
        setAnswers(sortedAnswers);
        setQuestionCount(sortedAnswers.length || 1);
        setStartNumber(sortedAnswers[0]?.number ?? 1);
        const initialScorePoints =
          target.purpose === "exam"
            ? syncExamScorePoints(sortedAnswers, "custom", target.defaultScorePoints ?? {})
            : {};
        setExamScorePoints(initialScorePoints);
        if (target.purpose === "exam") {
          setExamPointMode(inferExamPointMode(sortedAnswers, initialScorePoints));
        }
      } catch (error) {
        console.error(error);
        alert("정답지 정보를 불러오지 못했습니다.");
        router.push("/");
      } finally {
        setLoading(false);
      }
    },
    [router],
  );

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      if (!currentUser) {
        router.push("/login");
        return;
      }

      setUser(currentUser);
      if (params?.id) {
        await loadSheet(currentUser.uid, Number(params.id));
      }
    });

    return () => unsubscribe();
  }, [loadSheet, params, router]);

  const userAnswersMap = useMemo(() => {
    const map: Record<string | number, string> = {};
    answers.forEach((answer) => {
      map[answer.number] = answer.answer;
    });
    return map;
  }, [answers]);

  const handleQuestionCountChange = (count: number) => {
    const nextCount = Math.max(1, count);
    const nextAnswers = buildEditedAnswers(nextCount, answers, startNumber);
    setQuestionCount(nextCount);
    setAnswers(nextAnswers);
    if ((sheet?.purpose ?? "workbook") === "exam") {
      setExamScorePoints((points) => syncExamScorePoints(nextAnswers, examPointMode, points));
    }
  };

  const handleStartNumberChange = (nextStart: number) => {
    const safeStart = Math.max(1, nextStart);
    const nextAnswers = buildEditedAnswers(questionCount, answers, safeStart);
    setStartNumber(safeStart);
    setAnswers(nextAnswers);
    if ((sheet?.purpose ?? "workbook") === "exam") {
      setExamScorePoints((points) => syncExamScorePoints(nextAnswers, examPointMode, points));
    }
  };

  const applyExamPointMode = (mode: ExamPointMode) => {
    setExamPointMode(mode);
    setExamScorePoints((points) => syncExamScorePoints(answers, mode, points));
  };

  const updateExamScorePoint = (questionNumber: number, point: string) => {
    const numericPoint = Number(point);
    const safePoint = point.trim() === "" || !Number.isFinite(numericPoint) ? "" : Math.max(0, numericPoint);
    setExamPointMode("custom");
    setExamScorePoints((prev) => ({ ...prev, [questionNumber]: safePoint }));
  };

  const examPerfectScore = useMemo(
    () => answers.reduce((total, item) => total + Number(examScorePoints[item.number] || 0), 0),
    [answers, examScorePoints],
  );

  const handleSave = async () => {
    if (!user || !sheet?.id || saving) return;
    if (!title.trim()) {
      alert("정답지 이름을 입력해 주세요.");
      return;
    }
    if (!subject.trim()) {
      alert("과목명을 입력해 주세요.");
      return;
    }
    const emptyItem = answers.find((item) => !item.answer.trim());
    if (emptyItem) {
      alert(`${emptyItem.number}번의 정답을 입력해 주세요.`);
      return;
    }

    setSaving(true);
    try {
      await updateAnswerSheet(sheet.id, {
        title: title.trim(),
        pageLabel: subject.trim(),
        columns: Math.ceil(answers.length / 20),
        answers,
        warnings: [
          ...(sheet.warnings ?? []),
          "사용자가 정답지를 수정하여 기존 채점 기록을 초기화했습니다.",
        ],
        ocrText: sheet.ocrText,
        purpose: sheet.purpose ?? "workbook",
        mockSubject: sheet.mockSubject,
        defaultScorePoints: (sheet.purpose ?? "workbook") === "exam" ? normalizeScorePoints(answers, examScorePoints) : sheet.defaultScorePoints,
        userId: user.uid,
      });
      router.push(`/grading/${sheet.id}?mode=mock`);
    } catch (error) {
      console.error(error);
      alert(error instanceof Error ? error.message : "정답지 수정 중 오류가 발생했습니다.");
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f7f8f4]">
        <p className="animate-pulse text-sm font-semibold text-[#3d7655]">
          정답지 편집 정보를 불러오는 중...
        </p>
      </div>
    );
  }

  return (
    <main className="flex min-h-screen flex-col items-center bg-[#f1f2ec] p-4 lg:p-8">
      {saving && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#f7f8f4]/90">
          <div className="flex flex-col items-center gap-4">
            <div className="h-12 w-12 animate-spin rounded-full border-4 border-[#cfd7cc] border-t-[#214832]" />
            <p className="text-sm font-black text-[#214832]">
              정답지를 수정하고 채점 화면으로 이동 중...
            </p>
          </div>
        </div>
      )}

      <div className="mb-4 flex w-full max-w-7xl items-center justify-between border border-[#cfd7cc] bg-white p-4 shadow-xs">
        <div>
          <h2 className="text-md font-black text-[#101612]">정답지 수정</h2>
          <p className="mt-0.5 text-xs text-[#566158]">
            정답을 바꾸면 기존 채점 진척은 초기화됩니다.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-2 text-xs font-bold text-[#566158]">
            시작 번호
            <input
              type="number"
              min={1}
              value={startNumber}
              onChange={(event) => handleStartNumberChange(Number(event.target.value))}
              className="h-8 w-20 border border-[#cfd7cc] bg-[#f8fafc] text-center font-mono text-xs font-black"
            />
          </label>
          <button
            type="button"
            onClick={() => router.push("/")}
            className="border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold text-gray-600 hover:bg-gray-50"
          >
            대시보드
          </button>
        </div>
      </div>

      {(sheet?.purpose ?? "workbook") === "exam" && (
        <section className="mb-4 grid w-full max-w-7xl gap-3 border border-[#cfd7cc] bg-white p-3 shadow-xs sm:grid-cols-[260px_minmax(0,1fr)] lg:p-4">
          <div>
            <div className="flex items-center justify-between gap-3 sm:block">
              <p className="text-xs font-black text-[#566158]">시험지 배점 수정</p>
              <span className="text-xs font-black text-[#214832] sm:mt-2 sm:block">
                총점 {examPerfectScore}점
              </span>
            </div>
            <select
              value={examPointMode}
              onChange={(event) => applyExamPointMode(event.target.value as ExamPointMode)}
              className="mt-2 h-12 w-full border border-[#cfd7cc] bg-[#f8fafc] px-3 text-sm font-black text-[#1e293b] focus:outline-hidden sm:h-10 sm:text-xs"
            >
              {Object.entries(EXAM_POINT_MODE_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <p className="text-xs font-black text-[#566158]">문항별 배점</p>
            <div className="mt-2 grid max-h-44 grid-cols-3 gap-2 overflow-y-auto pr-1 sm:grid-cols-6 lg:grid-cols-10">
              {answers.map((item) => (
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
                    value={examScorePoints[item.number] ?? ""}
                    onChange={(event) => updateExamScorePoint(item.number, event.target.value)}
                    className="h-9 w-full border border-[#cbd5e1] bg-white text-center text-sm font-black focus:outline-hidden sm:h-7 sm:text-xs"
                    aria-label={`${item.number}번 배점`}
                  />
                </label>
              ))}
            </div>
          </div>
        </section>
      )}

      <OmrLayout
        mode="create"
        palette={BLACK_OMR_THEME}
        title={title}
        setTitle={setTitle}
        subject={subject}
        setSubject={setSubject}
        questionCount={questionCount}
        setQuestionCount={handleQuestionCountChange}
        answersList={answers}
        userAnswers={userAnswersMap}
        onChangeAnswer={(num, val) => {
          setAnswers((prev) =>
            prev.map((item) => (item.number === num ? { ...item, answer: val } : item)),
          );
        }}
        onChangeKind={(num, kind) => {
          setAnswers((prev) =>
            prev.map((item) =>
              item.number === num ? { ...item, kind, answer: "" } : item,
            ),
          );
        }}
        onAction={handleSave}
        period={period}
        setPeriod={setPeriod}
      />
    </main>
  );
}
