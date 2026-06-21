"use client";

import { useEffect, useMemo, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { onAuthStateChanged, User } from "firebase/auth";
import { auth } from "@/lib/firebase";
import { cloneSharedSheet, getSharedSheetByToken, reportSharedSheet } from "@/app/actions";

type SharedSheet = {
  id: number;
  title: string;
  pageLabel: string;
  answers: Array<{ number: number; answer: string; kind: "choice" | "short" }>;
  purpose?: "workbook" | "mock" | "exam";
  shareToken: string;
  ownerEmail?: string | null;
  sharedViewCount?: number;
  sharedSolveCount?: number;
};

function getPurposeLabel(purpose?: string) {
  if (purpose === "mock") return "모의고사";
  if (purpose === "exam") return "시험지";
  return "문제집";
}

export default function SharedSheetDetailPage() {
  const router = useRouter();
  const params = useParams();
  const token = String(params?.token ?? "");
  const [user, setUser] = useState<User | null>(null);
  const [sheet, setSheet] = useState<SharedSheet | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [reason, setReason] = useState("");
  const shareUrl = useMemo(
    () => (typeof window === "undefined" ? "" : `${window.location.origin}/shared/${token}`),
    [token],
  );
  const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=260x260&data=${encodeURIComponent(shareUrl)}`;

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
    });
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      try {
        const data = await getSharedSheetByToken(token, user?.uid ?? null);
        setSheet(data as SharedSheet | null);
      } catch (error) {
        console.error(error);
      } finally {
        setLoading(false);
      }
    };
    void load();
  }, [token, user?.uid]);

  const handleClone = async () => {
    if (!user) {
      alert("내 정답지로 가져오려면 로그인이 필요합니다.");
      router.push("/login");
      return;
    }

    setSaving(true);
    try {
      const result = await cloneSharedSheet(token, user.uid);
      router.push(`/grading/${result.id}`);
    } catch (error) {
      console.error(error);
      alert(error instanceof Error ? error.message : "정답지를 가져오지 못했습니다.");
      setSaving(false);
    }
  };

  const handleReport = async () => {
    try {
      await reportSharedSheet(token, user?.uid ?? null, reason);
      setReason("");
      alert("신고가 접수되었습니다. 관리자가 수동으로 검토합니다.");
    } catch (error) {
      console.error(error);
      alert(error instanceof Error ? error.message : "신고 접수 중 오류가 발생했습니다.");
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f7f8f4]">
        <p className="animate-pulse text-sm font-bold text-[#3d7655]">공유 답지를 불러오는 중...</p>
      </div>
    );
  }

  if (!sheet) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center bg-[#f7f8f4] p-4">
        <p className="text-sm font-black text-[#101612]">공유가 해제되었거나 차단된 답지입니다.</p>
        <button
          type="button"
          onClick={() => router.push("/shared")}
          className="mt-4 h-11 border border-[#cfd7cc] bg-white px-4 text-xs font-bold"
        >
          공유 목록으로
        </button>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[#f7f8f4] text-[#17201b]">
      <section className="mx-auto grid max-w-7xl gap-3 px-3 py-3 pb-24 sm:gap-4 sm:py-4 sm:pb-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="border border-[#cfd7cc] bg-white p-3 shadow-xs sm:p-4">
          <div className="flex flex-col gap-3 border-b border-[#dfe4dc] pb-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <p className="text-xs font-black text-[#214832]">{getPurposeLabel(sheet.purpose)}</p>
              <h1 className="mt-1 text-xl font-black leading-tight">{sheet.title}</h1>
              <p className="mt-1 text-xs font-semibold text-[#667067]">
                {sheet.pageLabel || "과목 미입력"} · {sheet.answers.length}문항 · 등록자 {sheet.ownerEmail || "익명"}
              </p>
              <p className="mt-2 text-xs font-black text-[#214832]">
                {sheet.sharedSolveCount ?? 0}명이 풀었어요 · 조회 {sheet.sharedViewCount ?? 0}
              </p>
            </div>
            <button
              type="button"
              onClick={handleClone}
              disabled={saving}
              className="hidden h-11 bg-[#214832] px-4 text-xs font-black text-white disabled:cursor-wait disabled:opacity-60 sm:block"
            >
              내 정답지로 가져오기
            </button>
          </div>

          <div className="mt-3 grid grid-cols-5 gap-1.5 sm:mt-4 sm:grid-cols-8 sm:gap-2 lg:grid-cols-10">
            {sheet.answers.map((item) => (
              <div key={item.number} className="min-h-14 border border-[#dfe4dc] bg-[#fbfcfa] p-2 text-center">
                <p className="text-[10px] font-black text-[#667067]">{item.number}</p>
                <p className="mt-1 font-mono text-sm font-black text-[#101612]">{item.answer}</p>
              </div>
            ))}
          </div>
        </div>

        <aside className="grid gap-3">
          <div className="border border-[#cfd7cc] bg-white p-4 shadow-xs">
            <p className="text-xs font-black text-[#566158]">공유 링크</p>
            <input
              readOnly
              value={shareUrl}
              className="mt-2 h-11 w-full border border-[#cfd7cc] bg-[#f8fafc] px-2 text-xs font-bold"
            />
            <button
              type="button"
              onClick={() => void navigator.clipboard?.writeText(shareUrl)}
              className="mt-2 h-11 w-full border border-[#214832] bg-[#eef6e9] text-xs font-black text-[#214832]"
            >
              링크 복사
            </button>
          </div>

          <div className="border border-[#cfd7cc] bg-white p-4 text-center shadow-xs">
            <p className="mb-3 text-xs font-black text-[#566158]">QR 코드</p>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={qrUrl} alt="공유 QR 코드" className="mx-auto h-[260px] w-[260px] max-w-full" />
          </div>

          <div className="border border-[#cfd7cc] bg-white p-4 shadow-xs">
            <p className="text-xs font-black text-[#a8201a]">신고</p>
            <textarea
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="이상한 답지, 광고, 부적절한 내용 등"
              className="mt-2 min-h-28 w-full border border-[#cfd7cc] bg-[#f8fafc] p-3 text-base font-semibold outline-hidden placeholder:text-sm sm:text-sm"
            />
            <button
              type="button"
              onClick={handleReport}
              className="mt-2 h-11 w-full border border-[#a8201a] bg-white text-xs font-black text-[#a8201a]"
            >
              신고 접수
            </button>
          </div>
        </aside>
      </section>
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-[#cfd7cc] bg-white p-3 shadow-lg sm:hidden">
        <button
          type="button"
          onClick={handleClone}
          disabled={saving}
          className="h-12 w-full bg-[#214832] text-sm font-black text-white disabled:cursor-wait disabled:opacity-60"
        >
          내 정답지로 가져오기
        </button>
      </div>
    </main>
  );
}
