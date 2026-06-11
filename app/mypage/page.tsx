"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { onAuthStateChanged, User } from "firebase/auth";
import { auth } from "@/lib/firebase";
import { getUserProfile, updateUserNickname } from "@/app/actions";

type UserProfile = {
  id: string;
  email?: string | null;
  nickname?: string | null;
  createdAt?: string | null;
};

export default function MyPage() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [nickname, setNickname] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const loadProfile = useCallback(async (currentUser: User) => {
    setLoading(true);
    try {
      const nextProfile = await getUserProfile(currentUser.uid, currentUser.email);
      setProfile(nextProfile as UserProfile);
      setNickname(String(nextProfile?.nickname ?? ""));
    } catch (error) {
      console.error(error);
      alert(error instanceof Error ? error.message : "내 정보를 불러오지 못했습니다.");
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

      void loadProfile(currentUser);
    });

    return () => unsubscribe();
  }, [loadProfile, router]);

  const handleSave = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!user || saving) return;

    setSaving(true);
    try {
      const nextProfile = await updateUserNickname(user.uid, user.email, nickname);
      setProfile(nextProfile as UserProfile);
      setNickname(String(nextProfile?.nickname ?? ""));
      alert("닉네임을 저장했습니다.");
    } catch (error) {
      console.error(error);
      alert(error instanceof Error ? error.message : "닉네임을 저장하지 못했습니다.");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#f7f8f4] px-4 text-[#17201b]">
        <p className="border border-[#cfd7cc] bg-white px-5 py-4 text-sm font-black">내 정보를 불러오는 중...</p>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[#f7f8f4] text-[#17201b]">
      <header className="border-b border-[#d9ded4] bg-white">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-3 px-3 py-3 sm:px-5">
          <div className="min-w-0">
            <p className="text-[11px] font-black text-[#214832]">BIDAP ACCOUNT</p>
            <h1 className="truncate text-lg font-black">마이페이지</h1>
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

      <section className="mx-auto grid max-w-4xl gap-3 px-3 py-3 sm:px-5 sm:py-5">
        <section className="border border-[#cfd7cc] bg-white p-4 shadow-xs sm:p-5">
          <h2 className="text-base font-black">프로필</h2>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div className="border border-[#dfe4dc] bg-[#fbfcfa] p-3">
              <p className="text-[11px] font-black text-[#667067]">로그인 이메일</p>
              <p className="mt-1 break-all text-sm font-black">{profile?.email || user?.email || "이메일 없음"}</p>
            </div>
            <div className="border border-[#dfe4dc] bg-[#fbfcfa] p-3">
              <p className="text-[11px] font-black text-[#667067]">현재 닉네임</p>
              <p className="mt-1 text-sm font-black text-[#214832]">{profile?.nickname || "아직 설정하지 않음"}</p>
            </div>
          </div>
        </section>

        <form onSubmit={handleSave} className="border border-[#cfd7cc] bg-white p-4 shadow-xs sm:p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-black">닉네임 설정</h2>
              <p className="mt-1 text-xs font-bold text-[#667067]">방과 같이 시험 화면에서 이메일 대신 먼저 표시됩니다.</p>
            </div>
            <span className="shrink-0 text-xs font-black text-[#214832]">{nickname.trim().length}/20</span>
          </div>

          <label className="mt-4 block">
            <span className="text-xs font-black text-[#566158]">닉네임</span>
            <input
              value={nickname}
              onChange={(event) => setNickname(event.target.value.slice(0, 20))}
              placeholder="예: 수학왕"
              maxLength={20}
              className="mt-2 h-14 w-full border border-[#cfd7cc] bg-[#f8fafc] px-3 text-lg font-black outline-hidden focus:border-[#214832] sm:text-base"
            />
          </label>

          <div className="mt-3 grid grid-cols-2 gap-2 sm:flex sm:justify-end">
            <button
              type="button"
              onClick={() => setNickname("")}
              disabled={saving || nickname.trim() === ""}
              className="h-12 border border-[#cfd7cc] bg-white px-4 text-sm font-black text-[#566158] disabled:opacity-45"
            >
              비우기
            </button>
            <button
              type="submit"
              disabled={saving || nickname.trim() === String(profile?.nickname ?? "")}
              className="h-12 border border-[#214832] bg-[#214832] px-5 text-sm font-black text-white disabled:opacity-45"
            >
              {saving ? "저장 중..." : "저장"}
            </button>
          </div>
        </form>
      </section>
    </main>
  );
}
