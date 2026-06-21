"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { onAuthStateChanged, User } from "firebase/auth";
import { auth } from "@/lib/firebase";
import { getSharedSheets, getSharedSheetGroups } from "@/app/actions";

type SharedSheet = {
  id: number;
  title: string;
  pageLabel: string;
  answers: Array<{ number: number }>;
  purpose?: "workbook" | "mock" | "exam";
  shareToken: string;
  ownerEmail?: string | null;
  reportCount?: number;
  sharedViewCount?: number;
  sharedSolveCount?: number;
};

type SharedGroup = {
  id: number;
  name: string;
  shareToken: string;
  ownerEmail?: string | null;
  sheetCount: number;
  answerCount: number;
  sharedViewCount?: number;
  sharedSolveCount?: number;
};

type SharedListItem =
  | { kind: "group"; group: SharedGroup }
  | { kind: "sheet"; sheet: SharedSheet };

function getPurposeLabel(purpose?: string) {
  if (purpose === "mock") return "모의고사";
  if (purpose === "exam") return "시험지";
  return "문제집";
}

function getSolveCountLabel(count?: number) {
  return `${count ?? 0}명이 풀었어요`;
}

export default function SharedSheetsPage() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [query, setQuery] = useState("");
  const [myOnly, setMyOnly] = useState(false);
  const [sheets, setSheets] = useState<SharedSheet[]>([]);
  const [groups, setGroups] = useState<SharedGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const sharedItems: SharedListItem[] = [
    ...groups.map((group) => ({ kind: "group" as const, group })),
    ...sheets.map((sheet) => ({ kind: "sheet" as const, sheet })),
  ].sort((left, right) => {
    const leftSolveCount = left.kind === "group" ? left.group.sharedSolveCount ?? 0 : left.sheet.sharedSolveCount ?? 0;
    const rightSolveCount = right.kind === "group" ? right.group.sharedSolveCount ?? 0 : right.sheet.sharedSolveCount ?? 0;
    if (leftSolveCount !== rightSolveCount) return rightSolveCount - leftSolveCount;

    const leftViewCount = left.kind === "group" ? left.group.sharedViewCount ?? 0 : left.sheet.sharedViewCount ?? 0;
    const rightViewCount = right.kind === "group" ? right.group.sharedViewCount ?? 0 : right.sheet.sharedViewCount ?? 0;
    return rightViewCount - leftViewCount;
  });

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      if (!currentUser) {
        setMyOnly(false);
      }
    });
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    const timeout = window.setTimeout(async () => {
      setLoading(true);
      try {
        const [rows, groupRows] = await Promise.all([
          getSharedSheets(query, myOnly ? user?.uid ?? null : null),
          getSharedSheetGroups(query, myOnly ? user?.uid ?? null : null),
        ]);
        setSheets(rows as SharedSheet[]);
        setGroups(groupRows as SharedGroup[]);
      } catch (error) {
        console.error(error);
        alert(error instanceof Error ? error.message : "공유 답지를 불러오지 못했습니다.");
      } finally {
        setLoading(false);
      }
    }, 180);

    return () => window.clearTimeout(timeout);
  }, [myOnly, query, user?.uid]);

  return (
    <main className="min-h-screen bg-[#f7f8f4] text-[#17201b]">
      <header className="border-b border-[#d9ded4] bg-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-3 py-3 sm:px-5">
          <div className="min-w-0">
            <h1 className="text-base font-black sm:text-lg">공유 답지 찾기</h1>
            <p className="mt-0.5 hidden text-xs font-semibold text-[#667067] sm:block">
              사람들이 많이 푼 답지부터 인기순으로 보여줍니다.
            </p>
          </div>
          <div className="flex shrink-0 gap-2">
            <button
              type="button"
              onClick={() => router.push("/")}
              className="h-11 border border-[#cfd7cc] bg-white px-3 text-xs font-bold text-[#566158] hover:bg-[#f1f4ef] sm:h-10"
            >
              대시보드
            </button>
          </div>
        </div>
      </header>

      <section className="mx-auto max-w-7xl px-3 py-3 sm:px-5 sm:py-4">
        <div className="sticky top-0 z-10 border border-[#cfd7cc] bg-white p-3 shadow-xs sm:static sm:p-4">
          <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
            <label className="block">
              <span className="text-xs font-black text-[#566158]">{myOnly ? "내가 올린 답지 검색" : "답지 이름 검색"}</span>
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="예: 수학 모고, 영어, 기말"
                className="mt-2 h-12 w-full border border-[#cfd7cc] bg-[#f8fafc] px-3 text-base font-bold outline-hidden placeholder:text-sm focus:border-[#214832] sm:h-10 sm:text-sm"
              />
            </label>
            <label className="flex h-12 cursor-pointer items-center gap-3 border border-[#214832] bg-white px-3 text-sm font-black text-[#214832] md:h-10 md:whitespace-nowrap md:text-xs">
              <input
                type="checkbox"
                checked={myOnly}
                onChange={(event) => {
                  if (event.target.checked && !user) {
                    event.preventDefault();
                    alert("내가 올린 정답지만 보려면 로그인이 필요합니다.");
                    router.push("/login");
                    return;
                  }
                  setMyOnly(event.target.checked);
                }}
                className="h-5 w-5 accent-[#214832] md:h-4 md:w-4"
              />
              <span>내 정답 보기</span>
            </label>
          </div>
        </div>

        <div className="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {loading ? (
            <p className="col-span-full border border-[#cfd7cc] bg-white py-10 text-center text-xs font-bold text-[#667067]">
              공유 답지를 검색 중...
            </p>
          ) : sharedItems.length === 0 ? (
            <p className="col-span-full border border-dashed border-[#cfd7cc] bg-white py-10 text-center text-xs font-bold text-[#667067]">
              {myOnly ? "내가 공유한 정답지가 없습니다." : "검색 결과가 없습니다."}
            </p>
          ) : (
            <>
              {sharedItems.map((item) => {
                if (item.kind === "group") {
                  const { group } = item;
                  return (
                    <button
                      key={`group-${group.id}`}
                      type="button"
                      onClick={() => router.push(`/shared/group/${group.shareToken}`)}
                      className="min-h-28 border border-[#214832] bg-[#eef6e9] p-4 text-left shadow-xs hover:bg-[#dff3e2]"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h2 className="line-clamp-2 text-base font-black text-[#101612] sm:text-sm">{group.name}</h2>
                          <p className="mt-1 text-xs font-semibold leading-5 text-[#526058]">
                            그룹 · {group.sheetCount}개 정답지 · {group.answerCount}문항
                          </p>
                          <p className="mt-2 text-xs font-black text-[#214832]">
                            {getSolveCountLabel(group.sharedSolveCount)} · 조회 {group.sharedViewCount ?? 0}
                          </p>
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-1">
                          {(group.sharedSolveCount ?? 0) > 0 && (
                            <span className="border border-[#214832] bg-[#214832] px-2 py-1 text-[10px] font-black text-white">
                              인기
                            </span>
                          )}
                          <span className="border border-[#214832] bg-white px-2 py-1 text-[10px] font-black text-[#214832]">
                            그룹
                          </span>
                        </div>
                      </div>
                      <p className="mt-3 truncate text-xs font-semibold text-[#667067] sm:text-[11px]">
                        등록자 {group.ownerEmail || "익명"}
                      </p>
                    </button>
                  );
                }

                const { sheet } = item;
                return (
                  <button
                    key={sheet.id}
                    type="button"
                    onClick={() => router.push(`/shared/${sheet.shareToken}`)}
                    className="min-h-28 border border-[#cfd7cc] bg-white p-4 text-left shadow-xs hover:bg-[#fbfcfa]"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h2 className="line-clamp-2 text-base font-black text-[#101612] sm:text-sm">{sheet.title}</h2>
                        <p className="mt-1 text-xs font-semibold leading-5 text-[#667067]">
                          {getPurposeLabel(sheet.purpose)} · {sheet.pageLabel || "과목 미입력"} · {sheet.answers.length}문항
                        </p>
                        <p className="mt-2 text-xs font-black text-[#214832]">
                          {getSolveCountLabel(sheet.sharedSolveCount)} · 조회 {sheet.sharedViewCount ?? 0}
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        {(sheet.sharedSolveCount ?? 0) > 0 && (
                          <span className="border border-[#214832] bg-[#214832] px-2 py-1 text-[10px] font-black text-white">
                            인기
                          </span>
                        )}
                        <span className="border border-[#dfe4dc] bg-[#f8fafc] px-2 py-1 text-[10px] font-black text-[#566158]">
                          공유
                        </span>
                      </div>
                    </div>
                    <p className="mt-3 truncate text-xs font-semibold text-[#8a948c] sm:text-[11px]">
                      등록자 {sheet.ownerEmail || "익명"}
                    </p>
                  </button>
                );
              })}
            </>
          )}
        </div>
      </section>
    </main>
  );
}
