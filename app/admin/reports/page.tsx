"use client";

export const dynamic = "force-dynamic";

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
    <main className="min-h-screen bg-[#f7f8f4] p-3 text-[#101612] sm:p-4">
      <section className="mx-auto max-w-5xl">
        <div className="flex items-center justify-between gap-3 border border-[#b8c3b5] bg-white p-3 shadow-xs sm:p-4">
          <div className="min-w-0">
            <h1 className="text-lg font-black text-[#101612] sm:text-xl">공유 답지 신고 검토</h1>
            <p className="mt-1 hidden text-sm font-bold text-[#4b5a50] sm:block">
              DB admins 테이블에 등록된 계정만 접근할 수 있습니다.
            </p>
          </div>
          <div className="flex shrink-0 gap-2">
            <button
              type="button"
              onClick={() => router.push("/admin")}
              className="h-11 border border-[#214832] bg-[#eef6e9] px-4 text-sm font-black text-[#214832] sm:h-10"
            >
              관리자
            </button>
            <button
              type="button"
              onClick={() => router.push("/")}
              className="h-11 border border-[#b8c3b5] bg-white px-4 text-sm font-black text-[#36443b] sm:h-10"
            >
              대시보드
            </button>
          </div>
        </div>

        <div className="mt-3 grid gap-3">
          {loading ? (
            <p className="border border-[#b8c3b5] bg-white p-6 text-center text-sm font-black text-[#36443b]">불러오는 중...</p>
          ) : reports.length === 0 ? (
            <p className="border border-[#b8c3b5] bg-white p-6 text-center text-sm font-black text-[#36443b]">대기 중인 신고가 없습니다.</p>
          ) : (
            reports.map((report) => (
              <article key={report.id} className="border border-[#b8c3b5] bg-white p-3 shadow-xs sm:p-4">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <h2 className="text-lg font-black text-[#101612] sm:text-base">{report.title}</h2>
                    <p className="mt-1 text-sm font-bold text-[#4b5a50]">
                      {report.pageLabel} · 소유자 {report.ownerEmail || "익명"}
                    </p>
                    <p className="mt-3 whitespace-pre-wrap border border-[#cfd7cc] bg-[#fbfcfa] p-3 text-base font-bold leading-7 text-[#202b24] sm:text-sm sm:leading-6">
                      {report.reason}
                    </p>
                  </div>
                  <div className="grid grid-cols-3 gap-2 sm:w-44 sm:grid-cols-1">
                    <button
                      type="button"
                      onClick={() => router.push(`/shared/${report.shareToken}`)}
                      className="h-12 border border-[#214832] bg-white text-sm font-black text-[#214832] sm:h-11"
                    >
                      열람
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleBlock(report)}
                      className="h-12 border border-[#a8201a] bg-[#fff7f5] text-sm font-black text-[#a8201a] sm:h-11"
                    >
                      공유 차단
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDismiss(report.id)}
                      className="h-12 border border-[#8a948c] bg-[#f8fafc] text-sm font-black text-[#36443b] sm:h-11"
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
