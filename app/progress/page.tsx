"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { onAuthStateChanged, User } from "firebase/auth";
import { auth } from "@/lib/firebase";
import { getUserSheets } from "@/app/actions";
import BidapSkeleton from "@/components/BidapSkeleton";

type SheetPurpose = "workbook" | "mock" | "exam";
type StatusFilter = "all" | "active" | "wrong" | "new" | "done";
type PurposeFilter = "all" | SheetPurpose;

type UserSheet = {
  id?: number;
  title: string;
  pageLabel: string;
  answers: Array<{ number: number; answer: string }>;
  userAnswers?: Record<string | number, string> | null;
  isGraded?: boolean;
  purpose?: SheetPurpose;
};

function getPurposeLabel(purpose?: SheetPurpose) {
  if (purpose === "mock") return "모의고사";
  if (purpose === "exam") return "시험지";
  return "문제집";
}

function getRouteMode(purpose?: SheetPurpose) {
  return purpose ?? "workbook";
}

function getStatus(sheet: UserSheet) {
  const total = sheet.answers.length;
  const userAnswers = sheet.userAnswers ?? {};
  const answered = Object.values(userAnswers).filter((value) => String(value ?? "").trim() !== "").length;
  const correct = sheet.answers.filter((answer) => {
    const selected = String(userAnswers[answer.number] ?? userAnswers[String(answer.number)] ?? "").trim();
    return selected !== "" && selected === answer.answer.trim();
  }).length;
  const wrong = Math.max(0, answered - correct);
  const rate = total > 0 ? Math.round((answered / total) * 100) : 0;
  const correctRate = answered > 0 ? Math.round((correct / answered) * 100) : 0;
  const wrongRate = answered > 0 ? Math.round((wrong / answered) * 100) : 0;
  const correctBarRate = total > 0 ? Math.round((correct / total) * 100) : 0;
  const wrongBarRate = total > 0 ? Math.round((wrong / total) * 100) : 0;
  const base = { answered, correct, wrong, total, rate, correctRate, wrongRate, correctBarRate, wrongBarRate };

  if (total > 0 && answered >= total) {
    return { key: "done" as const, label: "완료", ...base, rate: 100 };
  }
  if (sheet.isGraded) {
    return { key: "done" as const, label: "완료", ...base, rate: 100 };
  }
  if (wrong > 0) {
    return { key: "wrong" as const, label: "오답 남음", ...base };
  }
  if (answered > 0) {
    return { key: "active" as const, label: "진행중", ...base };
  }
  return { key: "new" as const, label: "대기", ...base, rate: 0 };
}

export default function ProgressPage() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [sheets, setSheets] = useState<UserSheet[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [purposeFilter, setPurposeFilter] = useState<PurposeFilter>("all");
  const [expandedSheetIds, setExpandedSheetIds] = useState<number[]>([]);

  const loadSheets = useCallback(async (currentUser: User, options?: { silent?: boolean }) => {
    const silent = Boolean(options?.silent);
    if (!silent) {
      setLoading(true);
    }
    try {
      const rows = await getUserSheets(currentUser.uid);
      const nextSheets = rows as UserSheet[];
      setSheets(nextSheets);
      setExpandedSheetIds((current) => {
        const ids = new Set(nextSheets.map((sheet) => sheet.id).filter((id): id is number => id !== undefined));
        return current.filter((id) => ids.has(id));
      });
    } catch (error) {
      console.error(error);
      if (!silent) {
        alert(error instanceof Error ? error.message : "현황을 불러오지 못했습니다.");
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
      void loadSheets(currentUser);
    });

    return () => unsubscribe();
  }, [loadSheets, router]);

  useEffect(() => {
    if (!user) return;
    const timer = window.setInterval(() => {
      void loadSheets(user, { silent: true });
    }, 60 * 1000);

    return () => window.clearInterval(timer);
  }, [loadSheets, user]);

  const counts = useMemo(() => {
    return sheets.reduce(
      (acc, sheet) => {
        const status = getStatus(sheet).key;
        acc.all += 1;
        acc[status] += 1;
        return acc;
      },
      { all: 0, active: 0, wrong: 0, new: 0, done: 0 },
    );
  }, [sheets]);

  const filteredSheets = useMemo(() => {
    const cleanQuery = query.trim().toLowerCase();
    return sheets.filter((sheet) => {
      const purpose = sheet.purpose ?? "workbook";
      const status = getStatus(sheet);
      const searchableText = [sheet.title, sheet.pageLabel, getPurposeLabel(purpose), status.label, `${status.total}문항`]
        .join(" ")
        .toLowerCase();

      return (
        (cleanQuery === "" || searchableText.includes(cleanQuery)) &&
        (statusFilter === "all" || status.key === statusFilter) &&
        (purposeFilter === "all" || purpose === purposeFilter)
      );
    });
  }, [purposeFilter, query, sheets, statusFilter]);

  const toggleSheetDetail = (sheetId: number | undefined) => {
    if (sheetId === undefined) return;
    setExpandedSheetIds((current) =>
      current.includes(sheetId) ? current.filter((id) => id !== sheetId) : [...current, sheetId],
    );
  };

  if (loading) {
    return <BidapSkeleton variant="stats" rows={6} fullScreen />;
  }

  return (
    <main className="min-h-screen bg-[#f7f8f4] text-[#17201b]">
      <header className="border-b border-[#d9ded4] bg-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-3 py-3 sm:px-5">
          <div className="min-w-0">
            <h1 className="text-lg font-black">문제집별 현황</h1>
            <p className="mt-0.5 truncate text-xs font-semibold text-[#667067]">
              {user?.email || (user?.isAnonymous ? "익명 사용자" : "내 계정")} · {filteredSheets.length}/{sheets.length}개
            </p>
          </div>
          <button
            type="button"
            onClick={() => router.push("/")}
            className="h-11 shrink-0 border border-[#cfd7cc] bg-white px-3 text-xs font-black text-[#566158] hover:bg-[#f1f4ef]"
          >
            대시보드
          </button>
        </div>
      </header>

      <section className="mx-auto grid max-w-7xl gap-3 px-3 py-3 sm:px-5 sm:py-4">
        <div className="grid grid-cols-5 border border-[#cfd7cc] bg-white">
          {[
            ["all", "전체", counts.all],
            ["active", "진행", counts.active],
            ["wrong", "오답", counts.wrong],
            ["new", "대기", counts.new],
            ["done", "완료", counts.done],
          ].map(([key, label, count]) => (
            <button
              key={key}
              type="button"
              onClick={() => setStatusFilter(key as StatusFilter)}
              className={`min-h-16 border-r border-[#dfe4dc] px-2 text-center last:border-r-0 ${
                statusFilter === key ? "bg-[#214832] text-white" : "bg-white text-[#17201b] hover:bg-[#fbfcfa]"
              }`}
            >
              <span className="block text-xl font-black">{count}</span>
              <span className="mt-0.5 block text-[11px] font-black">{label}</span>
            </button>
          ))}
        </div>

        <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_160px]">
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="정답지 검색: 제목, 과목, 유형"
            className="h-12 w-full border border-[#cfd7cc] bg-white px-3 text-base font-bold outline-hidden placeholder:text-sm focus:border-[#214832]"
          />
          <select
            value={purposeFilter}
            onChange={(event) => setPurposeFilter(event.target.value as PurposeFilter)}
            className="h-12 border border-[#cfd7cc] bg-white px-3 text-sm font-black outline-hidden focus:border-[#214832]"
            aria-label="유형 필터"
          >
            <option value="all">유형 전체</option>
            <option value="workbook">문제집</option>
            <option value="mock">모의고사</option>
            <option value="exam">시험지</option>
          </select>
        </div>

        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {filteredSheets.length === 0 ? (
            <p className="col-span-full border border-dashed border-[#cfd7cc] bg-white p-8 text-center text-xs font-bold text-[#667067]">
              조건에 맞는 현황이 없습니다.
            </p>
          ) : (
            filteredSheets.map((sheet) => {
              const status = getStatus(sheet);
              const isExpanded = sheet.id !== undefined && expandedSheetIds.includes(sheet.id);
              return (
                <article
                  key={sheet.id ?? sheet.title}
                  className="border border-[#cfd7cc] bg-white p-3 text-left shadow-xs sm:p-4"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <h2 className="truncate text-base font-black text-[#101612] sm:text-sm">{sheet.title}</h2>
                        <span className="border border-[#dfe4dc] bg-[#f8fafc] px-1.5 py-0.5 text-[10px] font-black text-[#566158]">
                          {getPurposeLabel(sheet.purpose)}
                        </span>
                      </div>
                      <p className="mt-1 truncate text-xs font-semibold text-[#667067]">상세 현황은 자세히에서 확인</p>
                    </div>
                    <span className="shrink-0 border border-[#214832] bg-[#eef6e9] px-2 py-1 text-[11px] font-black text-[#214832]">
                      {status.label}
                    </span>
                  </div>

                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => toggleSheetDetail(sheet.id)}
                      className="h-11 border border-[#214832] bg-white px-3 text-xs font-black text-[#214832] hover:bg-[#eef6e9]"
                    >
                      {isExpanded ? "접기" : "자세히"}
                    </button>
                    <button
                      type="button"
                      onClick={() => sheet.id && router.push(`/grading/${sheet.id}?mode=${getRouteMode(sheet.purpose)}`)}
                      className="h-11 border border-[#214832] bg-[#214832] px-3 text-xs font-black text-white"
                    >
                      열기
                    </button>
                  </div>

                  {isExpanded && (
                    <div className="mt-3 border-t border-[#edf0ec] pt-3">
                      <p className="truncate text-xs font-semibold text-[#667067]">
                        {sheet.pageLabel || "과목 미입력"} · {status.answered}/{status.total}문항 · 정답 {status.correct} · 오답 {status.wrong}
                      </p>
                      <div className="mt-3 grid grid-cols-[minmax(0,1fr)_90px] items-center gap-2">
                        <div className="flex h-2 overflow-hidden bg-[#e5e9e2]">
                          <div className="h-full bg-[#214832]" style={{ width: `${status.correctBarRate}%` }} />
                          <div className="h-full bg-[#c24132]" style={{ width: `${status.wrongBarRate}%` }} />
                        </div>
                        <div className="text-right leading-none">
                          <p className="text-[11px] font-black text-[#214832]">정답률 {status.correctRate}%</p>
                          <p className="mt-1 text-[11px] font-black text-[#c24132]">오답률 {status.wrongRate}%</p>
                        </div>
                      </div>
                    </div>
                  )}
                </article>
              );
            })
          )}
        </div>
      </section>
    </main>
  );
}
