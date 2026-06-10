"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { onAuthStateChanged, User } from "firebase/auth";
import { auth } from "@/lib/firebase";
import { createStudyRoom, getUserRooms, joinRoomByToken } from "@/app/actions";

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

  const loadRooms = useCallback(async (uid: string) => {
    setLoading(true);
    try {
      const rows = await getUserRooms(uid);
      setRooms(rows as StudyRoom[]);
    } catch (error) {
      console.error(error);
      alert(error instanceof Error ? error.message : "방 목록을 불러오지 못했습니다.");
    } finally {
      setLoading(false);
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
      }
      void loadRooms(currentUser.uid);
    });

    return () => unsubscribe();
  }, [loadRooms, router]);

  const handleCreate = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!user || saving) return;

    setSaving(true);
    try {
      const room = await createStudyRoom(user.uid, user.email, roomName);
      setRoomName("");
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
      router.push(`/rooms/${room.id}`);
    } catch (error) {
      console.error(error);
      alert(error instanceof Error ? error.message : "방에 입장하지 못했습니다.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <main className="min-h-screen bg-[#f7f8f4] text-[#17201b]">
      <header className="border-b border-[#d9ded4] bg-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-3 py-3 sm:px-5">
          <div className="min-w-0">
            <h1 className="text-lg font-black">스터디 방</h1>
            <p className="mt-0.5 hidden text-xs font-bold text-[#667067] sm:block">초대 링크로 같이 풀고, 서로 풀이 퍼센트만 확인합니다.</p>
          </div>
          <button
            type="button"
            onClick={() => router.push("/")}
            className="h-11 shrink-0 border border-[#cfd7cc] bg-white px-3 text-xs font-black text-[#566158]"
          >
            대시보드
          </button>
        </div>
      </header>

      <section className="mx-auto grid max-w-7xl gap-3 px-3 py-3 sm:px-5 sm:py-4 lg:grid-cols-[380px_1fr]">
        <div className="grid gap-3">
          <form onSubmit={handleCreate} className="border border-[#cfd7cc] bg-white p-3 shadow-xs sm:p-4">
            <h2 className="text-base font-black">새 방 만들기</h2>
            <input
              value={roomName}
              onChange={(event) => setRoomName(event.target.value)}
              placeholder="예: 6월 모고 같이 풀기"
              className="mt-3 h-12 w-full border border-[#cfd7cc] bg-[#f8fafc] px-3 text-base font-bold outline-hidden focus:border-[#214832]"
            />
            <button
              type="submit"
              disabled={saving || roomName.trim() === ""}
              className="mt-2 h-12 w-full border border-[#214832] bg-[#214832] text-sm font-black text-white disabled:opacity-45"
            >
              방 생성
            </button>
          </form>

          <form onSubmit={handleJoin} className="border border-[#cfd7cc] bg-white p-3 shadow-xs sm:p-4">
            <h2 className="text-base font-black">초대 링크로 입장</h2>
            <input
              value={inviteToken}
              onChange={(event) => setInviteToken(event.target.value)}
              placeholder="초대 코드 또는 링크"
              className="mt-3 h-12 w-full border border-[#cfd7cc] bg-[#f8fafc] px-3 text-base font-bold outline-hidden focus:border-[#214832]"
            />
            <button
              type="submit"
              disabled={saving || inviteToken.trim() === ""}
              className="mt-2 h-12 w-full border border-[#214832] bg-[#eef6e9] text-sm font-black text-[#214832] disabled:opacity-45"
            >
              입장
            </button>
          </form>
        </div>

        <section className="border border-[#cfd7cc] bg-white shadow-xs">
          <div className="border-b border-[#dfe4dc] bg-[#fbfcfa] px-3 py-3 sm:px-4">
            <h2 className="text-base font-black">내 방</h2>
            <p className="mt-0.5 text-xs font-bold text-[#667067]">{rooms.length}개 참여 중</p>
          </div>

          {loading ? (
            <p className="p-8 text-center text-xs font-bold text-[#667067]">방 목록을 불러오는 중...</p>
          ) : rooms.length === 0 ? (
            <p className="p-8 text-center text-xs font-bold text-[#667067]">아직 참여 중인 방이 없습니다.</p>
          ) : (
            <div className="divide-y divide-[#edf0ec]">
              {rooms.map((room) => (
                <button
                  key={room.id}
                  type="button"
                  onClick={() => router.push(`/rooms/${room.id}`)}
                  className="flex w-full items-center justify-between gap-3 p-3 text-left hover:bg-[#fbfcfa] sm:p-4"
                >
                  <div className="min-w-0">
                    <div className="flex min-w-0 items-center gap-2">
                      <h3 className="truncate text-base font-black">{room.name}</h3>
                      <span className="shrink-0 border border-[#cfd7cc] bg-[#f8fafc] px-1.5 py-0.5 text-[10px] font-black text-[#566158]">
                        {getRoleLabel(room.role)}
                      </span>
                    </div>
                    <p className="mt-1 text-xs font-bold text-[#667067]">멤버 {room.memberCount}명 · 공통 문제 {room.sheetCount}개</p>
                  </div>
                  <span className="shrink-0 text-xs font-black text-[#214832]">열기</span>
                </button>
              ))}
            </div>
          )}
        </section>
      </section>
    </main>
  );
}
