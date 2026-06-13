"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { onAuthStateChanged, User } from "firebase/auth";
import { auth } from "@/lib/firebase";
import {
  addAdminEmail,
  deleteUserByAdmin,
  getAdminUsers,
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

type AdminUser = {
  id: string;
  email?: string | null;
  nickname?: string | null;
  createdAt?: string | null;
  isAdmin?: boolean;
  sheetCount: number;
  groupCount: number;
  progressCount: number;
  attemptCount: number;
  roomCount: number;
};

export default function AdminPage() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [summary, setSummary] = useState<AdminSummary | null>(null);
  const [managedUsers, setManagedUsers] = useState<AdminUser[]>([]);
  const [newEmail, setNewEmail] = useState("");
  const [userSearch, setUserSearch] = useState("");
  const [userActionId, setUserActionId] = useState<string | null>(null);

  const loadAdmin = useCallback(async (email: string | null | undefined) => {
    setLoading(true);
    try {
      const status = await getAdminStatus(email ?? null);
      setIsAdmin(status.isAdmin);

      if (status.isAdmin) {
        const [data, users] = await Promise.all([
          getAdminSummary(email ?? null),
          getAdminUsers(email ?? null, ""),
        ]);
        setSummary(data as AdminSummary);
        setManagedUsers(users as AdminUser[]);
      } else {
        setSummary(null);
        setManagedUsers([]);
      }
    } catch (error) {
      console.error(error);
      setIsAdmin(false);
      setSummary(null);
      setManagedUsers([]);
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

  const reloadManagedUsers = async (query = userSearch) => {
    if (!user || saving || userActionId) return;

    setSaving(true);
    try {
      const rows = await getAdminUsers(user.email ?? null, query);
      setManagedUsers(rows as AdminUser[]);
    } catch (error) {
      console.error(error);
      alert(error instanceof Error ? error.message : "유저 목록을 불러오지 못했습니다.");
    } finally {
      setSaving(false);
    }
  };

  const handleSearchUsers = async (event?: React.FormEvent<HTMLFormElement>) => {
    event?.preventDefault();
    await reloadManagedUsers(userSearch);
  };

  const handlePromoteUser = async (target: AdminUser) => {
    if (!user || saving || userActionId || !target.email) return;
    if (!confirm(`${target.email} 계정을 관리자로 등록할까요?`)) return;

    setUserActionId(target.id);
    try {
      await addAdminEmail(user.email ?? null, target.email);
      await loadAdmin(user.email);
    } catch (error) {
      console.error(error);
      alert(error instanceof Error ? error.message : "관리자 등록에 실패했습니다.");
    } finally {
      setUserActionId(null);
    }
  };

  const handleDeleteUser = async (target: AdminUser) => {
    if (!user || saving || userActionId) return;
    const label = target.email || target.nickname || target.id;
    if (!confirm(`${label} 유저의 BIDAP DB 데이터를 삭제할까요? 정답지, 진행 기록, 방 정보가 함께 삭제될 수 있습니다.`)) {
      return;
    }

    setUserActionId(target.id);
    try {
      await deleteUserByAdmin(user.email ?? null, target.id);
      await loadAdmin(user.email);
    } catch (error) {
      console.error(error);
      alert(error instanceof Error ? error.message : "유저 삭제에 실패했습니다.");
    } finally {
      setUserActionId(null);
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

        <section className="border border-[#cfd7cc] bg-white p-3 shadow-xs sm:p-4 lg:col-span-2">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <h2 className="text-base font-black">유저 관리</h2>
              <p className="mt-1 text-xs font-semibold leading-5 text-[#667067]">
                DB users 테이블 기준으로 가입 유저와 학습 데이터를 확인합니다.
              </p>
            </div>
            <span className="shrink-0 border border-[#214832] bg-[#eef6e9] px-2 py-1 text-xs font-black text-[#214832]">
              표시 {managedUsers.length}명
            </span>
          </div>

          <form onSubmit={handleSearchUsers} className="mt-4 grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
            <input
              type="search"
              value={userSearch}
              onChange={(event) => setUserSearch(event.target.value)}
              placeholder="이메일, 닉네임, UID 검색"
              className="h-12 w-full border border-[#cfd7cc] bg-[#f8fafc] px-3 text-base font-bold outline-hidden placeholder:text-sm focus:border-[#214832] sm:h-11 sm:text-sm"
            />
            <button
              type="submit"
              disabled={saving || Boolean(userActionId)}
              className="h-12 border border-[#214832] bg-[#214832] px-5 text-sm font-black text-white disabled:opacity-45 sm:h-11"
            >
              검색
            </button>
            <button
              type="button"
              onClick={() => {
                setUserSearch("");
                void reloadManagedUsers("");
              }}
              disabled={saving || Boolean(userActionId)}
              className="h-12 border border-[#cfd7cc] bg-white px-4 text-sm font-black text-[#566158] disabled:opacity-45 sm:h-11"
            >
              전체
            </button>
          </form>

          <div className="mt-4 divide-y divide-[#edf0ec] border-y border-[#edf0ec]">
            {managedUsers.length === 0 ? (
              <p className="py-8 text-center text-xs font-bold text-[#667067]">표시할 유저가 없습니다.</p>
            ) : (
              managedUsers.map((managedUser) => {
                const isMe = managedUser.email?.toLowerCase() === user?.email?.toLowerCase();
                const busy = userActionId === managedUser.id;
                return (
                  <div key={managedUser.id} className="grid gap-3 py-3 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center">
                    <div className="min-w-0">
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <p className="truncate text-sm font-black text-[#101612]">
                          {managedUser.email || "이메일 없음"}
                        </p>
                        {managedUser.nickname && (
                          <span className="border border-[#dfe4dc] bg-white px-1.5 py-0.5 text-[10px] font-black text-[#566158]">
                            {managedUser.nickname}
                          </span>
                        )}
                        {managedUser.isAdmin && (
                          <span className="border border-[#214832] bg-[#eef6e9] px-1.5 py-0.5 text-[10px] font-black text-[#214832]">
                            관리자
                          </span>
                        )}
                        {isMe && (
                          <span className="border border-[#dfe4dc] bg-[#f8fafc] px-1.5 py-0.5 text-[10px] font-black text-[#667067]">
                            나
                          </span>
                        )}
                      </div>
                      <p className="mt-1 truncate text-[11px] font-semibold text-[#8a948c]">UID {managedUser.id}</p>
                      <div className="mt-2 grid grid-cols-5 gap-1.5 text-center">
                        {[
                          ["정답지", managedUser.sheetCount],
                          ["그룹", managedUser.groupCount],
                          ["진행", managedUser.progressCount],
                          ["시도", managedUser.attemptCount],
                          ["방", managedUser.roomCount],
                        ].map(([label, count]) => (
                          <div key={label} className="border border-[#dfe4dc] bg-[#fbfcfa] px-1 py-1.5">
                            <p className="text-sm font-black">{count}</p>
                            <p className="mt-0.5 text-[10px] font-bold text-[#667067]">{label}</p>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2 lg:w-[220px]">
                      <button
                        type="button"
                        onClick={() => void handlePromoteUser(managedUser)}
                        disabled={busy || managedUser.isAdmin || !managedUser.email}
                        className="h-10 border border-[#214832] bg-white px-2 text-xs font-black text-[#214832] disabled:opacity-45"
                      >
                        관리자 등록
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteUser(managedUser)}
                        disabled={busy || isMe || managedUser.isAdmin}
                        className="h-10 border border-[#a8201a] bg-white px-2 text-xs font-black text-[#a8201a] disabled:border-[#d9ded4] disabled:text-[#9aa39c]"
                      >
                        {busy ? "처리 중" : "DB 삭제"}
                      </button>
                    </div>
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
