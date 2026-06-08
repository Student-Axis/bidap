"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { auth, signOut } from "@/lib/firebase";
import { onAuthStateChanged, User } from "firebase/auth";
import { getUserSheets, deleteAnswerSheet } from "@/app/actions";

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
  answers: ExtractedAnswer[];
};

export default function DashboardPage() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [mySheets, setMySheets] = useState<ScanResult[]>([]);
  const [loadingSheets, setLoadingSheets] = useState(false);

  const loadUserSheets = useCallback(async (uid: string) => {
    setLoadingSheets(true);
    try {
      const data = await getUserSheets(uid);
      setMySheets(data as ScanResult[]);
    } catch (e) {
      console.error(e);
    } finally {
      setLoadingSheets(false);
    }
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      if (!currentUser) {
        // 비로그인 유저는 로그인 게이트로 강제 이동시킵니다.
        router.push("/login");
      } else {
        setUser(currentUser);
        setLoading(false);
        await loadUserSheets(currentUser.uid);
      }
    });
    return () => unsubscribe();
  }, [router, loadUserSheets]);

  const handleDelete = async (sheetId: number, event: React.MouseEvent) => {
    event.stopPropagation();
    if (!user || !confirm("정답지를 완전히 소거하시겠습니까? 관련된 사용자의 채점 진척 정보 또한 함께 일괄 삭제됩니다.")) return;
    try {
      await deleteAnswerSheet(sheetId, user.uid);
      alert("성공적으로 소거되었습니다.");
      loadUserSheets(user.uid);
    } catch (e) {
      console.error(e);
    }
  };

  const handleLogout = async () => {
    if (confirm("로그아웃 하시겠습니까?")) {
      await signOut(auth);
      router.push("/login");
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#f7f8f4] flex items-center justify-center">
        <p className="text-sm font-semibold text-[#3d7655] animate-pulse">보안 세션 및 대시보드 검증 중...</p>
      </div>
    );
  }

  return (
    <main className="min-h-screen bg-[#f7f8f4] text-[#17201b]">
      {/* 대시보드 헤더 */}
      <header className="border-b border-[#d9ded4] bg-white">
        <div className="mx-auto max-w-7xl px-5 py-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="text-lg font-black text-[#101612]">비답 대시보드</span>
            <span className="text-[10px] bg-[#eef6e9] text-[#214832] font-black px-2 py-0.5 rounded">DIDAP DASHBOARD</span>
          </div>
          <div className="flex items-center gap-4 text-xs">
            <span className="font-semibold text-[#566158] hidden sm:inline">{user?.email || "체험 모드 회원"}</span>
            <button
              onClick={handleLogout}
              className="px-2.5 py-1.5 border border-[#cfd7cc] bg-white hover:bg-red-50 hover:text-red-600 transition cursor-pointer"
            >
              로그아웃
            </button>
          </div>
        </div>
      </header>

      <section className="mx-auto max-w-7xl px-5 py-8">
        <div className="grid gap-8 lg:grid-cols-[1.1fr_0.9fr]">
          
          {/* 왼쪽: 새로운 데이터 수집 분기 */}
          <div className="space-y-6">
            <div className="border border-[#cfd7cc] bg-white p-6 shadow-xs">
              <h2 className="text-lg font-bold text-[#101612]">새 정답지 구성하기</h2>
              <p className="mt-1 text-sm text-[#566158]">채점 기준이 될 문제 번호와 모범 답안 템플릿을 등록합니다.</p>

              <div className="mt-6 grid gap-4 sm:grid-cols-2">
                <button
                  onClick={() => router.push("/create-ocr")}
                  className="border border-[#214832] bg-[#fdfefe] hover:bg-[#f2faf3] p-5 text-left transition cursor-pointer flex flex-col justify-between"
                >
                  <span className="text-2xl">📷</span>
                  <div className="mt-4">
                    <h3 className="font-bold text-[#214832] text-sm">OCR 촬영 스캔</h3>
                    <p className="mt-1 text-[11px] text-[#526058] leading-4">종이 답지를 카메라 기기로 촬영하여 문항과 원본 답을 자동 변환 및 감금합니다.</p>
                  </div>
                </button>

                <button
                  onClick={() => router.push("/create-manual")}
                  className="border border-[#cfd7cc] bg-white hover:bg-[#fcfcfa] p-5 text-left transition cursor-pointer flex flex-col justify-between"
                >
                  <span className="text-2xl">✍️</span>
                  <div className="mt-4">
                    <h3 className="font-bold text-[#101612] text-sm">수동 기입 개설</h3>
                    <p className="mt-1 text-[11px] text-[#566158] leading-4">문제 범위를 사용자가 선정한 후, 정답 키 값을 수동 배열화하여 잠금 처리합니다.</p>
                  </div>
                </button>
              </div>
            </div>
          </div>

          {/* 오른쪽: 정답지 목록 피드 */}
          <div className="border border-[#cfd7cc] bg-white p-6 shadow-xs flex flex-col">
            <div className="flex items-center justify-between border-b border-[#dfe4dc] pb-3 mb-4">
              <h2 className="text-md font-bold">내 저장 정답지 리스트</h2>
            </div>

            <div className="divide-y divide-[#dfe4dc] max-h-[380px] overflow-y-auto flex-1 pr-1">
              {loadingSheets ? (
                <p className="py-8 text-center text-xs text-[#566158]">로컬 클라이언트 통신 중...</p>
              ) : mySheets.length === 0 ? (
                <p className="py-12 text-center text-xs text-[#566158]">아직 정답지가 존재하지 않습니다. 상단 옵션을 통해 정답지를 제작하세요.</p>
              ) : (
                mySheets.map((sheet) => (
                  <div
                    key={sheet.id}
                    onClick={() => router.push(`/grading/${sheet.id}?mode=exam`)}
                    className="flex items-center justify-between py-3 px-1 hover:bg-[#fcfcfa] cursor-pointer transition group"
                  >
                    <div>
                      <p className="text-sm font-bold text-[#101612] group-hover:text-[#214832]">
                        {sheet.title}
                      </p>
                      <p className="mt-1 text-[11px] text-[#667067]">
                        문항 수: {sheet.answers.length}문항 (과목: {sheet.pageLabel})
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          router.push(`/grading/${sheet.id}?mode=workbook`);
                        }}
                        className="px-2 py-1 border border-[#214832] bg-[#eef6e9] text-[11px] font-bold text-[#214832] hover:bg-[#dff3e2] cursor-pointer"
                      >
                        문제집
                      </button>
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          router.push(`/grading/${sheet.id}?mode=exam`);
                        }}
                        className="px-2 py-1 border border-[#cfd7cc] bg-white text-[11px] font-bold text-[#566158] hover:bg-[#f8fafc] cursor-pointer"
                      >
                        시험지
                      </button>
                      <button
                        onClick={(e) => handleDelete(sheet.id as number, e)}
                        className="p-1 text-xs text-[#a8201a] hover:bg-red-50 cursor-pointer rounded"
                      >
                        삭제
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

        </div>
      </section>
    </main>
  );
}
