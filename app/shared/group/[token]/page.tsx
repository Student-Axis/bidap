"use client";

import { useEffect, useMemo, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { onAuthStateChanged, User } from "firebase/auth";
import { auth } from "@/lib/firebase";
import { cloneSharedSheetGroup, getSharedSheetGroupByToken } from "@/app/actions";

type SharedGroupSheet = {
  id: number;
  title: string;
  pageLabel: string;
  answers: Array<{ number: number; answer: string; kind: "choice" | "short" }>;
  purpose?: "workbook" | "mock" | "exam";
};

type SharedGroup = {
  id: number;
  name: string;
  shareToken: string;
  ownerEmail?: string | null;
  sheets: SharedGroupSheet[];
};

function getPurposeLabel(purpose?: string) {
  if (purpose === "mock") return "모의고사";
  if (purpose === "exam") return "시험지";
  return "문제집";
}

export default function SharedGroupDetailPage() {
  const router = useRouter();
  const params = useParams();
  const token = String(params?.token ?? "");
  const [user, setUser] = useState<User | null>(null);
  const [group, setGroup] = useState<SharedGroup | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [expandedSheetIds, setExpandedSheetIds] = useState<number[]>([]);
  const shareUrl = useMemo(
    () => (typeof window === "undefined" ? "" : `${window.location.origin}/shared/group/${token}`),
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
        const data = await getSharedSheetGroupByToken(token);
        setGroup(data as SharedGroup | null);
        setExpandedSheetIds([]);
      } catch (error) {
        console.error(error);
      } finally {
        setLoading(false);
      }
    };
    void load();
  }, [token]);

  const handleClone = async () => {
    if (!user) {
      alert("내 정답지로 가져오려면 로그인이 필요합니다.");
      router.push("/login");
      return;
    }

    setSaving(true);
    try {
      await cloneSharedSheetGroup(token, user.uid);
      router.push("/");
    } catch (error) {
      console.error(error);
      alert(error instanceof Error ? error.message : "공유 그룹을 가져오지 못했습니다.");
      setSaving(false);
    }
  };

  const toggleSheetDetail = (sheetId: number) => {
    setExpandedSheetIds((current) =>
      current.includes(sheetId) ? current.filter((id) => id !== sheetId) : [...current, sheetId],
    );
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f7f8f4]">
        <p className="animate-pulse text-sm font-bold text-[#3d7655]">공유 그룹을 불러오는 중...</p>
      </div>
    );
  }

  if (!group) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center bg-[#f7f8f4] p-4">
        <p className="text-sm font-black text-[#101612]">공유가 해제되었거나 차단된 그룹입니다.</p>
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
              <p className="text-xs font-black text-[#214832]">공유 정답지 그룹</p>
              <h1 className="mt-1 text-xl font-black leading-tight">{group.name}</h1>
              <p className="mt-1 text-xs font-semibold text-[#667067]">
                {group.sheets.length}개 정답지 · 등록자 {group.ownerEmail || "익명"}
              </p>
            </div>
            <button
              type="button"
              onClick={handleClone}
              disabled={saving}
              className="hidden h-11 bg-[#214832] px-4 text-xs font-black text-white disabled:cursor-wait disabled:opacity-60 sm:block"
            >
              그룹 전체 가져오기
            </button>
          </div>

          <div className="mt-3 grid gap-3 md:grid-cols-2">
            {group.sheets.map((sheet) => {
              const isExpanded = expandedSheetIds.includes(sheet.id);
              return (
                <article key={sheet.id} className="border border-[#dfe4dc] bg-[#fbfcfa] p-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h2 className="truncate text-sm font-black text-[#101612]">{sheet.title}</h2>
                      <p className="mt-1 text-xs font-semibold text-[#667067]">
                        {getPurposeLabel(sheet.purpose)} · {sheet.pageLabel || "과목 미입력"} · {sheet.answers.length}문항
                      </p>
                    </div>
                  </div>

                  <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <p className="text-xs font-bold text-[#667067]">답안 상세는 자세히에서 확인</p>
                    <button
                      type="button"
                      onClick={() => toggleSheetDetail(sheet.id)}
                      className="h-11 w-full border border-[#214832] bg-white px-3 text-sm font-black text-[#214832] hover:bg-[#eef6e9] sm:h-9 sm:w-auto sm:text-xs"
                    >
                      {isExpanded ? "접기" : "자세히 보기"}
                    </button>
                  </div>

                  {isExpanded && (
                    <div className="mt-3 border-t border-[#dfe4dc] pt-3">
                      <div className="grid grid-cols-5 gap-1 sm:grid-cols-6">
                        {sheet.answers.map((item) => (
                          <div key={item.number} className="min-h-12 border border-[#dfe4dc] bg-white p-1.5 text-center">
                            <p className="text-[10px] font-black text-[#667067]">{item.number}</p>
                            <p className="font-mono text-xs font-black text-[#101612]">{item.answer}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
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
            <img src={qrUrl} alt="공유 그룹 QR 코드" className="mx-auto h-[260px] w-[260px] max-w-full" />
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
          그룹 전체 가져오기
        </button>
      </div>
    </main>
  );
}
