"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { onAuthStateChanged, User } from "firebase/auth";
import { auth } from "@/lib/firebase";
import {
  addAdminEmail,
  getAdminStatus,
  getAdminSummary,
  removeAdminEmail,
} from "@/app/actions";

type AdminAccount = {
  id: number;
  email: string;
  createdAt?: string;
};

type AdminSummary = {
  pendingReports: number;
  sharedSheets: number;
  blockedSheets: number;
  admins: AdminAccount[];
};

export default function AdminPage() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [summary, setSummary] = useState<AdminSummary | null>(null);
  const [newEmail, setNewEmail] = useState("");

  const loadAdmin = useCallback(async (email: string | null | undefined) => {
    setLoading(true);
    try {
      const status = await getAdminStatus(email ?? null);
      setIsAdmin(status.isAdmin);

      if (status.isAdmin) {
        const data = await getAdminSummary(email ?? null);
        setSummary(data as AdminSummary);
      } else {
        setSummary(null);
      }
    } catch (error) {
      console.error(error);
      setIsAdmin(false);
      setSummary(null);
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
      void loadAdmin(currentUser.email);
    });

    return () => unsubscribe();
  }, [loadAdmin, router]);

  const handleAddAdmin = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!user || saving) return;

    setSaving(true);
    try {
      await addAdminEmail(user.email ?? null, newEmail);
      setNewEmail("");
      await loadAdmin(user.email);
    } catch (error) {
      console.error(error);
      alert(error instanceof Error ? error.message : "관리자 이메일을 추가하지 못했습니다.");
    } finally {
      setSaving(false);
    }
  };

  const handleRemoveAdmin = async (email: string) => {
    if (!user || saving) return;
    if (!confirm(`${email} 관리자 권한을 제거할까요?`)) return;

    setSaving(true);
    try {
      await removeAdminEmail(user.email ?? null, email);
      await loadAdmin(user.email);
    } catch (error) {
      console.error(error);
      alert(error instanceof Error ? error.message : "관리자 이메일을 삭제하지 못했습니다.");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#f7f8f4] px-4 text-[#17201b]">
        <p className="border border-[#cfd7cc] bg-white px-5 py-4 text-sm font-black">관리자 권한 확인 중...</p>
      </main>
    );
  }

  if (!isAdmin) {
    return (
      <main className="min-h-screen bg-[#f7f8f4] px-3 py-3 text-[#17201b] sm:px-5 sm:py-5">
        <section className="mx-auto max-w-3xl border border-[#cfd7cc] bg-white p-4 sm:p-6">
          <h1 className="text-lg font-black">관리자 권한 없음</h1>
          <p className="mt-3 text-sm font-semibold leading-6 text-[#566158]">
            현재 로그인 이메일이 DB의 admins 테이블에 없습니다.
          </p>
          <p className="mt-2 text-xs font-semibold leading-5 text-[#667067]">
            최초 관리자는 DB에서 admins.email에 이메일을 직접 추가하거나, 기존 ADMIN_EMAILS 환경변수에 둔 이메일을 한 번 부트스트랩하면 됩니다.
          </p>
          <button
            type="button"
            onClick={() => router.push("/")}
            className="mt-5 h-12 w-full border border-[#214832] bg-[#214832] px-4 text-sm font-black text-white sm:w-auto"
          >
            대시보드로 이동
          </button>
        </section>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[#f7f8f4] text-[#17201b]">
      <header className="border-b border-[#d9ded4] bg-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-3 py-3 sm:px-5">
          <div className="min-w-0">
            <h1 className="text-lg font-black">관리자 페이지</h1>
            <p className="mt-0.5 truncate text-xs font-semibold text-[#667067]">{user?.email}</p>
          </div>
          <button
            type="button"
            onClick={() => router.push("/")}
            className="h-11 shrink-0 border border-[#cfd7cc] bg-white px-3 text-xs font-bold text-[#566158] hover:bg-[#f1f4ef] sm:h-10"
          >
            대시보드
          </button>
        </div>
      </header>

      <section className="mx-auto grid max-w-7xl gap-3 px-3 py-3 sm:px-5 sm:py-4 lg:grid-cols-[1fr_1.2fr]">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-1">
          <button
            type="button"
            onClick={() => router.push("/admin/analytics")}
            className="border border-[#214832] bg-[#eef6e9] p-3 text-left shadow-xs hover:bg-[#dff3e2] sm:p-4"
          >
            <span className="block text-[11px] font-black text-[#214832]">학습 통계</span>
            <strong className="mt-2 block text-lg font-black text-[#101612] sm:text-2xl">열기</strong>
          </button>
          <button
            type="button"
            onClick={() => router.push("/admin/reports")}
            className="border border-[#cfd7cc] bg-white p-3 text-left shadow-xs hover:border-[#214832] sm:p-4"
          >
            <span className="block text-[11px] font-black text-[#667067]">대기 신고</span>
            <strong className="mt-2 block text-2xl font-black">{summary?.pendingReports ?? 0}</strong>
          </button>
          <div className="border border-[#cfd7cc] bg-white p-3 shadow-xs sm:p-4">
            <span className="block text-[11px] font-black text-[#667067]">공유 중</span>
            <strong className="mt-2 block text-2xl font-black">{summary?.sharedSheets ?? 0}</strong>
          </div>
          <div className="border border-[#cfd7cc] bg-white p-3 shadow-xs sm:p-4">
            <span className="block text-[11px] font-black text-[#667067]">차단됨</span>
            <strong className="mt-2 block text-2xl font-black">{summary?.blockedSheets ?? 0}</strong>
          </div>
        </div>

        <section className="border border-[#cfd7cc] bg-white p-3 shadow-xs sm:p-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-black">관리자 이메일</h2>
              <p className="mt-1 text-xs font-semibold text-[#667067]">DB admins 테이블 기준으로 권한을 확인합니다.</p>
            </div>
            <button
              type="button"
              onClick={() => void loadAdmin(user?.email)}
              className="h-10 shrink-0 border border-[#cfd7cc] bg-[#f8fafc] px-3 text-xs font-bold"
            >
              새로고침
            </button>
          </div>

          <form onSubmit={handleAddAdmin} className="mt-4 grid gap-2 sm:grid-cols-[1fr_auto]">
            <input
              type="email"
              value={newEmail}
              onChange={(event) => setNewEmail(event.target.value)}
              placeholder="admin@example.com"
              className="h-12 w-full border border-[#cfd7cc] bg-[#f8fafc] px-3 text-base font-bold outline-hidden focus:border-[#214832] sm:h-11 sm:text-sm"
            />
            <button
              type="submit"
              disabled={saving || newEmail.trim() === ""}
              className="h-12 border border-[#214832] bg-[#214832] px-5 text-sm font-black text-white disabled:opacity-45 sm:h-11"
            >
              추가
            </button>
          </form>

          <div className="mt-4 divide-y divide-[#e3e8df] border-y border-[#e3e8df]">
            {(summary?.admins ?? []).length === 0 ? (
              <p className="py-6 text-center text-xs font-bold text-[#667067]">등록된 관리자가 없습니다.</p>
            ) : (
              summary?.admins.map((admin) => {
                const isMe = admin.email.toLowerCase() === user?.email?.toLowerCase();
                return (
                  <div key={admin.id} className="flex items-center justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-black">{admin.email}</p>
                      {isMe && <p className="mt-0.5 text-[11px] font-bold text-[#214832]">현재 로그인 계정</p>}
                    </div>
                    <button
                      type="button"
                      disabled={saving || isMe}
                      onClick={() => void handleRemoveAdmin(admin.email)}
                      className="h-10 shrink-0 border border-[#a8201a] bg-white px-3 text-xs font-black text-[#a8201a] disabled:border-[#d9ded4] disabled:text-[#9aa39c]"
                    >
                      삭제
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </section>
      </section>
    </main>
  );
}
