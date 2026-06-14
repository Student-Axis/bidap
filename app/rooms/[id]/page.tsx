"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { onAuthStateChanged, User } from "firebase/auth";
import { auth } from "@/lib/firebase";
import { createRoomExamSession, deleteRoomExamSession, getRoomDetail } from "@/app/actions";

type RoomMember = {
  userId: string;
  nickname?: string | null;
  email?: string | null;
  role: "owner" | "admin" | "member";
  answeredCount: number;
  totalCount: number;
  progressPercent: number;
  isOnline?: boolean;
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
  sessions: Array<{
    id: number;
    sheetId: number;
    status: "waiting" | "running" | "finished";
    durationSeconds: number;
    startedAt?: string | null;
    createdByUserId: string;
    sheetTitle: string;
    purpose?: "workbook" | "mock" | "exam";
    participantCount: number;
    readyCount: number;
    finishedCount: number;
  }>;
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

function getMemberName(member: Pick<RoomMember, "nickname" | "email">) {
  return member.nickname || member.email || "이름 없음";
}

export default function RoomDetailPage() {
  const router = useRouter();
  const params = useParams();
  const roomId = Number(params?.id);
  const [user, setUser] = useState<User | null>(null);
  const [detail, setDetail] = useState<RoomDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [startingSheetId, setStartingSheetId] = useState<number | null>(null);
  const [deletingSessionId, setDeletingSessionId] = useState<number | null>(null);

  const loadRoom = useCallback(async (uid: string, options?: { silent?: boolean }) => {
    const silent = Boolean(options?.silent);
    if (silent) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    try {
      const roomData = await getRoomDetail(roomId, uid);
      setDetail(roomData as unknown as RoomDetail);
    } catch (error) {
      console.error(error);
      alert(error instanceof Error ? error.message : "방 정보를 불러오지 못했습니다.");
      router.push("/rooms");
    } finally {
      if (silent) {
        setRefreshing(false);
      } else {
        setLoading(false);
      }
    }
  }, [roomId, router]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      if (!currentUser) {
        router.push("/login");
        return;
      }
      setUser(currentUser);
      void loadRoom(currentUser.uid);
    });

    return () => unsubscribe();
  }, [loadRoom, router]);

  const handleStartTogether = async (sheet: RoomSheet) => {
    if (!user || startingSheetId) return;
    setStartingSheetId(sheet.id);
    try {
      const defaultMinutes = sheet.purpose === "mock" ? 80 : 50;
      const session = await createRoomExamSession(roomId, sheet.id, user.uid, defaultMinutes);
      router.push(`/rooms/${roomId}/exam/${session.id}`);
    } catch (error) {
      console.error(error);
      alert(error instanceof Error ? error.message : "같이 시험보기를 시작하지 못했습니다.");
    } finally {
      setStartingSheetId(null);
    }
  };

  const handleDeleteSession = async (session: RoomDetail["sessions"][number]) => {
    if (!user || deletingSessionId) return;
    if (!confirm(`"${session.sheetTitle}" 시험보기를 삭제할까요? 대기/시험 진행 기록이 함께 삭제됩니다.`)) return;

    setDeletingSessionId(session.id);
    try {
      await deleteRoomExamSession(session.id, user.uid);
      await loadRoom(user.uid, { silent: true });
    } catch (error) {
      console.error(error);
      alert(error instanceof Error ? error.message : "시험보기를 삭제하지 못했습니다.");
    } finally {
      setDeletingSessionId(null);
    }
  };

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
          <div className="flex shrink-0 flex-wrap justify-end gap-2">
            <button
              type="button"
              onClick={() => user && void loadRoom(user.uid, { silent: true })}
              disabled={refreshing}
              className="h-11 border border-[#214832] bg-white px-3 text-xs font-black text-[#214832] disabled:opacity-45"
            >
              {refreshing ? "갱신 중" : "새로고침"}
            </button>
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
                      <div className="flex min-w-0 items-center gap-2">
                        <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${member.isOnline ? "bg-emerald-500" : "bg-[#cfd7cc]"}`} />
                        <p className="truncate text-sm font-black">{getMemberName(member)}</p>
                      </div>
                      <p className="mt-1 text-xs font-bold text-[#667067]">
                        {member.nickname && member.email ? `${member.email} · ` : ""}{getRoleLabel(member.role)} · {member.isOnline ? "라이브" : "오프라인"} · {member.answeredCount}/{member.totalCount}문항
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

          {detail.sessions.length > 0 && (
            <section className="border border-[#cfd7cc] bg-white shadow-xs">
              <div className="border-b border-[#dfe4dc] bg-[#fbfcfa] px-3 py-3 sm:px-4">
                <h2 className="text-base font-black">진행 중인 같이 시험보기</h2>
                <p className="mt-0.5 text-xs font-bold text-[#667067]">대기실 또는 시험방에 다시 들어갈 수 있습니다.</p>
              </div>
              <div className="grid gap-3 p-3 sm:grid-cols-2 sm:p-4 xl:grid-cols-3">
                {detail.sessions.map((session) => (
                  <article key={session.id} className="border border-[#dfe4dc] bg-white p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="line-clamp-2 text-sm font-black">{session.sheetTitle}</h3>
                        <p className="mt-1 text-xs font-bold text-[#667067]">
                          {session.status === "waiting"
                            ? `대기 중 · 준비 ${session.readyCount}/${session.participantCount}`
                            : `시험 중 · 종료 ${session.finishedCount}/${session.participantCount}`}
                        </p>
                      </div>
                      <span className="shrink-0 border border-[#214832] bg-[#eef6e9] px-2 py-1 text-[10px] font-black text-[#214832]">
                        {session.status === "waiting" ? "대기" : "라이브"}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => router.push(`/rooms/${roomId}/exam/${session.id}`)}
                      className="mt-3 h-11 w-full border border-[#214832] bg-[#214832] text-xs font-black text-white"
                    >
                      들어가기
                    </button>
                    {(detail.room.myRole === "owner" || detail.room.myRole === "admin" || session.createdByUserId === user?.uid) && (
                      <button
                        type="button"
                        onClick={() => void handleDeleteSession(session)}
                        disabled={deletingSessionId === session.id}
                        className="mt-2 h-11 w-full border border-[#a8201a] bg-white text-xs font-black text-[#a8201a] disabled:cursor-wait disabled:opacity-45"
                      >
                        {deletingSessionId === session.id ? "삭제 중" : "시험보기 삭제"}
                      </button>
                    )}
                  </article>
                ))}
              </div>
            </section>
          )}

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
                    {(sheet.purpose === "mock" || sheet.purpose === "exam") && (
                      <button
                        type="button"
                        onClick={() => void handleStartTogether(sheet)}
                        disabled={startingSheetId === sheet.id}
                        className="mt-2 h-11 w-full border border-[#214832] bg-[#214832] text-xs font-black text-white disabled:opacity-45"
                      >
                        {startingSheetId === sheet.id ? "시험방 생성 중..." : "같이 시험"}
                      </button>
                    )}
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
