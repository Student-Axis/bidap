"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { onAuthStateChanged } from "firebase/auth";
import { auth } from "@/lib/firebase";
import { getRoomDetail } from "@/app/actions";

type RoomMember = {
  userId: string;
  email?: string | null;
  role: "owner" | "admin" | "member";
  answeredCount: number;
  totalCount: number;
  progressPercent: number;
};

type RoomSheet = {
  id: number;
  roomSheetId: number;
  title: string;
  pageLabel?: string | null;
  purpose?: "workbook" | "mock" | "exam";
  answerCount: number;
  ownerEmail?: string | null;
};

type RoomDetail = {
  room: {
    id: number;
    name: string;
    inviteToken: string;
    ownerUserId: string;
    myRole: "owner" | "admin" | "member";
  };
  members: RoomMember[];
  sheets: RoomSheet[];
};

function getPurposeLabel(purpose?: string) {
  if (purpose === "mock") return "모의고사";
  if (purpose === "exam") return "시험지";
  return "문제집";
}

function getRoleLabel(role: string) {
  if (role === "owner") return "방장";
  if (role === "admin") return "관리자";
  return "멤버";
}

export default function RoomDetailPage() {
  const router = useRouter();
  const params = useParams();
  const roomId = Number(params?.id);
  const [detail, setDetail] = useState<RoomDetail | null>(null);
  const [loading, setLoading] = useState(true);

  const loadRoom = useCallback(async (uid: string) => {
    setLoading(true);
    try {
      const roomData = await getRoomDetail(roomId, uid);
      setDetail(roomData as RoomDetail);
    } catch (error) {
      console.error(error);
      alert(error instanceof Error ? error.message : "방 정보를 불러오지 못했습니다.");
      router.push("/rooms");
    } finally {
      setLoading(false);
    }
  }, [roomId, router]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      if (!currentUser) {
        router.push("/login");
        return;
      }
      void loadRoom(currentUser.uid);
    });

    return () => unsubscribe();
  }, [loadRoom, router]);

  if (loading || !detail) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#f7f8f4] px-4">
        <p className="text-sm font-black text-[#214832]">방 정보를 불러오는 중...</p>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[#f7f8f4] text-[#17201b]">
      <header className="border-b border-[#d9ded4] bg-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-3 py-3 sm:px-5">
          <div className="min-w-0">
            <p className="text-[11px] font-black text-[#214832]">{getRoleLabel(detail.room.myRole)}</p>
            <h1 className="truncate text-lg font-black">{detail.room.name}</h1>
          </div>
          <div className="flex shrink-0 gap-2">
            <button
              type="button"
              onClick={() => router.push(`/rooms/${roomId}/manage`)}
              className="h-11 border border-[#214832] bg-[#eef6e9] px-3 text-xs font-black text-[#214832]"
            >
              방 관리
            </button>
            <button
              type="button"
              onClick={() => router.push("/rooms")}
              className="h-11 border border-[#cfd7cc] bg-white px-3 text-xs font-black text-[#566158]"
            >
              방 목록
            </button>
            <button
              type="button"
              onClick={() => router.push("/")}
              className="h-11 border border-[#cfd7cc] bg-white px-3 text-xs font-black text-[#566158]"
            >
              대시보드
            </button>
          </div>
        </div>
      </header>

      <section className="mx-auto max-w-7xl px-3 py-3 sm:px-5 sm:py-4">
        <div className="grid gap-3">
          <section className="border border-[#cfd7cc] bg-white shadow-xs">
            <div className="border-b border-[#dfe4dc] bg-[#fbfcfa] px-3 py-3 sm:px-4">
              <h2 className="text-base font-black">친구들 풀이 퍼센트</h2>
              <p className="mt-0.5 text-xs font-bold text-[#667067]">정답률 없이 풀이 진행률만 보여줍니다.</p>
            </div>
            <div className="divide-y divide-[#edf0ec]">
              {detail.members.map((member) => (
                <div key={member.userId} className="p-3 sm:p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-black">{member.email || "이메일 없음"}</p>
                      <p className="mt-1 text-xs font-bold text-[#667067]">
                        {getRoleLabel(member.role)} · {member.answeredCount}/{member.totalCount}문항
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="text-sm font-black text-[#214832]">{member.progressPercent}%</span>
                    </div>
                  </div>
                  <div className="mt-2 h-2 overflow-hidden bg-[#e5e9e2]">
                    <div className="h-full bg-[#214832]" style={{ width: `${member.progressPercent}%` }} />
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section className="border border-[#cfd7cc] bg-white shadow-xs">
            <div className="flex items-center justify-between gap-3 border-b border-[#dfe4dc] bg-[#fbfcfa] px-3 py-3 sm:px-4">
              <div className="min-w-0">
                <h2 className="text-base font-black">공통 문제집과 모고</h2>
                <p className="mt-0.5 text-xs font-bold text-[#667067]">{detail.sheets.length}개 진행 중</p>
              </div>
              <button
                type="button"
                onClick={() => router.push(`/rooms/${roomId}/add-sheet`)}
                className="h-10 shrink-0 border border-[#214832] bg-[#eef6e9] px-3 text-xs font-black text-[#214832]"
              >
                문제 추가
              </button>
            </div>
            {detail.sheets.length === 0 ? (
              <p className="p-8 text-center text-xs font-bold text-[#667067]">아직 방 공통 문제가 없습니다.</p>
            ) : (
              <div className="grid gap-3 p-3 sm:grid-cols-2 sm:p-4 xl:grid-cols-3">
                {detail.sheets.map((sheet) => (
                  <article key={sheet.roomSheetId} className="border border-[#dfe4dc] bg-white p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="line-clamp-2 text-sm font-black">{sheet.title}</h3>
                        <p className="mt-1 text-xs font-bold text-[#667067]">
                          {getPurposeLabel(sheet.purpose)} · {sheet.pageLabel || "과목 없음"} · {sheet.answerCount}문항
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => router.push(`/grading/${sheet.id}?mode=${sheet.purpose ?? "workbook"}&room=${roomId}`)}
                      className="mt-3 h-11 w-full border border-[#214832] bg-[#eef6e9] text-xs font-black text-[#214832]"
                    >
                      풀기
                    </button>
                  </article>
                ))}
              </div>
            )}
          </section>
        </div>
      </section>
    </main>
  );
}
