"use client";

import { useEffect, useMemo, useState } from "react";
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

// 피로도가 가장 낮은 모노크롬 차콜 블랙 테마로 고정
const BLACK_OMR_THEME = {
  primary: "border-[#1e293b] text-[#1e293b]",
  fillBg: "bg-[#1e293b]",
  accentBg: "bg-[#f8fafc]",
  solidText: "text-[#1e293b]",
  cellBorder: "border-[#cbd5e1]"
};

export default function GradingPage() {
  const router = useRouter();
  const params = useParams();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  const [activeSheet, setActiveSheet] = useState<ScanResult | null>(null);
  const [userAnswers, setUserAnswers] = useState<Record<string | number, string>>({});
  const [isGraded, setIsGraded] = useState(false);

  // OMR 기재용 메타 정보
  const [examineeTitle, setExamineeTitle] = useState("");
  const [examineeSubject, setExamineeSubject] = useState("");
  const [period, setPeriod] = useState("1");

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
  }, [router, params]);

  const fetchSheetWorkspace = async (uid: string, sheetId: number) => {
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
      } else {
        const clean: Record<string | number, string> = {};
        target.answers.forEach((ans: any) => {
          clean[ans.number] = "";
        });
        setUserAnswers(clean);
      }
    } catch (e) {
      console.error(e);
    }
  };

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

  const answersList = activeSheet?.answers ?? [];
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
          {!isGraded ? (
            <button
              onClick={() => {
                setIsGraded(true);
                void syncProgress(userAnswers, true);
              }}
              className="px-4 py-2 bg-[#214832] text-white text-xs font-bold hover:bg-[#153021] cursor-pointer"
            >
              마킹 답안 채점 수행
            </button>
          ) : (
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
          )}

          <button
            onClick={() => router.push("/")}
            className="px-4 py-2 bg-white border border-gray-300 text-gray-700 text-xs font-bold hover:bg-gray-50 cursor-pointer"
          >
            대시보드 복귀
          </button>
        </div>
      </div>

      {/* 공통 OMR 컴포넌트 호출 (차콜 블랙 테마 전달) */}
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
    </main>
  );
}