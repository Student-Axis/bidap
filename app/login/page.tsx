"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { 
  auth, 
  googleProvider, 
  signInWithPopup
} from "@/lib/firebase";
import { onAuthStateChanged } from "firebase/auth";
import { syncUserSession } from "@/app/actions";

export default function LoginPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      if (currentUser) {
        try {
          // 1. Neon DB "users" 테이블 세션 동기화 선행 진행
          await syncUserSession(currentUser.uid, currentUser.email);
          // 2. 로그인 완료 시 대시보드(기본 홈 /)로 강제 복귀시킵니다.
          router.push("/");
        } catch (e) {
          console.error("인증 처리 동기화 실패:", e);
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
      await signInWithPopup(auth, googleProvider);
    } catch (e) {
      console.error(e);
      alert("구글 로그인 진행 중 오류가 발생했습니다.");
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#f7f8f4] flex items-center justify-center">
        <p className="text-sm font-semibold text-[#3d7655] animate-pulse">로그인 인증 상태 확인 중...</p>
      </div>
    );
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
            <button
              onClick={handleGoogleLogin}
              className="w-full flex h-12 items-center justify-center gap-3 bg-[#17201b] hover:bg-[#29372f] text-white font-bold text-sm transition cursor-pointer"
            >
              Google 계정으로 로그인
            </button>
          </div>
        </div>
      </div>
    </main>
  );
}
