"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { onAuthStateChanged, User } from "firebase/auth";
import { auth } from "@/lib/firebase";
import { createStudyRoom, getUserRooms, joinRoomByToken } from "@/app/actions";
import BidapSkeleton from "@/components/BidapSkeleton";

type StudyRoom = {
  id: number;
  name: string;
  inviteToken: string;
  role: "owner" | "admin" | "member";
  memberCount: number;
  sheetCount: number;
};

function getRoleLabel(role: string) {
  if (role === "owner") return "방장";
  if (role === "admin") return "관리자";
  return "멤버";
}

function extractInviteToken(value: string) {
  const cleanValue = value.trim();
  try {
    const url = new URL(cleanValue);
    return url.searchParams.get("invite") ?? cleanValue;
  } catch {
    return cleanValue;
  }
}

export default function RoomsPage() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [rooms, setRooms] = useState<StudyRoom[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [roomName, setRoomName] = useState("");
  const [inviteToken, setInviteToken] = useState("");
  const [actionMenuOpen, setActionMenuOpen] = useState(false);
  const [modalMode, setModalMode] = useState<"create" | "join" | null>(null);

  const loadRooms = useCallback(async (uid: string, options?: { silent?: boolean }) => {
    const silent = Boolean(options?.silent);
    if (!silent) {
      setLoading(true);
    }
    try {
      const rows = await getUserRooms(uid);
      setRooms(rows as StudyRoom[]);
    } catch (error) {
      console.error(error);
      if (!silent) {
        alert(error instanceof Error ? error.message : "방 목록을 불러오지 못했습니다.");
      }
    } finally {
      if (!silent) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      if (!currentUser) {
        router.push("/login");
        return;
      }

      const params = new URLSearchParams(window.location.search);
      const token = params.get("invite");
      if (token) {
        setInviteToken(token);
        setModalMode("join");
      }
      void loadRooms(currentUser.uid);
    });

    return () => unsubscribe();
  }, [loadRooms, router]);

  useEffect(() => {
    if (!user) return;
    const timer = window.setInterval(() => {
      void loadRooms(user.uid, { silent: true });
    }, 60 * 1000);

    return () => window.clearInterval(timer);
  }, [loadRooms, user]);

  const handleCreate = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!user || saving) return;

    setSaving(true);
    try {
      const room = await createStudyRoom(user.uid, user.email, roomName);
      setRoomName("");
      setModalMode(null);
      router.push(`/rooms/${room.id}`);
    } catch (error) {
      console.error(error);
      alert(error instanceof Error ? error.message : "방을 만들지 못했습니다.");
    } finally {
      setSaving(false);
    }
  };

  const handleJoin = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!user || saving) return;

    setSaving(true);
    try {
      const room = await joinRoomByToken(extractInviteToken(inviteToken), user.uid, user.email);
      setInviteToken("");
      setModalMode(null);
      router.push(`/rooms/${room.id}`);
    } catch (error) {
      console.error(error);
      alert(error instanceof Error ? error.message : "방에 입장하지 못했습니다.");
    } finally {
      setSaving(false);
    }
  };

  const totalMembers = rooms.reduce((sum, room) => sum + room.memberCount, 0);
  const totalSheets = rooms.reduce((sum, room) => sum + room.sheetCount, 0);

  return (
    <main className="min-h-screen bg-[#f7f8f4] text-[#17201b]">
      <header className="border-b border-[#d9ded4] bg-[linear-gradient(135deg,#ffffff_0%,#f1f7ed_100%)]">
        <div className="mx-auto grid max-w-7xl gap-4 px-3 py-5 sm:px-5 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-end">
          <div className="min-w-0">
            <p className="text-[11px] font-black uppercase tracking-[0.18em] text-[#5f7f62]">Study Rooms</p>
            <h1 className="mt-1 text-2xl font-black tracking-tight sm:text-3xl">스터디 방</h1>
            <p className="mt-2 max-w-2xl text-sm font-bold leading-6 text-[#667067]">
              초대 링크로 같이 풀고, 공통 문제 진행률을 한눈에 확인합니다.
            </p>
          </div>
          <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-1">
            <button
              type="button"
              onClick={() => setModalMode("create")}
              className="h-12 border border-[#214832] bg-[#214832] px-4 text-sm font-black text-white shadow-sm"
            >
              새 방 만들기
            </button>
            <button
              type="button"
              onClick={() => setModalMode("join")}
              className="h-12 border border-[#214832] bg-white px-4 text-sm font-black text-[#214832]"
            >
              초대 입장
            </button>
            <button
              type="button"
              onClick={() => router.push("/")}
              className="h-12 border border-[#cfd7cc] bg-white px-4 text-sm font-black text-[#566158]"
            >
              대시보드
            </button>
          </div>
        </div>
      </header>

      <section className="mx-auto max-w-7xl px-3 py-4 pb-28 sm:px-5 sm:py-5">
        <div className="grid gap-3 sm:grid-cols-3">
          {[
            ["참여 방", `${rooms.length}개`],
            ["함께 공부하는 멤버", `${totalMembers}명`],
            ["공통 문제", `${totalSheets}개`],
          ].map(([label, value]) => (
            <div key={label} className="border border-[#dfe4dc] bg-white px-4 py-3 shadow-xs">
              <p className="text-[11px] font-black text-[#667067]">{label}</p>
              <p className="mt-1 text-2xl font-black text-[#214832]">{value}</p>
            </div>
          ))}
        </div>

        <section className="mt-4">
          <div className="flex items-end justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-lg font-black">내 방</h2>
              <p className="mt-1 text-xs font-bold text-[#667067]">참여 중인 방을 선택해 공통 문제와 멤버 현황을 봅니다.</p>
            </div>
          </div>

          {loading ? (
            <div className="mt-3 border border-[#cfd7cc] bg-white shadow-xs">
              <BidapSkeleton variant="list" rows={3} />
            </div>
          ) : rooms.length === 0 ? (
            <div className="mt-3 border border-dashed border-[#b7c9b5] bg-white p-8 text-center shadow-xs">
              <p className="text-base font-black text-[#214832]">아직 참여 중인 방이 없습니다.</p>
              <p className="mt-2 text-xs font-bold leading-5 text-[#667067]">새 방을 만들거나 받은 초대 링크로 바로 입장하세요.</p>
              <div className="mx-auto mt-4 grid max-w-sm gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => setModalMode("create")}
                  className="h-11 border border-[#214832] bg-[#214832] text-xs font-black text-white"
                >
                  방 만들기
                </button>
                <button
                  type="button"
                  onClick={() => setModalMode("join")}
                  className="h-11 border border-[#214832] bg-white text-xs font-black text-[#214832]"
                >
                  초대 입장
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {rooms.map((room) => (
                <button
                  key={room.id}
                  type="button"
                  onClick={() => router.push(`/rooms/${room.id}`)}
                  className="group min-h-40 border border-[#dfe4dc] bg-white p-4 text-left shadow-xs transition hover:-translate-y-0.5 hover:border-[#9fbd9b] hover:shadow-sm"
                >
                  <div className="flex h-full flex-col">
                    <div className="flex items-start justify-between gap-3">
                      <span className="shrink-0 border border-[#cfd7cc] bg-[#f8fafc] px-2 py-1 text-[10px] font-black text-[#566158]">
                        {getRoleLabel(room.role)}
                      </span>
                      <span className="text-xs font-black text-[#214832] transition group-hover:translate-x-0.5">열기</span>
                    </div>
                    <h3 className="mt-4 line-clamp-2 text-xl font-black leading-6">{room.name}</h3>
                    <div className="mt-auto grid grid-cols-2 gap-2 pt-5">
                      <div className="bg-[#f8fafc] px-3 py-2">
                        <p className="text-[10px] font-black text-[#667067]">멤버</p>
                        <p className="mt-0.5 text-lg font-black text-[#17201b]">{room.memberCount}명</p>
                      </div>
                      <div className="bg-[#eef6e9] px-3 py-2">
                        <p className="text-[10px] font-black text-[#667067]">공통 문제</p>
                        <p className="mt-0.5 text-lg font-black text-[#214832]">{room.sheetCount}개</p>
                      </div>
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>
      </section>

      {actionMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/20"
          role="presentation"
          onClick={() => setActionMenuOpen(false)}
        >
          <div
            className="bidap-room-action-menu grid w-[min(280px,calc(100vw-32px))] gap-2 rounded-2xl border border-[#cfd7cc] bg-white p-3 shadow-xl"
            onClick={(event) => event.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => {
                setActionMenuOpen(false);
                setModalMode("create");
              }}
              className="min-h-14 rounded-xl border border-[#214832] bg-[#214832] px-4 text-left text-sm font-black text-white"
            >
              방 추가
              <span className="mt-1 block text-xs font-bold text-white/80">새 스터디 방을 만듭니다.</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setActionMenuOpen(false);
                setModalMode("join");
              }}
              className="min-h-14 rounded-xl border border-[#214832] bg-white px-4 text-left text-sm font-black text-[#214832]"
            >
              방 참여
              <span className="mt-1 block text-xs font-bold text-[#667067]">초대 코드 또는 링크를 입력합니다.</span>
            </button>
          </div>
        </div>
      )}

      {!modalMode && (
        <button
          type="button"
          onClick={() => setActionMenuOpen((open) => !open)}
          className="bidap-room-fab flex h-16 w-16 items-center justify-center rounded-full border border-[#214832] bg-[#214832] text-3xl font-black leading-none text-white shadow-xl transition hover:bg-[#183625]"
          aria-label="방 액션 열기"
          aria-expanded={actionMenuOpen}
        >
          +
        </button>
      )}

      {modalMode && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/45 px-3 py-4 sm:py-6"
          role="dialog"
          aria-modal="true"
          onClick={() => {
            if (!saving) setModalMode(null);
          }}
        >
          <form
            onSubmit={modalMode === "create" ? handleCreate : handleJoin}
            className="w-full max-w-md border border-[#cfd7cc] bg-white p-4 shadow-xl sm:p-5"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-black text-[#214832]">
                  {modalMode === "create" ? "ROOM CREATE" : "ROOM JOIN"}
                </p>
                <h2 className="mt-1 text-lg font-black text-[#101612]">
                  {modalMode === "create" ? "새 방 만들기" : "초대 링크로 입장"}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setModalMode(null)}
                disabled={saving}
                className="h-10 w-10 shrink-0 border border-[#cfd7cc] bg-white text-lg font-black disabled:opacity-45"
                aria-label="팝업 닫기"
              >
                ×
              </button>
            </div>

            {modalMode === "create" ? (
              <label className="mt-4 block">
                <span className="text-xs font-black text-[#566158]">방 이름</span>
                <input
                  autoFocus
                  value={roomName}
                  onChange={(event) => setRoomName(event.target.value)}
                  placeholder="예: 6월 모고 같이 풀기"
                  className="mt-2 h-12 w-full border border-[#cfd7cc] bg-[#f8fafc] px-3 text-base font-bold outline-hidden focus:border-[#214832]"
                />
              </label>
            ) : (
              <label className="mt-4 block">
                <span className="text-xs font-black text-[#566158]">초대 코드 또는 링크</span>
                <input
                  autoFocus
                  value={inviteToken}
                  onChange={(event) => setInviteToken(event.target.value)}
                  placeholder="초대 코드 또는 링크"
                  className="mt-2 h-12 w-full border border-[#cfd7cc] bg-[#f8fafc] px-3 text-base font-bold outline-hidden focus:border-[#214832]"
                />
              </label>
            )}

            <div className="mt-4 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setModalMode(null)}
                disabled={saving}
                className="h-12 border border-[#cfd7cc] bg-white text-sm font-black text-[#566158] disabled:opacity-45"
              >
                취소
              </button>
              <button
                type="submit"
                disabled={saving || (modalMode === "create" ? roomName.trim() === "" : inviteToken.trim() === "")}
                className="h-12 border border-[#214832] bg-[#214832] text-sm font-black text-white disabled:opacity-45"
              >
                {saving ? "처리 중" : modalMode === "create" ? "방 생성" : "입장"}
              </button>
            </div>
          </form>
        </div>
      )}
    </main>
  );
}
