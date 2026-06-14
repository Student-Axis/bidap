"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { onAuthStateChanged, User } from "firebase/auth";
import { auth } from "@/lib/firebase";
import {
  deleteStudyRoom,
  deleteRoomExamSession,
  getRoomDetail,
  removeRoomMember,
  removeRoomSheet,
  setRoomMemberRole,
  updateStudyRoom,
} from "@/app/actions";

type RoomMember = {
  userId: string;
  nickname?: string | null;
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
};

type RoomDetail = {
  room: {
    id: number;
    name: string;
    inviteToken: string;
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
  return member.nickname || member.email || "이 멤버";
}

export default function RoomManagePage() {
  const router = useRouter();
  const params = useParams();
  const roomId = Number(params?.id);
  const [user, setUser] = useState<User | null>(null);
  const [detail, setDetail] = useState<RoomDetail | null>(null);
  const [roomName, setRoomName] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [deletingSessionId, setDeletingSessionId] = useState<number | null>(null);

  const isOwner = detail?.room.myRole === "owner";
  const inviteUrl = useMemo(() => {
    if (!detail || typeof window === "undefined") return "";
    return `${window.location.origin}/rooms?invite=${detail.room.inviteToken}`;
  }, [detail]);
  const qrUrl = inviteUrl
    ? `https://api.qrserver.com/v1/create-qr-code/?size=240x240&data=${encodeURIComponent(inviteUrl)}`
    : "";

  const loadRoom = useCallback(async (uid: string) => {
    setLoading(true);
    try {
      const roomData = await getRoomDetail(roomId, uid);
      const nextDetail = roomData as unknown as RoomDetail;
      setDetail(nextDetail);
      setRoomName(nextDetail.room.name);
    } catch (error) {
      console.error(error);
      alert(error instanceof Error ? error.message : "방 관리 정보를 불러오지 못했습니다.");
      router.push(`/rooms/${roomId}`);
    } finally {
      setLoading(false);
    }
  }, [roomId, router]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      if (!currentUser) {
        router.push("/login");
        return;
      }
      void loadRoom(currentUser.uid);
    });

    return () => unsubscribe();
  }, [loadRoom, router]);

  const handleUpdateRoomName = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!user || saving) return;
    setSaving(true);
    try {
      await updateStudyRoom(roomId, user.uid, roomName);
      await loadRoom(user.uid);
    } catch (error) {
      console.error(error);
      alert(error instanceof Error ? error.message : "방 이름을 수정하지 못했습니다.");
    } finally {
      setSaving(false);
    }
  };

  const handleRole = async (member: RoomMember, role: "admin" | "member") => {
    if (!user || saving) return;
    setSaving(true);
    try {
      await setRoomMemberRole(roomId, member.userId, role, user.uid);
      await loadRoom(user.uid);
    } catch (error) {
      console.error(error);
      alert(error instanceof Error ? error.message : "역할을 변경하지 못했습니다.");
    } finally {
      setSaving(false);
    }
  };

  const handleRemoveMember = async (member: RoomMember) => {
    if (!user || saving) return;
    if (!confirm(`${getMemberName(member)}를 방에서 내보낼까요?`)) return;
    setSaving(true);
    try {
      await removeRoomMember(roomId, member.userId, user.uid);
      await loadRoom(user.uid);
    } catch (error) {
      console.error(error);
      alert(error instanceof Error ? error.message : "멤버를 내보내지 못했습니다.");
    } finally {
      setSaving(false);
    }
  };

  const handleRemoveSheet = async (sheet: RoomSheet) => {
    if (!user || saving) return;
    if (!confirm(`"${sheet.title}" 공통 문제를 방에서 제거할까요?`)) return;
    setSaving(true);
    try {
      await removeRoomSheet(roomId, sheet.roomSheetId, user.uid);
      await loadRoom(user.uid);
    } catch (error) {
      console.error(error);
      alert(error instanceof Error ? error.message : "공통 문제를 제거하지 못했습니다.");
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteSession = async (session: RoomDetail["sessions"][number]) => {
    if (!user || saving || deletingSessionId) return;
    if (!confirm(`"${session.sheetTitle}" 시험보기를 삭제할까요? 대기/시험 진행 기록이 함께 삭제됩니다.`)) return;
    setDeletingSessionId(session.id);
    try {
      await deleteRoomExamSession(session.id, user.uid);
      await loadRoom(user.uid);
    } catch (error) {
      console.error(error);
      alert(error instanceof Error ? error.message : "시험보기를 삭제하지 못했습니다.");
    } finally {
      setDeletingSessionId(null);
    }
  };

  const handleDeleteRoom = async () => {
    if (!user || saving) return;
    if (!confirm("방을 완전히 삭제할까요? 멤버와 공통 문제 연결이 모두 사라집니다.")) return;
    setSaving(true);
    try {
      await deleteStudyRoom(roomId, user.uid);
      router.push("/rooms");
    } catch (error) {
      console.error(error);
      alert(error instanceof Error ? error.message : "방을 삭제하지 못했습니다.");
    } finally {
      setSaving(false);
    }
  };

  if (loading || !detail) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#f7f8f4] px-4">
        <p className="text-sm font-black text-[#214832]">방 관리 정보를 불러오는 중...</p>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[#f7f8f4] text-[#17201b]">
      <header className="border-b border-[#d9ded4] bg-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-3 py-3 sm:px-5">
          <div className="min-w-0">
            <p className="text-[11px] font-black text-[#214832]">방 관리</p>
            <h1 className="truncate text-lg font-black">{detail.room.name}</h1>
          </div>
          <button
            type="button"
            onClick={() => router.push(`/rooms/${roomId}`)}
            className="h-11 shrink-0 border border-[#cfd7cc] bg-white px-3 text-xs font-black text-[#566158]"
          >
            방으로
          </button>
        </div>
      </header>

      <section className="mx-auto grid max-w-7xl gap-3 px-3 py-3 sm:px-5 sm:py-4 lg:grid-cols-[360px_1fr]">
        <aside className="grid gap-3">
          <section className="border border-[#cfd7cc] bg-white p-3 shadow-xs sm:p-4">
            <h2 className="text-base font-black">방 초대</h2>
            <input
              readOnly
              value={inviteUrl}
              onFocus={(event) => event.currentTarget.select()}
              className="mt-3 h-11 w-full border border-[#cfd7cc] bg-[#f8fafc] px-2 text-xs font-bold text-[#566158]"
            />
            <button
              type="button"
              onClick={() => void navigator.clipboard?.writeText(inviteUrl)}
              className="mt-2 h-11 w-full border border-[#214832] bg-[#214832] text-xs font-black text-white"
            >
              초대 링크 복사
            </button>
            <div className="mt-3 border border-[#dfe4dc] bg-[#fbfcfa] p-3 text-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={qrUrl} alt="방 초대 QR 코드" className="mx-auto h-[220px] w-[220px] max-w-full" />
            </div>
          </section>

          {isOwner && (
            <section className="border border-[#cfd7cc] bg-white p-3 shadow-xs sm:p-4">
              <h2 className="text-base font-black">방 정보 수정</h2>
              <form onSubmit={handleUpdateRoomName} className="mt-3">
                <label className="block">
                  <span className="text-xs font-black text-[#566158]">방 이름</span>
                  <input
                    value={roomName}
                    onChange={(event) => setRoomName(event.target.value)}
                    className="mt-2 h-12 w-full border border-[#cfd7cc] bg-[#f8fafc] px-3 text-base font-bold outline-hidden focus:border-[#214832]"
                  />
                </label>
                <button
                  type="submit"
                  disabled={saving || roomName.trim() === detail.room.name}
                  className="mt-2 h-11 w-full border border-[#214832] bg-[#eef6e9] text-xs font-black text-[#214832] disabled:opacity-45"
                >
                  방 이름 저장
                </button>
              </form>
              <button
                type="button"
                onClick={() => void handleDeleteRoom()}
                disabled={saving}
                className="mt-2 h-11 w-full border border-[#a8201a] bg-white text-xs font-black text-[#a8201a] disabled:opacity-45"
              >
                방 삭제
              </button>
            </section>
          )}

          <section className="border border-[#cfd7cc] bg-white p-3 shadow-xs sm:p-4">
            <h2 className="text-base font-black">공통 문제</h2>
            <p className="mt-1 text-xs font-bold text-[#667067]">추가는 별도 페이지에서 진행합니다.</p>
            <button
              type="button"
              onClick={() => router.push(`/rooms/${roomId}/add-sheet`)}
              className="mt-3 h-11 w-full border border-[#214832] bg-[#eef6e9] text-xs font-black text-[#214832]"
            >
              공통 문제 추가 페이지로
            </button>
            <button
              type="button"
              onClick={() => router.push("/create-manual")}
              className="mt-2 h-11 w-full border border-[#cfd7cc] bg-white text-xs font-black text-[#566158]"
            >
              새 문제집/모고 만들기
            </button>
          </section>
        </aside>

        <div className="grid gap-3">
          <section className="border border-[#cfd7cc] bg-white shadow-xs">
            <div className="border-b border-[#dfe4dc] bg-[#fbfcfa] px-3 py-3 sm:px-4">
              <h2 className="text-base font-black">멤버 관리</h2>
              <p className="mt-0.5 text-xs font-bold text-[#667067]">방장은 관리자 임명과 멤버 내보내기를 할 수 있습니다.</p>
            </div>
            <div className="divide-y divide-[#edf0ec]">
              {detail.members.map((member) => (
                <div key={member.userId} className="flex items-center justify-between gap-3 p-3 sm:p-4">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-black">{getMemberName(member)}</p>
                    <p className="mt-1 text-xs font-bold text-[#667067]">
                      {member.nickname && member.email ? `${member.email} · ` : ""}{getRoleLabel(member.role)}
                    </p>
                  </div>
                  {isOwner && member.role !== "owner" && (
                    <div className="flex shrink-0 flex-wrap justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => void handleRole(member, member.role === "admin" ? "member" : "admin")}
                        disabled={saving}
                        className="h-9 border border-[#cfd7cc] bg-white px-2 text-[11px] font-black text-[#566158] disabled:opacity-45"
                      >
                        {member.role === "admin" ? "관리자 해제" : "관리자 임명"}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleRemoveMember(member)}
                        disabled={saving}
                        className="h-9 border border-[#a8201a] bg-white px-2 text-[11px] font-black text-[#a8201a] disabled:opacity-45"
                      >
                        내보내기
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>

          <section className="border border-[#cfd7cc] bg-white shadow-xs">
            <div className="border-b border-[#dfe4dc] bg-[#fbfcfa] px-3 py-3 sm:px-4">
              <h2 className="text-base font-black">공통 문제 관리</h2>
              <p className="mt-0.5 text-xs font-bold text-[#667067]">{detail.sheets.length}개 등록됨</p>
            </div>
            {detail.sheets.length === 0 ? (
              <p className="p-8 text-center text-xs font-bold text-[#667067]">아직 방 공통 문제가 없습니다.</p>
            ) : (
              <div className="grid gap-3 p-3 sm:grid-cols-2 sm:p-4">
                {detail.sheets.map((sheet) => (
                  <article key={sheet.roomSheetId} className="border border-[#dfe4dc] bg-white p-3">
                    <h3 className="line-clamp-2 text-sm font-black">{sheet.title}</h3>
                    <p className="mt-1 text-xs font-bold text-[#667067]">
                      {getPurposeLabel(sheet.purpose)} · {sheet.pageLabel || "과목 없음"} · {sheet.answerCount}문항
                    </p>
                    <button
                      type="button"
                      onClick={() => void handleRemoveSheet(sheet)}
                      disabled={saving}
                      className="mt-3 h-10 w-full border border-[#a8201a] bg-white text-xs font-black text-[#a8201a] disabled:opacity-45"
                    >
                      공통 문제 제거
                    </button>
                  </article>
                ))}
              </div>
            )}
          </section>

          <section className="border border-[#cfd7cc] bg-white shadow-xs">
            <div className="border-b border-[#dfe4dc] bg-[#fbfcfa] px-3 py-3 sm:px-4">
              <h2 className="text-base font-black">시험보기 관리</h2>
              <p className="mt-0.5 text-xs font-bold text-[#667067]">{detail.sessions.length}개 진행 중</p>
            </div>
            {detail.sessions.length === 0 ? (
              <p className="p-8 text-center text-xs font-bold text-[#667067]">삭제할 시험보기가 없습니다.</p>
            ) : (
              <div className="grid gap-3 p-3 sm:grid-cols-2 sm:p-4">
                {detail.sessions.map((session) => (
                  <article key={session.id} className="border border-[#dfe4dc] bg-white p-3">
                    <div className="flex items-start justify-between gap-3">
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
                    {(detail.room.myRole === "owner" || detail.room.myRole === "admin" || session.createdByUserId === user?.uid) && (
                      <button
                        type="button"
                        onClick={() => void handleDeleteSession(session)}
                        disabled={saving || deletingSessionId === session.id}
                        className="mt-3 h-10 w-full border border-[#a8201a] bg-white text-xs font-black text-[#a8201a] disabled:cursor-wait disabled:opacity-45"
                      >
                        {deletingSessionId === session.id ? "삭제 중" : "시험보기 삭제"}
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
