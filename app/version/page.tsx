import Link from "next/link";
import { APP_RELEASE_CHANNEL, APP_VERSION_HISTORY, APP_VERSION_LABEL } from "@/lib/version";

export default function VersionPage() {
  return (
    <main className="min-h-screen bg-[#f7f8f4] text-[#17201b]">
      <header className="border-b border-[#d9ded4] bg-white">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-3 px-3 py-3 sm:px-5">
          <div className="min-w-0">
            <p className="text-[11px] font-black text-[#214832]">BIDAP VERSION</p>
            <h1 className="truncate text-lg font-black">{APP_VERSION_LABEL}</h1>
          </div>
          <Link
            href="/"
            className="flex h-11 shrink-0 items-center border border-[#cfd7cc] bg-white px-3 text-xs font-black text-[#566158] hover:bg-[#f1f4ef]"
          >
            대시보드
          </Link>
        </div>
      </header>

      <section className="mx-auto grid max-w-4xl gap-3 px-3 py-3 sm:px-5 sm:py-5">
        <section className="border border-[#cfd7cc] bg-white p-4 shadow-xs sm:p-5">
          <h2 className="text-base font-black">현재 버전</h2>
          <div className="mt-4 grid gap-2 sm:grid-cols-3">
            <div className="border border-[#dfe4dc] bg-[#fbfcfa] p-3">
              <p className="text-[11px] font-black text-[#667067]">버전</p>
              <p className="mt-1 text-lg font-black text-[#214832]">{APP_VERSION_LABEL}</p>
            </div>
            <div className="border border-[#dfe4dc] bg-[#fbfcfa] p-3">
              <p className="text-[11px] font-black text-[#667067]">채널</p>
              <p className="mt-1 text-lg font-black text-[#101612]">{APP_RELEASE_CHANNEL}</p>
            </div>
            <div className="border border-[#dfe4dc] bg-[#fbfcfa] p-3">
              <p className="text-[11px] font-black text-[#667067]">API</p>
              <p className="mt-1 text-sm font-black text-[#101612]">/api/version</p>
            </div>
          </div>
        </section>

        {APP_VERSION_HISTORY.map((release) => (
          <article key={release.version} className="border border-[#cfd7cc] bg-white p-4 shadow-xs sm:p-5">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <h2 className="text-base font-black">{release.version} · {release.title}</h2>
                <p className="mt-1 text-xs font-bold text-[#667067]">{release.date} · {release.channel}</p>
              </div>
            </div>
            <ul className="mt-4 grid gap-2">
              {release.changes.map((change) => (
                <li key={change} className="border border-[#dfe4dc] bg-[#fbfcfa] px-3 py-2 text-sm font-bold text-[#17201b]">
                  {change}
                </li>
              ))}
            </ul>
          </article>
        ))}
      </section>
    </main>
  );
}
