"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { 
  auth, 
  googleProvider, 
  signInWithPopup, 
  signInAnonymously 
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

  const handleAnonymousLogin = async () => {
    try {
      await signInAnonymously(auth);
    } catch (e) {
      console.error(e);
      alert("체험 모드 설정 중 오류가 발생했습니다.");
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
        <h1 className="mt-4 text-4xl font-black text-[#101612] tracking-tight">비답</h1>
        <p className="mt-2 text-sm text-[#566158] leading-6">
          종이 답안지를 사진 촬영하여 가져오거나 수동 정답을 마킹해 생성할 수 있습니다. 
          틀린 정답이 몇 번인지 가려둔 디지털 OMR 시트를 통해 온전히 본인의 힘으로 오답을 추론해 보세요.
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
            <button
              onClick={handleAnonymousLogin}
              className="w-full flex h-12 items-center justify-center gap-3 border border-[#cfd7cc] bg-white hover:bg-[#f1f4ef] text-[#17201b] font-bold text-sm transition cursor-pointer"
            >
              일단 비회원으로 체험하기
            </button>
          </div>
          <div className="mt-6 border-t border-[#dfe4dc] pt-4 text-center">
            <p className="text-[11px] text-[#7a847b]">
              Neon PostgreSQL 클라우드 DB 연동으로 언제 어디서든 이전의 마킹 풀이 기록을 즉시 불러올 수 있습니다.
            </p>
          </div>
        </div>
      </div>
    </main>
  );
}