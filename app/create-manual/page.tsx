"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { auth } from "@/lib/firebase";
import { onAuthStateChanged, User } from "firebase/auth";
import { saveAnswerSheet } from "@/app/actions";
import OmrLayout from "@/components/OmrLayout";

type ExtractedAnswer = {
  number: number;
  answer: string;
  kind: "choice" | "short";
  confidence: number;
  column: number;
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

export default function CreateManualPage() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  const [manualTitle, setManualTitle] = useState("");
  const [manualCount, setManualCount] = useState(40);
  const [manualAnswers, setManualAnswers] = useState<ExtractedAnswer[]>(() => buildManualAnswers(40));
  const [period, setPeriod] = useState("1");
  const [subject, setSubject] = useState("");

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      if (!currentUser) {
        router.push("/login");
      } else {
        setUser(currentUser);
        setLoading(false);
      }
    });
    return () => unsubscribe();
  }, [router]);

  const handleQuestionCountChange = (count: number) => {
    const nextCount = Math.max(1, count);
    setManualCount(nextCount);
    setManualAnswers((prev) => buildManualAnswers(nextCount, prev));
  };

  const userAnswersMap = useMemo(() => {
    const map: Record<string | number, string> = {};
    manualAnswers.forEach((ans) => {
      map[ans.number] = ans.answer;
    });
    return map;
  }, [manualAnswers]);

  const handleSaveManualSheet = async () => {
    if (!user) return;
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

    try {
      const sheetPayload = {
        title: manualTitle,
        pageLabel: subject.trim(),
        columns: Math.ceil(manualAnswers.length / 20),
        answers: manualAnswers,
        warnings: [`교시: ${period}교시 · 직접 수동 기입한 정답지 양식입니다.`],
        userId: user.uid,
      };

      const result = await saveAnswerSheet(sheetPayload);
      alert("정답지 등록이 완료되었습니다.");
      router.push(`/grading/${result.id}`);
    } catch (error) {
      console.error(error);
      alert("저장 과정에서 에러가 발생했습니다.");
    }
  };

  if (loading) return null;

  return (
    <main className="min-h-screen bg-[#f1f2ec] p-4 lg:p-8 flex flex-col items-center">
      <div className="w-full max-w-7xl mb-4 bg-white border border-[#cfd7cc] p-4 flex items-center justify-between shadow-xs">
        <div>
          <h2 className="text-md font-black text-[#101612]">✍️ 수동 OMR 정답 마킹 설정</h2>
          <p className="text-xs text-[#566158] mt-0.5">선택 과목 란을 필수로 입력해 주셔야 최종 정답지 저장이 허용됩니다.</p>
        </div>
        <button
          onClick={() => router.push("/")}
          className="text-xs font-semibold text-gray-600 border border-gray-300 bg-white px-3 py-1.5 hover:bg-gray-50 cursor-pointer"
        >
          대시보드로 가기
        </button>
      </div>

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
        onAction={handleSaveManualSheet}
        period={period}
        setPeriod={setPeriod}
      />
    </main>
  );
}
