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
  unitName?: string;
  unitIndex?: number;
  unitRowSpan?: number;
  isUnitStart?: boolean;
};

type UnitConfig = {
  name: string;
  count: number;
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

const MOCK_SUBJECTS: Array<{ value: MockSubject; label: string; count: number }> = [
  { value: "korean", label: "국어", count: 45 },
  { value: "math", label: "수학", count: 30 },
  { value: "english", label: "영어", count: 45 },
  { value: "history", label: "한국사", count: 20 },
  { value: "inquiry", label: "탐구", count: 20 },
];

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

function getPurposeLabel(purpose: SheetPurpose) {
  if (purpose === "mock") return "모의고사";
  if (purpose === "exam") return "시험지";
  return "문제집";
}

function getRouteMode(purpose: SheetPurpose) {
  return purpose;
}

function getMockSubjectLabel(subject: MockSubject) {
  return MOCK_SUBJECTS.find((item) => item.value === subject)?.label ?? "수학";
}

function isMockSubjectLabel(label: string) {
  return MOCK_SUBJECTS.some((item) => item.label === label.trim());
}

function inferMockSubject(pageLabel: string | undefined, fallback: MockSubject | undefined): MockSubject {
  if (fallback && MOCK_SUBJECTS.some((item) => item.value === fallback)) return fallback;
  const label = String(pageLabel ?? "").trim();
  return MOCK_SUBJECTS.find((item) => item.label === label)?.value ?? "math";
}

function isGeneratedEditWarning(warning: string) {
  const text = String(warning ?? "").trim();
  return (
    text.startsWith("용도:") ||
    text.startsWith("모의고사 과목:") ||
    text.startsWith("시험지 기본 배점:") ||
    text.startsWith("교시:") ||
    text.startsWith("단원 구성:") ||
    text.includes("수학 모의고사") ||
    text.includes("사용자가 정답지를 수정하여 기존 채점 기록을 초기화했습니다.")
  );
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

function stripUnitMetadata(answer: ExtractedAnswer): ExtractedAnswer {
  const { unitName, unitIndex, unitRowSpan, isUnitStart, ...rest } = answer;
  void unitName;
  void unitIndex;
  void unitRowSpan;
  void isUnitStart;
  return rest;
}

function sumUnitCounts(configs: UnitConfig[]) {
  return configs.reduce((sum, unit) => sum + Math.max(1, Math.floor(Number(unit.count) || 1)), 0);
}

function normalizeUnitConfigs(configs: UnitConfig[], totalCount: number) {
  const safeTotal = Math.max(1, Math.floor(totalCount));
  const cleanConfigs = configs.map((unit, index) => ({
    name: unit.name?.trim() || `${index + 1}단원`,
    count: Math.max(1, Math.floor(Number(unit.count) || 1)),
  }));

  if (cleanConfigs.length === 0) {
    return [{ name: "1단원", count: safeTotal }];
  }

  let remaining = safeTotal;
  const nextConfigs: UnitConfig[] = [];
  for (const [index, unit] of cleanConfigs.entries()) {
    if (remaining <= 0) break;
    const count = index === cleanConfigs.length - 1 ? remaining : Math.min(unit.count, remaining);
    nextConfigs.push({ name: unit.name, count });
    remaining -= count;
  }

  if (remaining > 0) {
    nextConfigs[nextConfigs.length - 1].count += remaining;
  }

  return nextConfigs;
}

function buildUnitConfigsFromAnswers(answers: ExtractedAnswer[]) {
  const configs: UnitConfig[] = [];
  answers.forEach((answer) => {
    const name = answer.unitName?.trim();
    if (!name) return;

    const shouldStart = answer.isUnitStart || configs.length === 0 || configs.at(-1)?.name !== name;
    if (shouldStart) {
      configs.push({ name, count: 1 });
      return;
    }

    configs[configs.length - 1].count += 1;
  });

  return configs.length > 0 ? configs : [{ name: "1단원", count: Math.max(1, answers.length) }];
}

function applyUnitMetadata(answers: ExtractedAnswer[], enabled: boolean, configs: UnitConfig[]) {
  if (!enabled) {
    return answers.map(stripUnitMetadata);
  }

  const normalizedConfigs = normalizeUnitConfigs(configs, answers.length);
  return answers.map((answer, index) => {
    let cursor = 0;
    const unitIndex = Math.max(
      0,
      normalizedConfigs.findIndex((unit) => {
        const start = cursor;
        cursor += unit.count;
        return index >= start && index < cursor;
      }),
    );
    const unitStartIndex = normalizedConfigs.slice(0, unitIndex).reduce((sum, unit) => sum + unit.count, 0);
    const unit = normalizedConfigs[unitIndex] ?? normalizedConfigs[0];
    const isUnitStart = index === unitStartIndex;

    return {
      ...answer,
      unitName: unit.name,
      unitIndex,
      isUnitStart,
      unitRowSpan: isUnitStart ? unit.count : undefined,
    };
  });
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
  const [purpose, setPurpose] = useState<SheetPurpose>("workbook");
  const [mockSubject, setMockSubject] = useState<MockSubject>("math");
  const [questionCount, setQuestionCount] = useState(1);
  const [startNumber, setStartNumber] = useState(1);
  const [answers, setAnswers] = useState<ExtractedAnswer[]>([]);
  const [unitMode, setUnitMode] = useState(false);
  const [unitConfigs, setUnitConfigs] = useState<UnitConfig[]>([{ name: "1단원", count: 1 }]);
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
        const loadedPurpose = target.purpose ?? "workbook";
        setPurpose(loadedPurpose);
        setMockSubject(inferMockSubject(target.pageLabel, target.mockSubject));
        setAnswers(sortedAnswers);
        setQuestionCount(sortedAnswers.length || 1);
        setStartNumber(sortedAnswers[0]?.number ?? 1);
        const loadedUnitConfigs = buildUnitConfigsFromAnswers(sortedAnswers);
        setUnitMode(sortedAnswers.some((item) => Boolean(item.unitName)));
        setUnitConfigs(normalizeUnitConfigs(loadedUnitConfigs, sortedAnswers.length || 1));
        const initialScorePoints =
          loadedPurpose === "exam"
            ? syncExamScorePoints(sortedAnswers, "custom", target.defaultScorePoints ?? {})
            : {};
        setExamScorePoints(initialScorePoints);
        if (loadedPurpose === "exam") {
          setExamPointMode(inferExamPointMode(sortedAnswers, initialScorePoints));
        } else {
          setExamPointMode("hundred");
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
    const nextUnitConfigs = normalizeUnitConfigs(unitConfigs, nextCount);
    const nextAnswers = applyUnitMetadata(buildEditedAnswers(nextCount, answers, startNumber), unitMode, nextUnitConfigs);
    setQuestionCount(nextCount);
    setUnitConfigs(nextUnitConfigs);
    setAnswers(nextAnswers);
    if (purpose === "exam") {
      setExamScorePoints((points) => syncExamScorePoints(nextAnswers, examPointMode, points));
    }
  };

  const handleStartNumberChange = (nextStart: number) => {
    const safeStart = Math.max(1, nextStart);
    const nextAnswers = applyUnitMetadata(buildEditedAnswers(questionCount, answers, safeStart), unitMode, unitConfigs);
    setStartNumber(safeStart);
    setAnswers(nextAnswers);
    if (purpose === "exam") {
      setExamScorePoints((points) => syncExamScorePoints(nextAnswers, examPointMode, points));
    }
  };

  const handlePurposeChange = (nextPurpose: SheetPurpose) => {
    setPurpose(nextPurpose);
    if (nextPurpose === "mock") {
      setMockSubject((current) => current || "math");
      setSubject((current) => (current.trim() === "" || isMockSubjectLabel(current) ? getMockSubjectLabel(mockSubject) : current));
      return;
    }

    if (nextPurpose === "exam" && purpose !== "exam") {
      setExamPointMode("hundred");
      setExamScorePoints(syncExamScorePoints(answers, "hundred"));
    }
  };

  const handleMockSubjectChange = (nextSubject: MockSubject) => {
    setMockSubject(nextSubject);
    setSubject((current) => (current.trim() === "" || isMockSubjectLabel(current) ? getMockSubjectLabel(nextSubject) : current));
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

  const handleUnitModeChange = (enabled: boolean) => {
    const nextUnitConfigs = normalizeUnitConfigs(unitConfigs, questionCount);
    setUnitMode(enabled);
    setUnitConfigs(nextUnitConfigs);
    setAnswers((prev) => applyUnitMetadata(prev, enabled, nextUnitConfigs));
  };

  const applyUnitConfigs = (configs: UnitConfig[]) => {
    const nextUnitConfigs = configs.map((unit, index) => ({
      name: unit.name || `${index + 1}단원`,
      count: Math.max(1, Math.floor(Number(unit.count) || 1)),
    }));
    const nextCount = sumUnitCounts(nextUnitConfigs);
    const nextAnswers = applyUnitMetadata(buildEditedAnswers(nextCount, answers, startNumber), unitMode, nextUnitConfigs);

    setUnitConfigs(nextUnitConfigs);
    setQuestionCount(nextCount);
    setAnswers(nextAnswers);
    if (purpose === "exam") {
      setExamScorePoints((points) => syncExamScorePoints(nextAnswers, examPointMode, points));
    }
  };

  const handleUnitConfigChange = (index: number, config: UnitConfig) => {
    const nextUnitConfigs = [...unitConfigs];
    nextUnitConfigs[index] = config;
    applyUnitConfigs(nextUnitConfigs);
  };

  const handleAddUnitConfig = () => {
    applyUnitConfigs([...unitConfigs, { name: `${unitConfigs.length + 1}단원`, count: 1 }]);
  };

  const handleRemoveUnitConfig = (index: number) => {
    if (unitConfigs.length <= 1) return;
    applyUnitConfigs(unitConfigs.filter((_, unitIndex) => unitIndex !== index));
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
      const nextWarnings = [
        ...(sheet.warnings ?? []).filter((warning) => !isGeneratedEditWarning(warning)),
        `용도: ${getPurposeLabel(purpose)}`,
        purpose === "mock"
          ? `모의고사 과목: ${getMockSubjectLabel(mockSubject)}`
          : purpose === "exam"
            ? `교시: ${period}교시 · 편집 화면에서 시험지로 저장했습니다.`
            : "편집 화면에서 문제집으로 저장했습니다.",
        purpose === "exam"
          ? `시험지 기본 배점: ${EXAM_POINT_MODE_LABELS[examPointMode]} · 총점 ${examPerfectScore}점`
          : "",
        unitMode
          ? `단원 구성: ${unitConfigs.map((unit) => `${unit.name || "단원"} ${unit.count}문항`).join(" · ")}`
          : "",
        "사용자가 정답지를 수정하여 기존 채점 기록을 초기화했습니다.",
      ].filter((warning): warning is string => Boolean(warning));

      await updateAnswerSheet(sheet.id, {
        title: title.trim(),
        pageLabel: subject.trim(),
        columns: Math.ceil(answers.length / 20),
        answers,
        warnings: nextWarnings,
        ocrText: sheet.ocrText,
        purpose,
        mockSubject: purpose === "mock" ? mockSubject : undefined,
        defaultScorePoints: purpose === "exam" ? normalizeScorePoints(answers, examScorePoints) : null,
        userId: user.uid,
      });
      router.push(`/grading/${sheet.id}?mode=${getRouteMode(purpose)}`);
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

      <section className="mb-4 grid w-full max-w-7xl gap-3 border border-[#cfd7cc] bg-white p-3 shadow-xs sm:grid-cols-[1fr_1fr] lg:p-4">
        <div>
          <p className="text-xs font-black text-[#566158]">정답지 유형</p>
          <div className="mt-2 grid grid-cols-3 gap-2">
            {[
              ["workbook", "문제집"],
              ["mock", "모의고사"],
              ["exam", "시험지"],
            ].map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => handlePurposeChange(value as SheetPurpose)}
                className={`h-12 border text-xs font-black transition sm:h-10 ${
                  purpose === value
                    ? "border-[#214832] bg-[#214832] text-white"
                    : "border-[#cfd7cc] bg-[#f8fafc] text-[#566158] hover:bg-white"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {purpose === "mock" ? (
          <div>
            <p className="text-xs font-black text-[#566158]">모의고사 과목</p>
            <select
              value={mockSubject}
              onChange={(event) => handleMockSubjectChange(event.target.value as MockSubject)}
              className="mt-2 h-12 w-full border border-[#cfd7cc] bg-[#f8fafc] px-3 text-sm font-black text-[#1e293b] focus:outline-hidden sm:h-10 sm:text-xs"
            >
              {MOCK_SUBJECTS.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </div>
        ) : purpose === "exam" ? (
          <div className="flex items-center justify-between gap-3 border border-dashed border-[#cfd7cc] bg-[#fbfcfa] px-3 py-3 text-xs font-semibold text-[#667067] sm:py-0">
            <span>시험지는 아래에서 문항별 배점을 같이 수정할 수 있습니다.</span>
            <strong className="shrink-0 text-[#214832]">총점 {examPerfectScore}점</strong>
          </div>
        ) : (
          <div className="flex items-center border border-dashed border-[#cfd7cc] bg-[#fbfcfa] px-3 py-3 text-xs font-semibold text-[#667067] sm:py-0">
            문제집은 단원별 구성과 한 문제씩 바로 채점하는 흐름에 적합합니다.
          </div>
        )}
      </section>

      {purpose === "exam" && (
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
        unitMode={unitMode}
        setUnitMode={handleUnitModeChange}
        unitConfigs={unitConfigs}
        setUnitConfig={handleUnitConfigChange}
        addUnitConfig={handleAddUnitConfig}
        removeUnitConfig={handleRemoveUnitConfig}
        onAction={handleSave}
        period={period}
        setPeriod={setPeriod}
      />
    </main>
  );
}
