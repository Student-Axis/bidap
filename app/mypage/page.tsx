"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { onAuthStateChanged, User } from "firebase/auth";
import { auth } from "@/lib/firebase";
import { getUserProfile, getUserSheets, updateUserNickname } from "@/app/actions";
import BidapSkeleton from "@/components/BidapSkeleton";
import { getDeveloperMode, setDeveloperMode } from "@/lib/app-settings";

type UserProfile = {
  id: string;
  email?: string | null;
  nickname?: string | null;
  createdAt?: string | null;
};

type SheetPurpose = "workbook" | "mock" | "exam";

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

function getSheetStatus(sheet: UserSheet) {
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

  if (hasResult) return { answered, correct, total, rate: 100, label: "완료", hasResult };
  if (answered > 0) return { answered, correct, total, rate: total > 0 ? Math.round((answered / total) * 100) : 0, label: "진행중", hasResult };
  return { answered, correct, total, rate: 0, label: "대기", hasResult };
}

export default function MyPage() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [sheets, setSheets] = useState<UserSheet[]>([]);
  const [nickname, setNickname] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [developerMode, setDeveloperModeState] = useState(false);

  const loadProfile = useCallback(async (currentUser: User) => {
    setLoading(true);
    try {
      const nextProfile = await getUserProfile(currentUser.uid, currentUser.email);
      const nextSheets = await getUserSheets(currentUser.uid);
      setProfile(nextProfile as UserProfile);
      setSheets(nextSheets as UserSheet[]);
      setNickname(String(nextProfile?.nickname ?? ""));
    } catch (error) {
      console.error(error);
      alert(error instanceof Error ? error.message : "내 정보를 불러오지 못했습니다.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const settingsTimer = window.setTimeout(() => {
      setDeveloperModeState(getDeveloperMode());
    }, 0);

    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      if (!currentUser) {
        router.push("/login");
        return;
      }

      void loadProfile(currentUser);
    });

    return () => {
      window.clearTimeout(settingsTimer);
      unsubscribe();
    };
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

  const handleDeveloperModeChange = (enabled: boolean) => {
    setDeveloperModeState(enabled);
    setDeveloperMode(enabled);
  };

  if (loading) {
    return <BidapSkeleton variant="profile" fullScreen />;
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
              <p className="mt-1 break-all text-sm font-black">
                {profile?.email || user?.email || (user?.isAnonymous ? "익명 사용자" : "이메일 없음")}
              </p>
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

        <section className="border border-[#cfd7cc] bg-white p-4 shadow-xs sm:p-5">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <h2 className="text-base font-black">설정</h2>
              <p className="mt-1 text-xs font-bold leading-5 text-[#667067]">
                개발자 모드를 켜면 수동 OMR 만들기에서 JSON 붙여넣기 입력창이 표시됩니다.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={developerMode}
              onClick={() => handleDeveloperModeChange(!developerMode)}
              className={`relative h-8 w-14 shrink-0 rounded-full border transition ${
                developerMode ? "border-[#214832] bg-[#214832]" : "border-[#cfd7cc] bg-[#e5e9e2]"
              }`}
            >
              <span
                className={`absolute top-1 h-6 w-6 rounded-full bg-white shadow-sm transition ${
                  developerMode ? "left-7" : "left-1"
                }`}
              />
              <span className="sr-only">개발자 모드</span>
            </button>
          </div>
          <p className="mt-3 text-xs font-black text-[#214832]">
            현재 상태: {developerMode ? "켜짐" : "꺼짐"}
          </p>
        </section>

        <section className="border border-[#cfd7cc] bg-white p-4 shadow-xs sm:p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-black">정답지별 현황</h2>
              <p className="mt-1 text-xs font-bold text-[#667067]">익명 계정도 Firebase UID 기준으로 풀이 현황이 유지됩니다.</p>
            </div>
            <button
              type="button"
              onClick={() => router.push("/progress")}
              className="h-10 shrink-0 border border-[#214832] bg-[#eef6e9] px-3 text-xs font-black text-[#214832]"
            >
              전체 보기 {sheets.length}
            </button>
          </div>

          <div className="mt-4 divide-y divide-[#edf0ec] border border-[#dfe4dc]">
            {sheets.length === 0 ? (
              <p className="p-4 text-center text-xs font-bold text-[#667067]">아직 풀이 현황이 없습니다.</p>
            ) : (
              sheets.slice(0, 20).map((sheet) => {
                const status = getSheetStatus(sheet);
                return (
                  <button
                    key={sheet.id ?? sheet.title}
                    type="button"
                    onClick={() => sheet.id && router.push(`/grading/${sheet.id}?mode=${sheet.purpose ?? "workbook"}`)}
                    className="w-full bg-white p-3 text-left hover:bg-[#fbfcfa]"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                          <p className="truncate text-sm font-black text-[#101612]">{sheet.title}</p>
                          <span className="border border-[#cfd7cc] bg-[#f8fafc] px-1.5 py-0.5 text-[10px] font-black text-[#566158]">
                            {getPurposeLabel(sheet.purpose)}
                          </span>
                        </div>
                        <p className="mt-1 truncate text-xs font-semibold text-[#667067]">
                          {sheet.pageLabel || "과목 미입력"} · {status.answered}/{status.total}문항
                          {status.hasResult ? ` · 정답 ${status.correct}` : " · 채점 전"}
                        </p>
                      </div>
                      <span className="shrink-0 border border-[#dfe4dc] bg-[#fbfcfa] px-2 py-1 text-[11px] font-black text-[#214832]">
                        {status.label}
                      </span>
                    </div>
                    <div className="mt-2 grid grid-cols-[minmax(0,1fr)_36px] items-center gap-2">
                      <div className="h-1.5 overflow-hidden bg-[#e5e9e2]">
                        <div className="h-full bg-[#214832]" style={{ width: `${status.rate}%` }} />
                      </div>
                      <p className="text-right text-[10px] font-bold text-[#667067]">{status.rate}%</p>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </section>
      </section>
    </main>
  );
}
