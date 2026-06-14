"use client";

type BidapLoadingProps = {
  message?: string;
  fullScreen?: boolean;
};

export default function BidapLoading({
  message = "비답이가 답안지를 준비하는 중...",
  fullScreen = true,
}: BidapLoadingProps) {
  return (
    <div
      className={
        fullScreen
          ? "flex min-h-screen items-center justify-center bg-[#f7f8f4] px-4 text-[#17201b]"
          : "flex min-h-[220px] items-center justify-center bg-[#f7f8f4] px-4 text-[#17201b]"
      }
    >
      <div className="bidap-loading-card flex w-full max-w-xs flex-col items-center rounded-[28px] border border-[#d9e3d6] bg-white/95 px-6 py-7 text-center shadow-sm">
        <div className="bidap-mascot-wrap relative h-28 w-28">
          <div className="absolute inset-x-4 bottom-1 h-4 rounded-full bg-[#214832]/10 blur-sm" />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/mascot/bidap-mascot.png"
            alt="비답 로딩 캐릭터"
            className="bidap-mascot-float relative z-10 h-full w-full object-contain"
          />
        </div>
        <p className="mt-4 text-sm font-black text-[#214832]">{message}</p>
        <div className="mt-4 flex items-center gap-1.5" aria-hidden="true">
          <span className="bidap-loading-dot h-2 w-2 rounded-full bg-[#214832]" />
          <span className="bidap-loading-dot h-2 w-2 rounded-full bg-[#72a06d]" />
          <span className="bidap-loading-dot h-2 w-2 rounded-full bg-[#c7d7bf]" />
        </div>
      </div>
    </div>
  );
}
