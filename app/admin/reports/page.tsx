"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { onAuthStateChanged, User } from "firebase/auth";
import { auth } from "@/lib/firebase";
import { blockSharedSheet, dismissSharedReport, getPendingSharedReports } from "@/app/actions";

type Report = {
  id: number;
  reason: string;
  reporterUserId?: string | null;
  createdAt: string;
  sheetId: number;
  title: string;
  pageLabel: string;
  shareToken: string;
  ownerEmail?: string | null;
};

export default function AdminReportsPage() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [reports, setReports] = useState<Report[]>([]);
  const [loading, setLoading] = useState(true);

  const loadReports = async (email: string | null | undefined) => {
    setLoading(true);
    try {
      const rows = await getPendingSharedReports(email ?? null);
      setReports(rows as Report[]);
    } catch (error) {
      console.error(error);
      alert(error instanceof Error ? error.message : "신고 목록을 불러오지 못했습니다.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      if (!currentUser) {
        router.push("/login");
        return;
      }
      void loadReports(currentUser.email);
    });
    return () => unsubscribe();
  }, [router]);

  const handleBlock = async (report: Report) => {
    if (!confirm("이 공유 답지를 차단하시겠습니까?")) return;
    await blockSharedSheet(user?.email ?? null, report.sheetId, report.id);
    await loadReports(user?.email);
  };

  const handleDismiss = async (reportId: number) => {
    await dismissSharedReport(user?.email ?? null, reportId);
    await loadReports(user?.email);
  };

  return (
    <main className="min-h-screen bg-[#f7f8f4] p-3 sm:p-4">
      <section className="mx-auto max-w-5xl">
        <div className="flex items-center justify-between gap-3 border border-[#cfd7cc] bg-white p-3 sm:p-4">
          <div className="min-w-0">
            <h1 className="text-base font-black sm:text-lg">공유 답지 신고 검토</h1>
            <p className="mt-1 hidden text-xs font-semibold text-[#667067] sm:block">
              ADMIN_EMAILS에 등록된 계정만 접근할 수 있습니다.
            </p>
          </div>
          <button
            type="button"
            onClick={() => router.push("/")}
            className="h-11 shrink-0 border border-[#cfd7cc] bg-white px-3 text-xs font-bold sm:h-10"
          >
            대시보드
          </button>
        </div>

        <div className="mt-3 grid gap-3">
          {loading ? (
            <p className="border border-[#cfd7cc] bg-white p-6 text-center text-xs font-bold">불러오는 중...</p>
          ) : reports.length === 0 ? (
            <p className="border border-[#cfd7cc] bg-white p-6 text-center text-xs font-bold">대기 중인 신고가 없습니다.</p>
          ) : (
            reports.map((report) => (
              <article key={report.id} className="border border-[#cfd7cc] bg-white p-3 sm:p-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <h2 className="text-base font-black sm:text-sm">{report.title}</h2>
                    <p className="mt-1 text-xs font-semibold text-[#667067]">
                      {report.pageLabel} · 소유자 {report.ownerEmail || "익명"}
                    </p>
                    <p className="mt-3 whitespace-pre-wrap border border-[#dfe4dc] bg-[#fbfcfa] p-3 text-sm font-semibold">
                      {report.reason}
                    </p>
                  </div>
                  <div className="grid grid-cols-3 gap-2 sm:w-40 sm:grid-cols-1">
                    <button
                      type="button"
                      onClick={() => router.push(`/shared/${report.shareToken}`)}
                      className="h-11 border border-[#cfd7cc] bg-white text-xs font-bold sm:h-10"
                    >
                      열람
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleBlock(report)}
                      className="h-11 border border-[#a8201a] bg-white text-xs font-black text-[#a8201a] sm:h-10"
                    >
                      공유 차단
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDismiss(report.id)}
                      className="h-11 border border-[#cfd7cc] bg-[#f8fafc] text-xs font-bold sm:h-10"
                    >
                      신고 기각
                    </button>
                  </div>
                </div>
              </article>
            ))
          )}
        </div>
      </section>
    </main>
  );
}
