"use client";

import { useRouter } from "next/navigation";
import { APP_VERSION } from "@/lib/version";

type Shortcut = {
  title: string;
  description: string;
  href: string;
  mark: string;
};

const MAIN_SHORTCUTS: Shortcut[] = [
  {
    title: "OCR 촬영 스캔",
    description: "사진에서 빠른정답을 추출",
    href: "/create-ocr",
    mark: "+",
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
  },
];

const EXTRA_SHORTCUTS: Shortcut[] = [
  {
    title: "개인정보처리방침",
    description: "개인정보 수집·이용 및 삭제 안내",
    href: "/privacy",
    mark: "P",
  },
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
];

function ShortcutButton({ item }: { item: Shortcut }) {
  const router = useRouter();

  return (
    <button
      type="button"
      onClick={() => router.push(item.href)}
      className="grid min-h-12 grid-cols-[30px_minmax(0,1fr)] items-center gap-2 border border-[#dfe4dc] bg-white px-2.5 py-2 text-left transition hover:border-[#214832]"
    >
      <span className="flex h-7 w-7 items-center justify-center border border-[#dfe4dc] bg-white text-xs font-black text-[#214832]">
        {item.mark}
      </span>
      <span className="min-w-0">
        <span className="block truncate text-sm font-black text-[#101612]">{item.title}</span>
        <span className="mt-0.5 block truncate text-[11px] font-bold text-[#667067]">{item.description}</span>
      </span>
    </button>
  );
}

export default function MenuPage() {
  const router = useRouter();

  return (
    <main className="min-h-screen bg-[#f7f8f4] px-3 py-3 text-[#17201b] sm:px-5 sm:py-5">
      <section className="mx-auto grid max-w-3xl gap-3 pb-4">
        <header className="border border-[#cfd7cc] bg-white p-3 shadow-xs sm:p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[11px] font-black text-[#214832]">BIDAP MENU</p>
              <h1 className="mt-0.5 text-lg font-black text-[#101612]">바로가기</h1>
              <p className="mt-1 text-[11px] font-bold text-[#667067]">v{APP_VERSION}</p>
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

        <section className="grid gap-1.5 sm:grid-cols-2">
          {MAIN_SHORTCUTS.map((item) => (
            <ShortcutButton key={item.href} item={item} />
          ))}
        </section>

        <section className="border border-[#cfd7cc] bg-white p-2.5 shadow-xs sm:p-3">
          <div className="mb-2 flex items-center justify-between gap-3">
            <h2 className="text-sm font-black text-[#101612]">기타</h2>
          </div>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {EXTRA_SHORTCUTS.map((item) => (
              <ShortcutButton key={item.href} item={item} />
            ))}
          </div>
        </section>
      </section>
    </main>
  );
}
