"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { 
  auth, 
  googleProvider, 
  signInWithPopup,
  signInAnonymously,
  signOut,
} from "@/lib/firebase";
import { onAuthStateChanged } from "firebase/auth";
import { syncUserSession } from "@/app/actions";
import BidapLoading from "@/components/BidapLoading";

export default function LoginPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      if (currentUser) {
        try {
          setAuthError(null);
          // 1. Neon DB "users" 테이블 세션 동기화 선행 진행
          await syncUserSession(currentUser.uid, currentUser.email);
          // 2. 로그인 완료 시 대시보드(기본 홈 /)로 강제 복귀시킵니다.
          router.push("/");
        } catch (e) {
          console.error("인증 처리 동기화 실패:", e);
          setAuthError("로그인은 되었지만 서버 세션을 준비하지 못했습니다. 잠시 후 다시 시도해 주세요.");
          await signOut(auth).catch((error) => console.error("세션 정리 실패:", error));
          setLoading(false);
        }
      } else {
        setLoading(false);
      }
    });
    return () => unsubscribe();
  }, [router]);

  const handleGoogleLogin = async () => {
    try {
      setAuthError(null);
      await signInWithPopup(auth, googleProvider);
    } catch (e) {
      console.error(e);
      const message =
        e instanceof Error && e.message.includes("auth/popup-blocked")
          ? "팝업이 차단되었습니다. 브라우저 팝업 허용 후 다시 시도해 주세요."
          : "구글 로그인 진행 중 오류가 발생했습니다.";
      alert(message);
    }
  };

  const handleAnonymousLogin = async () => {
    try {
      setAuthError(null);
      await signInAnonymously(auth);
    } catch (e) {
      console.error(e);
      const message =
        e instanceof Error && e.message.includes("auth/operation-not-allowed")
          ? "Firebase Console에서 Anonymous 로그인을 먼저 활성화해 주세요."
          : "익명 로그인 진행 중 오류가 발생했습니다.";
      alert(message);
    }
  };

  if (loading) {
    return <BidapLoading message="로그인 상태를 확인하는 중..." />;
  }

  return (
    <main className="min-h-screen bg-[#f7f8f4] flex flex-col justify-center py-12 sm:px-6 lg:px-8">
      <div className="sm:mx-auto sm:w-full sm:max-w-md text-center px-4">
        <span className="text-xs bg-[#eef6e9] text-[#214832] px-3 py-1 font-bold rounded-full">
          답을 가리고 극대화하는 메타인지 자습 도구
        </span>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/bidap-logo.svg" alt="비답 BIDAP" className="mx-auto mt-5 h-16 w-auto max-w-full" />
        <p className="mt-2 text-sm text-[#566158] leading-6">
          온전히 본인의 힘으로 오답을 추론해 보세요.
        </p>
      </div>

      <div className="mt-8 sm:mx-auto sm:w-full sm:max-w-md px-4">
        <div className="bg-white py-8 px-6 border border-[#cfd7cc] shadow-xs sm:px-10">
          <div className="space-y-4">
            {authError && (
              <div className="border border-red-200 bg-red-50 px-4 py-3 text-sm font-bold leading-6 text-red-700">
                {authError}
              </div>
            )}
            <button
              onClick={handleGoogleLogin}
              className="w-full flex h-12 items-center justify-center gap-3 bg-[#17201b] hover:bg-[#29372f] text-white font-bold text-sm transition cursor-pointer"
            >
              Google 계정으로 로그인
            </button>
            <button
              onClick={handleAnonymousLogin}
              className="flex h-12 w-full items-center justify-center gap-3 border border-[#214832] bg-[#eef6e9] text-sm font-black text-[#214832] transition hover:bg-[#dff3e2] cursor-pointer"
            >
              익명으로 바로 시작
            </button>
            <p className="text-center text-xs font-semibold leading-5 text-[#667067]">
              익명 계정도 문제집별 풀이 현황은 이 기기에 저장된 로그인 세션 기준으로 이어집니다.
            </p>
          </div>
        </div>
      </div>
      <p className="mt-6 text-center text-xs font-bold text-[#667067]">
        서비스를 이용하면{" "}
        <Link href="/privacy" className="underline underline-offset-4 hover:text-[#214832]">
          개인정보처리방침
        </Link>
        을 확인할 수 있습니다.
      </p>
    </main>
  );
}
