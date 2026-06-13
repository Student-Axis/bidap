"use client";

import { useRouter } from "next/navigation";
import { APP_VERSION_LABEL } from "@/lib/version";

type Shortcut = {
  title: string;
  description: string;
  href: string;
  mark: string;
  tone?: "primary" | "danger";
};

const MAIN_SHORTCUTS: Shortcut[] = [
  {
    title: "OCR 촬영 스캔",
    description: "사진에서 빠른정답을 추출",
    href: "/create-ocr",
    mark: "+",
    tone: "primary",
  },
  {
    title: "수동 OMR 기입",
    description: "문제집/모의고사/시험지 생성",
    href: "/create-manual",
    mark: "1",
  },
  {
    title: "문제집별 현황",
    description: "진행, 오답, 완료 상태 확인",
    href: "/progress",
    mark: "2",
  },
  {
    title: "스터디 방",
    description: "친구 진행률과 같이 시험보기",
    href: "/rooms",
    mark: "3",
    tone: "primary",
  },
];

const EXTRA_SHORTCUTS: Shortcut[] = [
  {
    title: "공유 답지 찾기",
    description: "링크, QR, 이름 검색",
    href: "/shared",
    mark: "4",
  },
  {
    title: "내 정보",
    description: "닉네임과 계정 현황",
    href: "/mypage",
    mark: "5",
  },
  {
    title: "관리자",
    description: "신고 검토와 학습 통계",
    href: "/admin",
    mark: "6",
  },
  {
    title: "버전",
    description: `${APP_VERSION_LABEL} 변경 기록`,
    href: "/version",
    mark: "v",
  },
];

function ShortcutButton({ item }: { item: Shortcut }) {
  const router = useRouter();
  const primary = item.tone === "primary";

  return (
    <button
      type="button"
      onClick={() => router.push(item.href)}
      className={`grid min-h-20 grid-cols-[44px_minmax(0,1fr)] items-center gap-3 border p-3 text-left shadow-xs transition hover:bg-[#fbfcfa] ${
        primary
          ? "border-[#214832] bg-[#eef6e9]"
          : "border-[#cfd7cc] bg-white"
      }`}
    >
      <span
        className={`flex h-11 w-11 items-center justify-center border text-lg font-black ${
          primary
            ? "border-[#214832] bg-white text-[#214832]"
            : "border-[#dfe4dc] bg-[#f8fafc] text-[#566158]"
        }`}
      >
        {item.mark}
      </span>
      <span className="min-w-0">
        <span className="block truncate text-base font-black text-[#101612] sm:text-sm">{item.title}</span>
        <span className="mt-1 block truncate text-xs font-bold text-[#667067]">{item.description}</span>
      </span>
    </button>
  );
}

export default function MenuPage() {
  const router = useRouter();

  return (
    <main className="min-h-screen bg-[#f7f8f4] px-3 py-3 text-[#17201b] sm:px-5 sm:py-5">
      <section className="mx-auto grid max-w-4xl gap-3 pb-4">
        <header className="border border-[#cfd7cc] bg-white p-4 shadow-xs sm:p-5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[11px] font-black text-[#214832]">BIDAP MENU</p>
              <h1 className="mt-1 text-xl font-black text-[#101612]">바로가기</h1>
              <p className="mt-1 text-xs font-bold text-[#667067]">
                자주 쓰는 기능을 한 화면에 모았습니다.
              </p>
            </div>
            <button
              type="button"
              onClick={() => router.push("/")}
              className="h-11 shrink-0 border border-[#cfd7cc] bg-white px-3 text-xs font-black text-[#566158] hover:bg-[#f1f4ef]"
            >
              홈
            </button>
          </div>
        </header>

        <section className="grid gap-2 sm:grid-cols-2">
          {MAIN_SHORTCUTS.map((item) => (
            <ShortcutButton key={item.href} item={item} />
          ))}
        </section>

        <section className="border border-[#cfd7cc] bg-white p-3 shadow-xs sm:p-4">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="text-sm font-black text-[#101612]">기타</h2>
            <span className="text-xs font-black text-[#214832]">{APP_VERSION_LABEL}</span>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {EXTRA_SHORTCUTS.map((item) => (
              <ShortcutButton key={item.href} item={item} />
            ))}
          </div>
        </section>
      </section>
    </main>
  );
}
