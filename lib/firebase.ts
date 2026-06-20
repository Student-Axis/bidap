import { initializeApp, getApps, getApp } from "firebase/app";
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInAnonymously,
  signOut,
  type Auth,
} from "firebase/auth";

const DEFAULT_SAME_ORIGIN_AUTH_DOMAINS = ["bidap.netlify.app"];

function getSameOriginAuthDomains() {
  const configured = process.env.NEXT_PUBLIC_FIREBASE_SAME_ORIGIN_AUTH_DOMAINS;
  if (!configured) return DEFAULT_SAME_ORIGIN_AUTH_DOMAINS;
  return configured
    .split(",")
    .map((domain) => domain.trim())
    .filter(Boolean);
}

function resolveAuthDomain() {
  if (typeof window !== "undefined") {
    const currentHost = window.location.host;
    const currentHostname = window.location.hostname;
    const sameOriginAuthDomains = getSameOriginAuthDomains();

    if (
      sameOriginAuthDomains.includes(currentHost) ||
      sameOriginAuthDomains.includes(currentHostname)
    ) {
      return currentHost;
    }
  }

  return process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN;
}

const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: resolveAuthDomain(),
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
};

// 빌드/프리렌더 시점에 환경 변수가 없으면 Firebase 초기화를 건너뛴다.
// (런타임 브라우저에서는 NEXT_PUBLIC 키가 인라인되어 정상 초기화됨)
const auth: Auth = firebaseConfig.apiKey
  ? getAuth(getApps().length > 0 ? getApp() : initializeApp(firebaseConfig))
  : (null as unknown as Auth);

const googleProvider = new GoogleAuthProvider();

export { auth, googleProvider, signInWithPopup, signInAnonymously, signOut };
