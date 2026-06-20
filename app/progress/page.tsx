"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { onAuthStateChanged, User } from "firebase/auth";
import { auth } from "@/lib/firebase";
import { getUserSheets } from "@/app/actions";
import BidapSkeleton from "@/components/BidapSkeleton";
import { getOfflineSheets, saveOfflineSheets } from "@/lib/offline-store";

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
  const hasResult = Boolean(sheet.isGraded);
  const correct = hasResult
    ? sheet.answers.filter((answer) => {
        const selected = String(userAnswers[answer.number] ?? userAnswers[String(answer.number)] ?? "").trim();
        return selected !== "" && selected === answer.answer.trim();
      }).length
    : 0;
  const wrong = Math.max(0, answered - correct);
  const rate = total > 0 ? Math.round((answered / total) * 100) : 0;
  const correctRate = hasResult && answered > 0 ? Math.round((correct / answered) * 100) : 0;
  const wrongRate = hasResult && answered > 0 ? Math.round((wrong / answered) * 100) : 0;
  const correctBarRate = hasResult && total > 0 ? Math.round((correct / total) * 100) : 0;
  const wrongBarRate = hasResult && total > 0 ? Math.round((wrong / total) * 100) : 0;
  const base = { answered, correct, wrong, total, rate, correctRate, wrongRate, correctBarRate, wrongBarRate, hasResult };

  if (hasResult && wrong > 0) {
    return { key: "wrong" as const, label: "오답 남음", ...base };
  }
  if (hasResult) {
    return { key: "done" as const, label: "완료", ...base, rate: 100 };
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
  const [offlineMode, setOfflineMode] = useState(false);

  const loadSheets = useCallback(async (currentUser: User, options?: { silent?: boolean }) => {
    const silent = Boolean(options?.silent);
    if (!silent) {
      setLoading(true);
    }
    try {
      const rows = await getUserSheets(currentUser.uid);
      const nextSheets = rows as UserSheet[];
      setSheets(nextSheets);
      saveOfflineSheets(currentUser.uid, nextSheets);
      setOfflineMode(false);
      setExpandedSheetIds((current) => {
        const ids = new Set(nextSheets.map((sheet) => sheet.id).filter((id): id is number => id !== undefined));
        return current.filter((id) => ids.has(id));
      });
    } catch (error) {
      console.error(error);
      const cachedSheets = getOfflineSheets<UserSheet>(currentUser.uid);
      if (cachedSheets.length > 0) {
        setSheets(cachedSheets);
        setOfflineMode(true);
      }
      if (!silent) {
        if (cachedSheets.length === 0) {
          alert(error instanceof Error ? error.message : "현황을 불러오지 못했습니다.");
        }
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
      const cachedSheets = getOfflineSheets<UserSheet>(currentUser.uid);
      if (cachedSheets.length > 0) {
        setSheets(cachedSheets);
        setOfflineMode(!navigator.onLine);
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
    <main className="min-h-screen bg-[#f6f7f6] text-[#1f2a23]">
      <header className="sticky top-0 z-20 border-b border-[#e9ece9] bg-white">
        <div className="mx-auto flex h-[64px] max-w-[1400px] items-center justify-between gap-3 px-4 sm:h-[70px] sm:px-8">
          <div className="flex min-w-0 flex-col gap-0.5">
            <h1 className="text-lg font-extrabold tracking-[-0.5px] text-[#1f2a23] sm:text-[23px]">문제집별 현황</h1>
            <span className="truncate text-xs font-medium text-[#8a948b] sm:text-[13.5px]">
              {user?.email || (user?.isAnonymous ? "익명 사용자" : "내 계정")} · {filteredSheets.length}/{sheets.length}개
            </span>
          </div>
          <button
            type="button"
            onClick={() => router.push("/")}
            className="inline-flex shrink-0 items-center gap-2 rounded-full border-[1.5px] border-[#cfd8d0] bg-transparent px-3 py-2.5 text-xs font-semibold text-[#36443b] transition-colors hover:border-[#2d6a46] hover:bg-[#eef3ef] sm:px-5 sm:text-sm"
          >
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 9.5 12 3l9 6.5V20a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z" /></svg>
            대시보드
          </button>
        </div>
      </header>

      <section className="mx-auto max-w-[1400px] px-4 pb-10 pt-5 sm:px-8 sm:pt-7">
        {offlineMode && (
          <div className="mb-4 rounded-2xl border border-[#bdd8c2] bg-[#eef6e9] px-4 py-3 text-sm font-bold leading-6 text-[#214832]">
            오프라인 저장본으로 현황을 표시하고 있습니다.
          </div>
        )}
        {/* Stat tabs */}
        <div className="mb-5 grid grid-cols-5 gap-2 sm:mb-[26px] sm:gap-3.5">
          {[
            ["all", "전체", counts.all],
            ["active", "진행", counts.active],
            ["wrong", "오답", counts.wrong],
            ["new", "대기", counts.new],
            ["done", "완료", counts.done],
          ].map(([key, label, count]) => {
            const active = statusFilter === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setStatusFilter(key as StatusFilter)}
                className={`flex flex-col items-center gap-1.5 rounded-2xl border-[1.5px] px-2 py-4 text-center transition-all sm:gap-2 sm:px-4 sm:py-[22px] ${
                  active
                    ? "border-[#214832] bg-[#214832]"
                    : "border-[#e6ebe6] bg-white hover:-translate-y-0.5 hover:shadow-[0_6px_18px_rgba(45,106,70,0.10)]"
                }`}
              >
                <span
                  className={`text-2xl font-extrabold leading-none tracking-[-1px] sm:text-[32px] ${
                    active ? "text-white" : "text-[#1f2a23]"
                  }`}
                >
                  {count}
                </span>
                <span className={`text-xs font-bold sm:text-sm ${active ? "text-[#cfe0d3]" : "text-[#5a675d]"}`}>
                  {label}
                </span>
              </button>
            );
          })}
        </div>

        {/* Search + filter */}
        <div className="mb-5 flex flex-col gap-3 sm:mb-[22px] sm:flex-row sm:flex-wrap sm:items-center sm:gap-3.5">
          <div className="relative min-w-0 flex-1 sm:min-w-[280px]">
            <svg
              width="17"
              height="17"
              viewBox="0 0 24 24"
              fill="none"
              stroke="#a7afa8"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="pointer-events-none absolute left-[18px] top-1/2 -translate-y-1/2"
            >
              <circle cx="11" cy="11" r="7" />
              <path d="m21 21-4.3-4.3" />
            </svg>
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="정답지 검색: 제목, 과목, 유형"
              className="w-full rounded-[14px] border-[1.5px] border-[#dde2dd] bg-white py-3.5 pl-[46px] pr-5 text-base font-medium text-[#1f2a23] outline-hidden placeholder:text-[#aab2ab] focus:border-[#2d6a46] sm:py-4 sm:text-[15.5px]"
            />
          </div>
          <div className="relative">
            <select
              value={purposeFilter}
              onChange={(event) => setPurposeFilter(event.target.value as PurposeFilter)}
              className="w-full cursor-pointer appearance-none rounded-[14px] border-[1.5px] border-[#dde2dd] bg-white py-3.5 pl-5 pr-[46px] text-base font-semibold text-[#36443b] outline-hidden focus:border-[#2d6a46] sm:min-w-[200px] sm:py-4 sm:text-[15.5px]"
              aria-label="유형 필터"
            >
              <option value="all">유형 전체</option>
              <option value="workbook">문제집</option>
              <option value="mock">모의고사</option>
              <option value="exam">시험지</option>
            </select>
            <span className="pointer-events-none absolute right-[18px] top-1/2 -translate-y-1/2 text-[11px] text-[#6b776e]">
              ▾
            </span>
          </div>
        </div>

        {/* List / empty state */}
        {filteredSheets.length === 0 ? (
          <div className="flex min-h-[320px] flex-col items-center justify-center gap-[18px] rounded-[18px] border-[1.5px] border-dashed border-[#d3dad3] bg-white p-10">
            <div className="flex h-[76px] w-[76px] items-center justify-center rounded-full bg-[#f0f4f0]">
              <svg width="38" height="38" viewBox="0 0 24 24" fill="none" stroke="#b3bdb4" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 3v18h18" />
                <rect x="7" y="11" width="3" height="6" />
                <rect x="13" y="7" width="3" height="10" />
              </svg>
            </div>
            <div className="text-center">
              <p className="mb-1.5 text-[17px] font-bold text-[#4f5b53]">조건에 맞는 현황이 없습니다.</p>
              <p className="text-sm font-medium text-[#9aa39c]">정답지를 만들거나 OCR 스캔으로 추가하면 여기에 표시됩니다.</p>
            </div>
          </div>
        ) : (
          <div className="grid gap-3.5 md:grid-cols-2 xl:grid-cols-3">
            {filteredSheets.map((sheet) => {
              const status = getStatus(sheet);
              const isExpanded = sheet.id !== undefined && expandedSheetIds.includes(sheet.id);
              return (
                <article
                  key={sheet.id ?? sheet.title}
                  className="rounded-2xl border-[1.5px] border-[#e6ebe6] bg-white p-4 text-left transition-shadow hover:shadow-[0_6px_18px_rgba(45,106,70,0.08)]"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <h2 className="truncate text-base font-extrabold text-[#1f2a23]">{sheet.title}</h2>
                        <span className="rounded-full border border-[#e6ebe6] bg-[#f6f7f6] px-2 py-0.5 text-[10px] font-bold text-[#5a675d]">
                          {getPurposeLabel(sheet.purpose)}
                        </span>
                      </div>
                      <p className="mt-1 truncate text-xs font-medium text-[#8a948b]">상세 현황은 자세히에서 확인</p>
                    </div>
                    <span className="shrink-0 rounded-full border-[1.5px] border-[#214832] bg-[#eef6e9] px-2.5 py-1 text-[11px] font-bold text-[#214832]">
                      {status.label}
                    </span>
                  </div>

                  <div className="mt-3.5 grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => toggleSheetDetail(sheet.id)}
                      className="h-11 rounded-xl border-[1.5px] border-[#cfd8d0] bg-white px-3 text-xs font-bold text-[#36443b] transition-colors hover:border-[#2d6a46] hover:bg-[#eef3ef]"
                    >
                      {isExpanded ? "접기" : "자세히"}
                    </button>
                    <button
                      type="button"
                      onClick={() => sheet.id && router.push(`/grading/${sheet.id}?mode=${getRouteMode(sheet.purpose)}`)}
                      className="h-11 rounded-xl border-[1.5px] border-[#214832] bg-[#214832] px-3 text-xs font-bold text-white transition-colors hover:bg-[#1a3a28]"
                    >
                      열기
                    </button>
                  </div>

                  {isExpanded && (
                    <div className="mt-3.5 border-t border-[#eef1ee] pt-3.5">
                      <p className="truncate text-xs font-medium text-[#8a948b]">
                        {sheet.pageLabel || "과목 미입력"} · {status.answered}/{status.total}문항
                        {status.hasResult ? ` · 정답 ${status.correct} · 오답 ${status.wrong}` : " · 채점 전"}
                      </p>
                      <div className="mt-3 grid grid-cols-[minmax(0,1fr)_90px] items-center gap-2">
                        <div className="flex h-2 overflow-hidden rounded-full bg-[#e5e9e2]">
                          {status.hasResult ? (
                            <>
                              <div className="h-full bg-[#214832]" style={{ width: `${status.correctBarRate}%` }} />
                              <div className="h-full bg-[#c24132]" style={{ width: `${status.wrongBarRate}%` }} />
                            </>
                          ) : (
                            <div className="h-full bg-[#214832]" style={{ width: `${status.rate}%` }} />
                          )}
                        </div>
                        <div className="text-right leading-none">
                          {status.hasResult ? (
                            <>
                              <p className="text-[11px] font-bold text-[#214832]">정답률 {status.correctRate}%</p>
                              <p className="mt-1 text-[11px] font-bold text-[#c24132]">오답률 {status.wrongRate}%</p>
                            </>
                          ) : (
                            <p className="text-[11px] font-bold text-[#214832]">진행률 {status.rate}%</p>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </main>
  );
}
