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
    setQuestionCount(nextCount);
    setAnswers((prev) => buildEditedAnswers(nextCount, prev, startNumber));
  };

  const handleStartNumberChange = (nextStart: number) => {
    const safeStart = Math.max(1, nextStart);
    setStartNumber(safeStart);
    setAnswers((prev) => buildEditedAnswers(questionCount, prev, safeStart));
  };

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
        defaultScorePoints: sheet.defaultScorePoints,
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
