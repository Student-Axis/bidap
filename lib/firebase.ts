import { initializeApp, getApps, getApp } from "firebase/app";
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInAnonymously,
  signOut,
  type Auth,
} from "firebase/auth";

const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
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