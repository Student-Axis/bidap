"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { auth } from "@/lib/firebase";
import { onAuthStateChanged, User } from "firebase/auth";
import { saveAnswerSheet } from "@/app/actions";
import BidapLoading from "@/components/BidapLoading";
import OmrLayout from "@/components/OmrLayout";
import { getDeveloperMode } from "@/lib/app-settings";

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

type SheetPurpose = "workbook" | "mock" | "exam";
type MockSubject = "korean" | "math" | "english" | "history" | "inquiry";
type ExamPointMode = "one" | "two" | "three" | "hundred" | "custom";
type MockMathGrade = "high12" | "high3";
type ScorePointValue = number | "";
type JsonPasteResult = {
  title?: string;
  subject?: string;
  purpose?: SheetPurpose;
  mockSubject?: MockSubject;
  answers: ExtractedAnswer[];
  scorePoints?: Record<number, number>;
  unitNames?: string[];
  unitConfigs?: UnitConfig[];
};

type UnitConfig = {
  name: string;
  count: number;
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

const MOCK_MATH_GRADE_LABELS: Record<MockMathGrade, string> = {
  high12: "고1·고2",
  high3: "고3",
};

// 눈이 편안한 Slate-Charcoal 차콜 블랙 톤 고정 테마
const BLACK_OMR_THEME = {
  primary: "border-[#1e293b] text-[#1e293b]", // 차콜 테두리 및 텍스트
  fillBg: "bg-[#1e293b]",                      // 검은색 마킹 충전색
  accentBg: "bg-[#f8fafc]",                    // 내부 기재란 연한 회색 배경
  solidText: "text-[#1e293b]",
  cellBorder: "border-[#cbd5e1]"               // 연한 구분선
};

function buildManualAnswers(count: number, previous: ExtractedAnswer[] = []) {
  const safeCount = Math.max(1, count);
  const nextList: ExtractedAnswer[] = [];

  for (let i = 1; i <= safeCount; i++) {
    const exist = previous.find((item) => item.number === i);
    if (exist) {
      nextList.push(exist);
    } else {
      nextList.push({
        number: i,
        answer: "",
        kind: "choice",
        confidence: 100,
        column: Math.ceil(i / 20),
      });
    }
  }

  return nextList;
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
  const cleanConfigs = configs
    .map((unit, index) => ({
      name: unit.name?.trim() || `${index + 1}단원`,
      count: Math.max(1, Math.floor(Number(unit.count) || 1)),
    }))
    .filter((unit) => unit.count > 0);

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
  answers.forEach((answer, index) => {
    const name = answer.unitName?.trim();
    if (!name) return;

    const shouldStart = answer.isUnitStart || configs.length === 0 || configs.at(-1)?.name !== name;
    if (shouldStart) {
      configs.push({ name, count: 1 });
      return;
    }

    configs[configs.length - 1].count += 1;
    if (answer.unitRowSpan && index === 0) {
      configs[configs.length - 1].count = Math.max(1, Number(answer.unitRowSpan));
    }
  });

  return configs.length > 0 ? configs : [{ name: "1단원", count: Math.max(1, answers.length) }];
}

function applyUnitMetadata(
  answers: ExtractedAnswer[],
  enabled: boolean,
  configs: UnitConfig[],
) {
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

function isMathShortAnswer(questionNumber: number, grade: MockMathGrade) {
  if (grade === "high3") {
    return (questionNumber >= 16 && questionNumber <= 22) || questionNumber >= 29;
  }

  return questionNumber >= 21;
}

function applyMockSubjectRules(
  answers: ExtractedAnswer[],
  subject: MockSubject,
  mathGrade: MockMathGrade,
) {
  return answers.map((item) => {
    if (subject === "math") {
      const isShort = isMathShortAnswer(item.number, mathGrade);
      return {
        ...item,
        kind: isShort ? ("short" as const) : ("choice" as const),
        answer:
          isShort
            ? item.answer
            : /^[1-5]$/.test(item.answer)
              ? item.answer
              : "",
      };
    }

    return {
      ...item,
      kind: "choice" as const,
      answer: /^[1-5]$/.test(item.answer) ? item.answer : "",
    };
  });
}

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

function stripJsonFence(raw: string) {
  return raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function pickString(record: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number") return String(value);
  }
  return "";
}

function pickNumber(record: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    const value = record[key];
    const numeric = typeof value === "number" ? value : typeof value === "string" ? Number(value.trim()) : NaN;
    if (Number.isFinite(numeric)) return numeric;
  }
  return undefined;
}

function normalizePastedKind(answer: string, rawKind: string) {
  const kind = rawKind.toLowerCase();
  if (kind.includes("short") || kind.includes("text") || kind.includes("단답") || kind.includes("주관")) {
    return "short" as const;
  }
  if (kind.includes("choice") || kind.includes("객관") || kind.includes("선택")) {
    return "choice" as const;
  }
  return /^[1-5]$/.test(answer) ? ("choice" as const) : ("short" as const);
}

function normalizePastedPurpose(value: string): SheetPurpose | undefined {
  const lower = value.toLowerCase();
  if (lower.includes("mock") || value.includes("모의")) return "mock";
  if (lower.includes("exam") || value.includes("시험")) return "exam";
  if (lower.includes("workbook") || value.includes("문제")) return "workbook";
  return undefined;
}

function normalizePastedMockSubject(value: string): MockSubject | undefined {
  const lower = value.toLowerCase();
  if (lower.includes("korean") || value.includes("국어")) return "korean";
  if (lower.includes("math") || value.includes("수학")) return "math";
  if (lower.includes("english") || value.includes("영어")) return "english";
  if (lower.includes("history") || value.includes("한국")) return "history";
  if (lower.includes("inquiry") || value.includes("탐구")) return "inquiry";
  return undefined;
}

function parsePastedAnswerEntry(value: unknown, fallbackNumber?: number): ExtractedAnswer | null {
  if (typeof value === "string" || typeof value === "number") {
    if (!fallbackNumber) return null;
    const answer = String(value).trim();
    if (!answer) return null;
    return {
      number: fallbackNumber,
      answer,
      kind: normalizePastedKind(answer, ""),
      confidence: 100,
      column: Math.ceil(fallbackNumber / 20),
    };
  }

  const record = asRecord(value);
  if (!record) return null;
  const number = pickNumber(record, ["number", "questionNumber", "question", "no", "num", "q", "id"]) ?? fallbackNumber;
  const answer = pickString(record, ["answer", "correctAnswer", "value", "ans", "selectedAnswer", "정답"]);
  if (!number || !answer) return null;

  return {
    number,
    answer,
    kind: normalizePastedKind(answer, pickString(record, ["kind", "type", "answerType", "유형"])),
    confidence: pickNumber(record, ["confidence", "score", "확신도"]) ?? 100,
    column: Math.ceil(number / 20),
    unitName: pickString(record, ["unitName", "unit", "chapter", "단원"]) || undefined,
  };
}

function parsePastedAnswers(value: unknown): ExtractedAnswer[] {
  if (Array.isArray(value)) {
    return value
      .map((item, index) => parsePastedAnswerEntry(item, index + 1))
      .filter((item): item is ExtractedAnswer => Boolean(item));
  }

  const record = asRecord(value);
  if (!record) return [];

  const nestedAnswers = record.answers ?? record.answerList ?? record.items ?? record.questions ?? record.data;
  if (nestedAnswers && nestedAnswers !== value) {
    const nested = parsePastedAnswers(nestedAnswers);
    if (nested.length > 0) return nested;
  }

  return Object.entries(record)
    .map(([key, item]) => {
      const numericKey = Number(key);
      return Number.isFinite(numericKey) ? parsePastedAnswerEntry(item, numericKey) : null;
    })
    .filter((item): item is ExtractedAnswer => Boolean(item));
}

function parsePastedScorePoints(value: unknown) {
  const record = asRecord(value);
  if (!record) return undefined;
  const scoreSource = asRecord(record.scorePoints ?? record.scores ?? record.points ?? record.defaultScorePoints);
  if (!scoreSource) return undefined;

  const entries = Object.entries(scoreSource)
    .map(([key, point]) => {
      const questionNumber = Number(key);
      const numericPoint = typeof point === "number" ? point : typeof point === "string" ? Number(point.trim()) : NaN;
      return Number.isFinite(questionNumber) && Number.isFinite(numericPoint)
        ? ([questionNumber, Math.max(0, numericPoint)] as const)
        : null;
    })
    .filter((item): item is readonly [number, number] => Boolean(item));

  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

function applyPastedUnitMetadata(answers: ExtractedAnswer[]) {
  const unitNames = Array.from(new Set(answers.map((item) => item.unitName?.trim()).filter(Boolean))) as string[];
  if (unitNames.length === 0) return { answers: answers.map(stripUnitMetadata), unitNames: undefined, unitConfigs: undefined };

  const nextAnswers = answers.map((answer, index, list) => {
    const unitName = answer.unitName?.trim() || unitNames[0];
    const unitIndex = Math.max(0, unitNames.indexOf(unitName));
    const isUnitStart = index === 0 || list[index - 1].unitName !== unitName;
    const rowSpan = list.slice(index).findIndex((item) => item.unitName !== unitName);
    return {
      ...answer,
      unitName,
      unitIndex,
      isUnitStart,
      unitRowSpan: isUnitStart ? (rowSpan === -1 ? list.length - index : rowSpan) : undefined,
    };
  });

  return {
    unitNames,
    unitConfigs: buildUnitConfigsFromAnswers(nextAnswers),
    answers: nextAnswers,
  };
}

function parseJsonPaste(raw: string): JsonPasteResult {
  const parsed = JSON.parse(stripJsonFence(raw)) as unknown;
  const record = asRecord(parsed);
  const answers = parsePastedAnswers(parsed)
    .sort((a, b) => a.number - b.number)
    .map((item) => ({
      ...item,
      answer: item.answer.trim(),
      column: Math.ceil(item.number / 20),
    }));

  if (answers.length === 0) {
    throw new Error("문항 번호와 정답을 찾지 못했습니다.");
  }

  return {
    title: record ? pickString(record, ["title", "name", "sheetName", "examName", "정답지명"]) : undefined,
    subject: record ? pickString(record, ["subject", "pageLabel", "course", "과목"]) : undefined,
    purpose: record ? normalizePastedPurpose(pickString(record, ["purpose", "mode", "type", "용도"])) : undefined,
    mockSubject: record ? normalizePastedMockSubject(pickString(record, ["mockSubject", "subject", "pageLabel", "과목"])) : undefined,
    answers,
    scorePoints: parsePastedScorePoints(parsed),
  };
}

export default function CreateManualPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const returnTo = searchParams.get("returnTo");
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  const [manualTitle, setManualTitle] = useState("");
  const [manualCount, setManualCount] = useState(40);
  const [manualAnswers, setManualAnswers] = useState<ExtractedAnswer[]>(() => buildManualAnswers(40));
  const [period, setPeriod] = useState("1");
  const [subject, setSubject] = useState("");
  const [saving, setSaving] = useState(false);
  const [purpose, setPurpose] = useState<SheetPurpose>("workbook");
  const [mockSubject, setMockSubject] = useState<MockSubject>("math");
  const [mockMathGrade, setMockMathGrade] = useState<MockMathGrade>("high12");
  const [examPointMode, setExamPointMode] = useState<ExamPointMode>("one");
  const [examScorePoints, setExamScorePoints] = useState<Record<number, ScorePointValue>>(() =>
    buildUniformScorePoints(buildManualAnswers(40), 1),
  );
  const [unitMode, setUnitMode] = useState(false);
  const [unitConfigs, setUnitConfigs] = useState<UnitConfig[]>([{ name: "1단원", count: 40 }]);
  const [jsonPasteText, setJsonPasteText] = useState("");
  const [jsonPasteError, setJsonPasteError] = useState("");
  const [developerMode, setDeveloperMode] = useState(false);

  useEffect(() => {
    const settingsTimer = window.setTimeout(() => {
      setDeveloperMode(getDeveloperMode());
    }, 0);

    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      if (!currentUser) {
        router.push("/login");
      } else {
        setUser(currentUser);
        setLoading(false);
      }
    });
    return () => {
      window.clearTimeout(settingsTimer);
      unsubscribe();
    };
  }, [router]);

  const handleQuestionCountChange = (count: number) => {
    const nextCount = Math.max(1, count);
    const nextAnswers = buildManualAnswers(nextCount, manualAnswers);
    const ruledAnswers = purpose === "mock"
      ? applyMockSubjectRules(nextAnswers, mockSubject, mockMathGrade)
      : nextAnswers;
    const nextUnitConfigs = normalizeUnitConfigs(unitConfigs, nextCount);
    const nextWithUnits = applyUnitMetadata(ruledAnswers, unitMode, nextUnitConfigs);

    setManualCount(nextCount);
    setUnitConfigs(nextUnitConfigs);
    setManualAnswers(nextWithUnits);
    if (purpose === "exam") {
      setExamScorePoints((points) => syncExamScorePoints(nextWithUnits, examPointMode, points));
    }
  };

  const handlePurposeChange = (nextPurpose: SheetPurpose) => {
    setPurpose(nextPurpose);
    if (nextPurpose === "mock") {
      handleMockSubjectChange(mockSubject);
    } else if (nextPurpose === "exam") {
      setExamScorePoints((points) => syncExamScorePoints(manualAnswers, examPointMode, points));
    }
  };

  const handleMockSubjectChange = (nextSubject: MockSubject) => {
    setMockSubject(nextSubject);
    const preset = MOCK_SUBJECTS.find((item) => item.value === nextSubject) ?? MOCK_SUBJECTS[1];
    const nextUnitConfigs = normalizeUnitConfigs(unitConfigs, preset.count);
    setSubject(preset.label);
    setManualCount(preset.count);
    setUnitConfigs(nextUnitConfigs);
    setManualAnswers((prev) =>
      applyUnitMetadata(
        applyMockSubjectRules(buildManualAnswers(preset.count, prev), nextSubject, mockMathGrade),
        unitMode,
        nextUnitConfigs,
      ),
    );
  };

  const handleMockMathGradeChange = (nextGrade: MockMathGrade) => {
    setMockMathGrade(nextGrade);
    if (purpose === "mock" && mockSubject === "math") {
      const nextUnitConfigs = normalizeUnitConfigs(unitConfigs, 30);
      setUnitConfigs(nextUnitConfigs);
      setManualAnswers((prev) =>
        applyUnitMetadata(
          applyMockSubjectRules(buildManualAnswers(30, prev), "math", nextGrade),
          unitMode,
          nextUnitConfigs,
        ),
      );
    }
  };

  const handleUnitModeChange = (enabled: boolean) => {
    const nextUnitConfigs = enabled
      ? normalizeUnitConfigs(unitConfigs, manualCount)
      : unitConfigs;
    setUnitMode(enabled);
    setUnitConfigs(nextUnitConfigs);
    setManualAnswers((prev) => applyUnitMetadata(prev, enabled, nextUnitConfigs));
  };

  const applyUnitConfigs = (configs: UnitConfig[]) => {
    const nextUnitConfigs = configs.map((unit, index) => ({
      name: unit.name || `${index + 1}단원`,
      count: Math.max(1, Math.floor(Number(unit.count) || 1)),
    }));
    const nextCount = sumUnitCounts(nextUnitConfigs);
    const nextAnswers = buildManualAnswers(nextCount, manualAnswers);
    const ruledAnswers = purpose === "mock"
      ? applyMockSubjectRules(nextAnswers, mockSubject, mockMathGrade)
      : nextAnswers;
    const nextWithUnits = applyUnitMetadata(ruledAnswers, unitMode, nextUnitConfigs);

    setUnitConfigs(nextUnitConfigs);
    setManualCount(nextCount);
    setManualAnswers(nextWithUnits);
    if (purpose === "exam") {
      setExamScorePoints((points) => syncExamScorePoints(nextWithUnits, examPointMode, points));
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

  const applyExamPointMode = (mode: ExamPointMode) => {
    setExamPointMode(mode);
    setExamScorePoints((points) => syncExamScorePoints(manualAnswers, mode, points));
  };

  const updateExamScorePoint = (questionNumber: number, point: string) => {
    const numericPoint = Number(point);
    const safePoint = point.trim() === "" || !Number.isFinite(numericPoint) ? "" : Math.max(0, numericPoint);
    setExamPointMode("custom");
    setExamScorePoints((prev) => ({ ...prev, [questionNumber]: safePoint }));
  };

  const handleApplyJsonPaste = () => {
    if (!jsonPasteText.trim()) {
      setJsonPasteError("붙여넣을 JSON을 입력해 주세요.");
      return;
    }

    try {
      const parsed = parseJsonPaste(jsonPasteText);
      const pastedUnits = applyPastedUnitMetadata(parsed.answers);
      const hasPastedUnits = Boolean(pastedUnits.unitNames?.length);
      const nextCount = parsed.answers.length;
      const nextPurpose = parsed.purpose ?? purpose;
      const nextMockSubject = parsed.mockSubject ?? mockSubject;
      const nextSubject = parsed.subject || MOCK_SUBJECTS.find((item) => item.value === nextMockSubject)?.label || subject;
      const nextUnitConfigs = hasPastedUnits
        ? pastedUnits.unitConfigs ?? buildUnitConfigsFromAnswers(pastedUnits.answers)
        : normalizeUnitConfigs(unitConfigs, nextCount);
      const nextAnswers = nextPurpose === "mock"
        ? applyMockSubjectRules(pastedUnits.answers, nextMockSubject, mockMathGrade)
        : pastedUnits.answers;
      const nextWithUnits = hasPastedUnits
        ? nextAnswers
        : applyUnitMetadata(nextAnswers, unitMode, nextUnitConfigs);

      if (parsed.title) setManualTitle(parsed.title);
      if (nextSubject) setSubject(nextSubject);
      setPurpose(nextPurpose);
      setMockSubject(nextMockSubject);
      setManualCount(nextCount);
      setUnitMode(hasPastedUnits || unitMode);
      setUnitConfigs(nextUnitConfigs);
      setManualAnswers(nextWithUnits);

      if (nextPurpose === "exam") {
        setExamPointMode(parsed.scorePoints ? "custom" : examPointMode);
        setExamScorePoints((points) =>
          parsed.scorePoints
            ? syncExamScorePoints(nextWithUnits, "custom", parsed.scorePoints)
            : syncExamScorePoints(nextWithUnits, examPointMode, points),
        );
      }

      setJsonPasteError("");
    } catch (error) {
      setJsonPasteError(error instanceof Error ? error.message : "JSON을 읽지 못했습니다.");
    }
  };

  const userAnswersMap = useMemo(() => {
    const map: Record<string | number, string> = {};
    manualAnswers.forEach((ans) => {
      map[ans.number] = ans.answer;
    });
    return map;
  }, [manualAnswers]);

  const examPerfectScore = useMemo(
    () => manualAnswers.reduce((total, item) => total + Number(examScorePoints[item.number] || 0), 0),
    [examScorePoints, manualAnswers],
  );

  const handleSaveManualSheet = async () => {
    if (!user || saving) return;
    if (!manualTitle.trim()) {
      alert("성명란에 시험지 명칭을 기입해 주세요.");
      return;
    }
    if (!subject.trim()) {
      alert("선택 과목 기재란을 필수로 입력해 주세요.");
      return;
    }
    const emptyItem = manualAnswers.find((a) => !a.answer.trim());
    if (emptyItem) {
      alert(`${emptyItem.number}번의 답안을 OMR 패드 위에 마킹해 주세요.`);
      return;
    }

    setSaving(true);
    try {
      const sheetPayload = {
        title: manualTitle,
        pageLabel: subject.trim(),
        columns: Math.ceil(manualAnswers.length / 20),
        answers: manualAnswers,
        warnings: [
          `용도: ${purpose === "workbook" ? "문제집" : purpose === "mock" ? "모의고사" : "시험지"}`,
          purpose === "mock"
            ? `모의고사 과목: ${MOCK_SUBJECTS.find((item) => item.value === mockSubject)?.label ?? subject}`
            : `교시: ${period}교시 · 직접 수동 기입한 정답지 양식입니다.`,
          purpose === "mock" && mockSubject === "math"
            ? `수학 모의고사 ${MOCK_MATH_GRADE_LABELS[mockMathGrade]} 규칙에 따라 ${
                mockMathGrade === "high3" ? "16~22번, 29~30번" : "21~30번"
              }을 단답형으로 자동 설정했습니다.`
            : "",
          purpose === "exam"
            ? `시험지 기본 배점: ${EXAM_POINT_MODE_LABELS[examPointMode]} · 총점 ${examPerfectScore}점`
            : "",
          unitMode
            ? `단원 구성: ${unitConfigs.map((unit) => `${unit.name || "단원"} ${unit.count}문항`).join(" · ")}`
            : "",
        ].filter(Boolean),
        purpose,
        mockSubject: purpose === "mock" ? mockSubject : undefined,
        defaultScorePoints: purpose === "exam" ? normalizeScorePoints(manualAnswers, examScorePoints) : undefined,
        userId: user.uid,
      };

      const result = await saveAnswerSheet(sheetPayload);
      router.push(returnTo ?? `/grading/${result.id}`);
    } catch (error) {
      console.error(error);
      alert("저장 과정에서 에러가 발생했습니다.");
      setSaving(false);
    }
  };

  if (loading) return <BidapLoading message="수동 OMR을 준비하는 중..." />;

  return (
    <main className="min-h-screen bg-[#f1f2ec] p-3 lg:p-8 flex flex-col items-center">
      {saving && (
        <div className="fixed inset-0 z-50 bg-[#f7f8f4]/92">
          <BidapLoading message="정답지를 저장하고 이동하는 중..." />
        </div>
      )}
      <div className="w-full max-w-7xl mb-3 bg-white border border-[#cfd7cc] p-3 flex items-center justify-between gap-3 shadow-xs lg:p-4">
        <div className="min-w-0">
          <h2 className="text-md font-black text-[#101612]">✍️ 수동 OMR 정답 마킹 설정</h2>
          <p className="mt-0.5 hidden text-xs text-[#566158] sm:block">선택 과목 란을 필수로 입력해 주셔야 최종 정답지 저장이 허용됩니다.</p>
        </div>
        <button
          onClick={() => router.push("/")}
          className="h-10 shrink-0 border border-gray-300 bg-white px-3 text-xs font-semibold text-gray-600 hover:bg-gray-50 cursor-pointer"
        >
          대시보드로 가기
        </button>
      </div>

      <div className="mb-3 grid w-full max-w-7xl gap-3 border border-[#cfd7cc] bg-white p-3 shadow-xs sm:grid-cols-[1fr_1fr] lg:p-4">
        <div>
          <p className="text-xs font-black text-[#566158]">정답지 용도</p>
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
                  {item.label} · {item.count}문항
                </option>
              ))}
            </select>
            {mockSubject === "math" && (
              <div className="mt-2">
                <p className="text-[11px] font-black text-[#566158]">수학 학년 구성</p>
                <div className="mt-1 grid grid-cols-2 gap-2">
                  {Object.entries(MOCK_MATH_GRADE_LABELS).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => handleMockMathGradeChange(value as MockMathGrade)}
                      className={`h-10 border text-xs font-black transition ${
                        mockMathGrade === value
                          ? "border-[#214832] bg-[#214832] text-white"
                          : "border-[#cfd7cc] bg-[#f8fafc] text-[#566158] hover:bg-white"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <p className="mt-2 text-[11px] font-semibold text-[#214832]">
                  {mockMathGrade === "high3"
                    ? "고3 수학은 1~15, 23~28번 객관식 / 16~22, 29~30번 단답형입니다."
                    : "고1·고2 수학은 1~20번 객관식 / 21~30번 단답형입니다."}
                </p>
              </div>
            )}
          </div>
        ) : purpose === "exam" ? (
          <div>
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs font-black text-[#566158]">시험지 기본 배점</p>
              <span className="text-xs font-black text-[#214832]">총점 {examPerfectScore}점</span>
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
            {examPointMode === "custom" && (
              <div className="mt-3 grid max-h-40 grid-cols-3 gap-2 overflow-y-auto pr-1 sm:max-h-32 sm:grid-cols-6 lg:grid-cols-8">
                {manualAnswers.map((item) => (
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
            )}
          </div>
        ) : (
          <div className="flex items-center border border-dashed border-[#cfd7cc] bg-[#fbfcfa] px-3 text-xs font-semibold text-[#667067]">
            문제집은 한 문제씩 입력하고 바로 채점하는 흐름에 적합합니다.
          </div>
        )}
      </div>

      {developerMode && (
        <div className="mb-3 w-full max-w-7xl border border-[#cfd7cc] bg-white p-3 shadow-xs lg:p-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <label className="min-w-0 flex-1">
              <span className="text-xs font-black text-[#566158]">JSON 붙여넣기</span>
              <textarea
                value={jsonPasteText}
                onChange={(event) => {
                  setJsonPasteText(event.target.value);
                  if (jsonPasteError) setJsonPasteError("");
                }}
                rows={3}
                spellCheck={false}
                placeholder='{"title":"교재명","subject":"수학","answers":[{"number":1,"answer":"5"},{"number":2,"answer":"12","kind":"short"}]}'
                className="mt-2 min-h-24 w-full resize-y rounded-xl border border-[#cfd7cc] bg-[#fbfcfa] px-3 py-2 font-mono text-sm font-semibold text-[#111827] placeholder:text-[#9ca3af] focus:border-[#214832] focus:outline-hidden sm:min-h-20"
              />
            </label>
            <div className="grid grid-cols-2 gap-2 sm:w-56 sm:grid-cols-1">
              <button
                type="button"
                onClick={handleApplyJsonPaste}
                className="h-11 rounded-xl border border-[#214832] bg-[#214832] px-4 text-sm font-black text-white transition hover:bg-[#2f5f43]"
              >
                JSON 적용
              </button>
              <button
                type="button"
                onClick={() => {
                  setJsonPasteText("");
                  setJsonPasteError("");
                }}
                className="h-11 rounded-xl border border-[#cfd7cc] bg-[#f8fafc] px-4 text-sm font-black text-[#214832] transition hover:bg-white"
              >
                비우기
              </button>
            </div>
          </div>
          {jsonPasteError && (
            <p className="mt-2 text-xs font-black text-[#a12a1f]">{jsonPasteError}</p>
          )}
        </div>
      )}

      <OmrLayout
        mode="create"
        palette={BLACK_OMR_THEME} // 검은색 고정 테마 주입
        title={manualTitle}
        setTitle={setManualTitle}
        subject={subject}
        setSubject={setSubject}
        questionCount={manualCount}
        setQuestionCount={handleQuestionCountChange}
        answersList={manualAnswers}
        userAnswers={userAnswersMap}
        onChangeAnswer={(num, val) => {
          setManualAnswers((prev) => prev.map((item) => item.number === num ? { ...item, answer: val } : item));
        }}
        onChangeKind={(num, kind) => {
          setManualAnswers((prev) => prev.map((item) => item.number === num ? { ...item, kind, answer: "" } : item));
        }}
        unitMode={unitMode}
        setUnitMode={handleUnitModeChange}
        unitConfigs={unitConfigs}
        setUnitConfig={handleUnitConfigChange}
        addUnitConfig={handleAddUnitConfig}
        removeUnitConfig={handleRemoveUnitConfig}
        onAction={handleSaveManualSheet}
        period={period}
        setPeriod={setPeriod}
      />
    </main>
  );
}
