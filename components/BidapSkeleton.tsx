"use client";

type BidapSkeletonProps = {
  variant?: "dashboard" | "list" | "stats" | "profile";
  rows?: number;
  fullScreen?: boolean;
};

function SkeletonBlock({ className = "" }: { className?: string }) {
  return <div className={`bidap-skeleton rounded-2xl ${className}`} />;
}

function SkeletonRow() {
  return (
    <div className="rounded-3xl border border-[#dfe7dc] bg-white p-4">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0 flex-1">
          <SkeletonBlock className="h-5 w-2/5" />
          <SkeletonBlock className="mt-3 h-3 w-3/5" />
        </div>
        <div className="flex shrink-0 gap-2">
          <SkeletonBlock className="h-11 w-11 rounded-2xl" />
          <SkeletonBlock className="h-11 w-11 rounded-2xl" />
        </div>
      </div>
      <div className="mt-4 grid grid-cols-[minmax(0,1fr)_48px] items-center gap-3">
        <SkeletonBlock className="h-3 w-full" />
        <SkeletonBlock className="h-4 w-10" />
      </div>
    </div>
  );
}

export default function BidapSkeleton({
  variant = "list",
  rows = 4,
  fullScreen = false,
}: BidapSkeletonProps) {
  const content = (
    <div className="mx-auto grid w-full max-w-7xl gap-3">
      {variant === "dashboard" && (
        <>
          <div className="rounded-3xl border border-[#dfe7dc] bg-white p-4">
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
              {Array.from({ length: 5 }).map((_, index) => (
                <SkeletonBlock key={index} className="h-16 rounded-2xl" />
              ))}
            </div>
          </div>
          <div className="rounded-3xl border border-[#dfe7dc] bg-white p-4">
            <div className="flex flex-col gap-3 border-b border-[#edf0ec] pb-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-2">
                <SkeletonBlock className="h-6 w-40" />
                <SkeletonBlock className="h-3 w-28" />
              </div>
              <div className="grid gap-2 sm:grid-cols-3">
                <SkeletonBlock className="h-10 w-full sm:w-64" />
                <SkeletonBlock className="h-10 w-full sm:w-36" />
                <SkeletonBlock className="h-10 w-full sm:w-32" />
              </div>
            </div>
            <div className="mt-4 grid gap-3">
              {Array.from({ length: rows }).map((_, index) => (
                <SkeletonRow key={index} />
              ))}
            </div>
          </div>
        </>
      )}

      {variant === "stats" && (
        <>
          <div className="grid grid-cols-5 overflow-hidden rounded-3xl border border-[#dfe7dc] bg-white">
            {Array.from({ length: 5 }).map((_, index) => (
              <div key={index} className="border-r border-[#edf0ec] p-3 last:border-r-0">
                <SkeletonBlock className="mx-auto h-7 w-10" />
                <SkeletonBlock className="mx-auto mt-2 h-3 w-12" />
              </div>
            ))}
          </div>
          <SkeletonBlock className="h-12 w-full rounded-2xl" />
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {Array.from({ length: rows }).map((_, index) => (
              <SkeletonRow key={index} />
            ))}
          </div>
        </>
      )}

      {variant === "profile" && (
        <div className="rounded-3xl border border-[#dfe7dc] bg-white p-5">
          <SkeletonBlock className="h-6 w-36" />
          <SkeletonBlock className="mt-5 h-12 w-full" />
          <SkeletonBlock className="mt-3 h-12 w-32" />
          <div className="mt-6 grid gap-3 sm:grid-cols-3">
            {Array.from({ length: 3 }).map((_, index) => (
              <SkeletonBlock key={index} className="h-24 rounded-2xl" />
            ))}
          </div>
        </div>
      )}

      {variant === "list" && (
        <div className="rounded-3xl border border-[#dfe7dc] bg-white p-3">
          <div className="grid gap-3">
            {Array.from({ length: rows }).map((_, index) => (
              <SkeletonRow key={index} />
            ))}
          </div>
        </div>
      )}
    </div>
  );

  if (!fullScreen) {
    return <div className="p-3 sm:p-4">{content}</div>;
  }

  return (
    <main className="min-h-screen bg-[#f7f8f4] px-3 py-3 text-[#17201b] sm:px-5 sm:py-5">
      {content}
    </main>
  );
}
