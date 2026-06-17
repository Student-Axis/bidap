"use client";

import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { BarChart3, Camera, Home, Menu, Pencil, Plus, Users } from "lucide-react";

type NavItem = {
  label: string;
  href: string;
  icon: typeof Home;
};

const PRIMARY_ITEMS: NavItem[] = [
  { label: "홈", href: "/", icon: Home },
  { label: "현황", href: "/progress", icon: BarChart3 },
  { label: "방", href: "/rooms", icon: Users },
];

function shouldHideNav(pathname: string) {
  return (
    pathname === "/login" ||
    pathname.startsWith("/grading/") ||
    pathname.includes("/exam/") ||
    pathname.startsWith("/shared/") ||
    pathname.startsWith("/edit/")
  );
}

function isActive(pathname: string, href: string) {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

export default function MobileAppNav() {
  const router = useRouter();
  const pathname = usePathname();
  const [scanMenuOpen, setScanMenuOpen] = useState(false);
  const hidden = shouldHideNav(pathname);

  if (hidden) {
    return null;
  }

  const move = (href: string) => {
    setScanMenuOpen(false);
    router.push(href);
  };

  const scanActive = pathname === "/create-ocr" || pathname === "/create-manual";

  return (
    <>
      <div aria-hidden="true" className="h-[calc(84px+env(safe-area-inset-bottom))] sm:hidden" />

      {scanMenuOpen && (
        <div
          className="fixed inset-0 z-[90] bg-black/25 sm:hidden"
          role="presentation"
          onClick={() => setScanMenuOpen(false)}
        >
          <div
            className="absolute inset-x-3 bottom-[calc(96px+env(safe-area-inset-bottom))] mx-auto grid max-w-md gap-2 rounded-2xl border border-[#cfd7cc] bg-white p-3 shadow-xl"
            onClick={(event) => event.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => move("/create-ocr")}
              className="flex min-h-14 items-center gap-3 rounded-xl border border-[#214832] bg-[#214832] px-4 text-left text-sm font-black text-white"
            >
              <Camera size={22} className="shrink-0" />
              <span>
                OCR 촬영 스캔
                <span className="mt-1 block text-xs font-bold text-white/80">사진에서 정답 번호를 추출합니다.</span>
              </span>
            </button>
            <button
              type="button"
              onClick={() => move("/create-manual")}
              className="flex min-h-14 items-center gap-3 rounded-xl border border-[#214832] bg-white px-4 text-left text-sm font-black text-[#214832]"
            >
              <Pencil size={22} className="shrink-0" />
              <span>
                수동 OMR 기입
                <span className="mt-1 block text-xs font-bold text-[#667067]">문제집/모의고사/시험지를 직접 만듭니다.</span>
              </span>
            </button>
          </div>
        </div>
      )}

      <nav
        className="fixed inset-x-0 bottom-0 z-50 border-t border-[#cfd7cc] bg-white/96 px-2 pb-[calc(8px+env(safe-area-inset-bottom))] pt-2 shadow-[0_-8px_24px_rgba(23,32,27,0.10)] backdrop-blur sm:hidden"
        aria-label="모바일 하단 내비게이션"
      >
        <div className="mx-auto grid max-w-md grid-cols-5 gap-1">
          {PRIMARY_ITEMS.slice(0, 2).map((item) => {
            const active = isActive(pathname, item.href);
            return (
              <button
                key={item.href}
                type="button"
                onClick={() => move(item.href)}
                className={`flex min-h-14 flex-col items-center justify-center border px-1 text-center ${
                  active
                    ? "border-[#214832] bg-[#214832] text-white"
                    : "border-transparent bg-[#fffffe] text-[#566158]"
                }`}
                aria-current={active ? "page" : undefined}
              >
                <item.icon size={21} strokeWidth={active ? 2.4 : 2} className="leading-none" />
                <span className="mt-1 text-[11px] font-black leading-none">{item.label}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setScanMenuOpen((open) => !open)}
            className="flex min-h-14 flex-col items-center justify-center border border-transparent bg-transparent px-1 text-center text-[#214832]"
            aria-label="스캔 메뉴 열기"
            aria-expanded={scanMenuOpen}
            aria-current={scanActive ? "page" : undefined}
          >
            <span
              className={`flex h-12 w-12 items-center justify-center rounded-full border-2 leading-none shadow-lg transition ${
                scanActive || scanMenuOpen
                  ? "border-[#214832] bg-[#e9f8e5] text-[#214832] rotate-45"
                  : "border-[#b8d9b2] bg-[#f3fbef] text-[#214832]"
              }`}
            >
              <Plus size={26} strokeWidth={2.6} />
            </span>
            <span className="mt-1 text-[11px] font-black leading-none">스캔</span>
          </button>
          {PRIMARY_ITEMS.slice(2).map((item) => {
            const active = isActive(pathname, item.href);
            return (
              <button
                key={item.href}
                type="button"
                onClick={() => move(item.href)}
                className={`flex min-h-14 flex-col items-center justify-center border px-1 text-center ${
                  active
                    ? "border-[#214832] bg-[#214832] text-white"
                    : "border-transparent bg-[#fffffe] text-[#566158]"
                }`}
                aria-current={active ? "page" : undefined}
              >
                <item.icon size={21} strokeWidth={active ? 2.4 : 2} className="leading-none" />
                <span className="mt-1 text-[11px] font-black leading-none">{item.label}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => move("/menu")}
            className={`flex min-h-14 flex-col items-center justify-center border px-1 text-center ${
              isActive(pathname, "/menu")
                ? "border-[#214832] bg-[#214832] text-white"
                : "border-transparent bg-[#fffffe] text-[#566158]"
            }`}
            aria-current={isActive(pathname, "/menu") ? "page" : undefined}
            aria-label="메뉴 페이지로 이동"
          >
            <Menu size={21} strokeWidth={isActive(pathname, "/menu") ? 2.4 : 2} className="leading-none" />
            <span className="mt-1 text-[11px] font-black leading-none">메뉴</span>
          </button>
        </div>
      </nav>
    </>
  );
}
