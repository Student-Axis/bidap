"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { onAuthStateChanged, User } from "firebase/auth";
import { auth } from "@/lib/firebase";
import {
  finishRoomExamSession,
  getRoomExamSession,
  saveRoomExamProgress,
  setRoomExamReady,
  setRoomExamScoreReveal,
} from "@/app/actions";
import OmrLayout from "@/components/OmrLayout";

type ExtractedAnswer = {
  number: number;
  answer: string;
  kind: "choice" | "short";
  confidence: number;
  column: number;
};

type ExamParticipant = {
  userId: string;
  nickname?: string | null;
  email?: string | null;
  isReady: boolean;
  revealScore: boolean;
  isOnline: boolean;
  finishedAt?: string | null;
  answeredCount: number;
  totalCount: number;
  progressPercent: number;
  score?: {
    correctCount: number;
    totalCount: number;
    score: number;
    totalScore: number;
    percent: number;
  } | null;
};

type RoomExamDetail = {
  session: {
    id: number;
    roomId: number;
    sheetId: number;
    status: "waiting" | "running" | "finished";
    durationSeconds: number;
    startedAt?: string | null;
    startedAtMs?: number | null;
    endedAt?: string | null;
    endedAtMs?: number | null;
    roomName: string;
    myRole?: "owner" | "admin" | "member";
  };
  sheet: {
    id: number;
    title: string;
    pageLabel: string;
    columns: number;
    answers: ExtractedAnswer[];
    purpose?: "mock" | "exam" | "workbook";
    defaultScorePoints?: Record<number, number> | null;
  };
  myProgress: {
    userAnswers: Record<string | number, string>;
    scorePoints?: Record<number, number> | null;
    isGraded?: boolean;
  };
  participants: ExamParticipant[];
};

const BLACK_OMR_THEME = {
  primary: "border-[#1e293b] text-[#1e293b]",
  fillBg: "bg-[#1e293b]",
  accentBg: "bg-[#f8fafc]",
  solidText: "text-[#1e293b]",
  cellBorder: "border-[#cbd5e1]",
};

function formatTime(totalSeconds: number) {
  const cleanSeconds = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(cleanSeconds / 3600);
  const minutes = Math.floor((cleanSeconds % 3600) / 60);
  const seconds = cleanSeconds % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function getElapsedSeconds(startedAtMs: number | null | undefined, now: number) {
  if (!startedAtMs || !Number.isFinite(now) || now <= 0) return null;
  return Math.max(0, Math.floor((now - startedAtMs) / 1000));
}

function buildDefaultScorePoints(answers: ExtractedAnswer[]) {
  return Object.fromEntries(answers.map((item) => [item.number, 1]));
}

type RoomExamDraft = {
  answers: Record<string, string>;
  activeIndex: number;
  updatedAt: number;
};

type SaveState = {
  inFlight: boolean;
  pending: boolean;
  latestAnswers: Record<string | number, string>;
  latestGraded: boolean;
};

const ROOM_EXAM_DB_SYNC_INTERVAL_MS = 10 * 60 * 1000;
const ROOM_EXAM_BACKGROUND_REFRESH_INTERVAL_MS = 60 * 1000;

function getRoomExamDraftKey(uid: string, sessionId: number) {
  return `bidap_room_exam_draft_${uid}_${sessionId}`;
}

function getRoomExamIndexKey(uid: string, sessionId: number) {
  return `bidap_room_exam_omr_index_${uid}_${sessionId}`;
}

function normalizeAnswerRecord(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }

  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, answer]) => [key, String(answer ?? "")]),
  );
}

function readRoomExamDraft(uid: string, sessionId: number): RoomExamDraft | null {
  if (typeof window === "undefined") return null;

  try {
    const raw = window.localStorage.getItem(getRoomExamDraftKey(uid, sessionId));
    if (!raw) return null;

    const parsed = JSON.parse(raw) as Partial<RoomExamDraft>;
    return {
      answers: normalizeAnswerRecord(parsed.answers),
      activeIndex: Number.isFinite(Number(parsed.activeIndex)) ? Number(parsed.activeIndex) : 0,
      updatedAt: Number.isFinite(Number(parsed.updatedAt)) ? Number(parsed.updatedAt) : 0,
    };
  } catch {
    return null;
  }
}

function writeRoomExamDraft(uid: string, sessionId: number, answers: Record<string | number, string>, activeIndex: number) {
  if (typeof window === "undefined") return;

  const safeAnswers = normalizeAnswerRecord(answers);
  window.localStorage.setItem(
    getRoomExamDraftKey(uid, sessionId),
    JSON.stringify({
      answers: safeAnswers,
      activeIndex,
      updatedAt: Date.now(),
    }),
  );
  window.localStorage.setItem(getRoomExamIndexKey(uid, sessionId), String(activeIndex));
}

function getResumeIndex(answers: Record<string | number, string>, answersList: ExtractedAnswer[]) {
  if (answersList.length === 0) return 0;

  const lastAnsweredIndex = answersList.reduce((lastIndex, item, index) => {
    const value = String(answers[item.number] ?? answers[String(item.number)] ?? "").trim();
    return value ? index : lastIndex;
  }, -1);

  if (lastAnsweredIndex < 0) return 0;
  return Math.min(lastAnsweredIndex + 1, answersList.length - 1);
}

function findFirstWrongAnswerIndex(
  answers: Record<string | number, string>,
  answersList: ExtractedAnswer[],
) {
  return answersList.findIndex((item) => {
    const value = String(answers[item.number] ?? answers[String(item.number)] ?? "").trim();
    return value !== item.answer.trim();
  });
}

function clampIndex(index: number, answersList: ExtractedAnswer[]) {
  if (answersList.length === 0) return 0;
  return Math.min(Math.max(index, 0), answersList.length - 1);
}

function getParticipantName(participant: Pick<ExamParticipant, "nickname" | "email">) {
  return participant.nickname || participant.email || "이름 없음";
}

function AnalogTimer({ elapsed, duration }: { elapsed: number; duration: number }) {
  const secondsAngle = (elapsed % 60) * 6;
  const progressAngle = duration > 0 ? Math.min(360, (elapsed / duration) * 360) : secondsAngle;

  return (
    <div className="relative h-20 w-20 shrink-0 rounded-full border-4 border-[#214832] bg-white sm:h-24 sm:w-24">
      <div className="absolute left-1/2 top-2 h-2 w-0.5 -translate-x-1/2 bg-[#214832]" />
      <div className="absolute bottom-2 left-1/2 h-2 w-0.5 -translate-x-1/2 bg-[#214832]" />
      <div className="absolute left-2 top-1/2 h-0.5 w-2 -translate-y-1/2 bg-[#214832]" />
      <div className="absolute right-2 top-1/2 h-0.5 w-2 -translate-y-1/2 bg-[#214832]" />
      <div
        className="absolute inset-0"
        style={{ transform: `rotate(${progressAngle}deg)` }}
      >
        <div className="absolute left-1/2 top-1/2 h-[28px] w-1 origin-bottom -translate-x-1/2 -translate-y-full rounded-full bg-[#214832] sm:h-[34px]" />
      </div>
      <div
        className="absolute inset-0"
        style={{ transform: `rotate(${secondsAngle}deg)` }}
      >
        <div className="absolute left-1/2 top-1/2 h-[32px] w-0.5 origin-bottom -translate-x-1/2 -translate-y-full bg-[#a8201a] sm:h-[40px]" />
      </div>
      <div className="absolute left-1/2 top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#214832]" />
    </div>
  );
}

export default function RoomExamPage() {
  const router = useRouter();
  const params = useParams();
  const roomId = Number(params?.id);
  const sessionId = Number(params?.sessionId);
  const [user, setUser] = useState<User | null>(null);
  const [detail, setDetail] = useState<RoomExamDetail | null>(null);
  const [userAnswers, setUserAnswers] = useState<Record<string | number, string>>({});
  const [gradedAnswers, setGradedAnswers] = useState<Record<string | number, string>>({});
  const [scorePoints, setScorePoints] = useState<Record<number, number>>({});
  const [omrMobileIndex, setOmrMobileIndex] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [reviewEditing, setReviewEditing] = useState(false);
  const [omrFocusSignal, setOmrFocusSignal] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const autoFinishedRef = useRef(false);
  const userRef = useRef<User | null>(null);
  const detailRef = useRef<RoomExamDetail | null>(null);
  const userAnswersRef = useRef<Record<string | number, string>>({});
  const scorePointsRef = useRef<Record<number, number>>({});
  const omrMobileIndexRef = useRef(0);
  const saveStateRef = useRef<SaveState>({
    inFlight: false,
    pending: false,
    latestAnswers: {},
    latestGraded: false,
  });

  useEffect(() => {
    userRef.current = user;
  }, [user]);

  useEffect(() => {
    detailRef.current = detail;
  }, [detail]);

  useEffect(() => {
    userAnswersRef.current = userAnswers;
  }, [userAnswers]);

  useEffect(() => {
    scorePointsRef.current = scorePoints;
  }, [scorePoints]);

  useEffect(() => {
    omrMobileIndexRef.current = omrMobileIndex;
  }, [omrMobileIndex]);

  const persistCurrentDraft = useCallback((answers = userAnswersRef.current, activeIndex = omrMobileIndexRef.current) => {
    const currentUser = userRef.current;
    if (!currentUser) return;
    writeRoomExamDraft(currentUser.uid, sessionId, answers, activeIndex);
  }, [sessionId]);

  const runQueuedSave = useCallback(async () => {
    const state = saveStateRef.current;
    if (state.inFlight) {
      state.pending = true;
      return;
    }

    const currentUser = userRef.current;
    const currentDetail = detailRef.current;
    if (!currentUser || !currentDetail) return;

    state.inFlight = true;

    try {
      while (state.pending) {
        state.pending = false;
        await saveRoomExamProgress(
          currentDetail.session.id,
          currentUser.uid,
          state.latestAnswers,
          state.latestGraded,
          scorePointsRef.current,
        );
      }
    } catch (error) {
      console.error(error);
      state.pending = false;
    } finally {
      state.inFlight = false;
    }
  }, []);

  const waitForSaveIdle = useCallback(async () => {
    for (let attempt = 0; attempt < 80; attempt += 1) {
      if (!saveStateRef.current.inFlight) return;
      await new Promise((resolve) => window.setTimeout(resolve, 50));
    }
  }, []);

  const queueProgressSync = useCallback((
    updated: Record<string | number, string>,
    forceGraded = false,
  ) => {
    persistCurrentDraft(updated);
    const state = saveStateRef.current;
    state.latestAnswers = updated;
    state.latestGraded = forceGraded;
    state.pending = true;
  }, [persistCurrentDraft]);

  const flushProgress = useCallback(async (forceGraded = false) => {
    const state = saveStateRef.current;
    state.latestAnswers = userAnswersRef.current;
    state.latestGraded = forceGraded;
    state.pending = true;
    persistCurrentDraft(userAnswersRef.current);

    await waitForSaveIdle();
    await runQueuedSave();
  }, [persistCurrentDraft, runQueuedSave, waitForSaveIdle]);

  const loadSession = useCallback(async (uid: string, keepAnswers = true, options?: { background?: boolean }) => {
    const background = Boolean(options?.background);
    try {
      const nextDetail = await getRoomExamSession(sessionId, uid, !keepAnswers) as RoomExamDetail;
      setDetail(nextDetail);
      if (!keepAnswers) {
        const serverAnswers = normalizeAnswerRecord(nextDetail.myProgress.userAnswers ?? {});
        const draft = readRoomExamDraft(uid, sessionId);
        const shouldUseDraft = nextDetail.session.status !== "finished" && Boolean(draft);
        const cleanAnswers = shouldUseDraft && draft
          ? { ...serverAnswers, ...draft.answers }
          : serverAnswers;
        const nextScorePoints = nextDetail.myProgress.scorePoints ?? nextDetail.sheet.defaultScorePoints ?? buildDefaultScorePoints(nextDetail.sheet.answers);
        const legacyStoredOmrIndex =
          typeof window !== "undefined"
            ? Number(window.localStorage.getItem(getRoomExamIndexKey(uid, sessionId)) ?? "NaN")
            : Number.NaN;
        const rememberedIndex = draft?.activeIndex ?? legacyStoredOmrIndex;
        const progressIndex = getResumeIndex(cleanAnswers, nextDetail.sheet.answers);
        const safeResumeIndex = clampIndex(
          Math.max(Number.isFinite(rememberedIndex) ? Number(rememberedIndex) : 0, progressIndex),
          nextDetail.sheet.answers,
        );

        setUserAnswers(cleanAnswers);
        setGradedAnswers(Boolean(nextDetail.myProgress.isGraded) || nextDetail.session.status === "finished" ? cleanAnswers : {});
        setScorePoints(nextScorePoints);
        setOmrMobileIndex(safeResumeIndex);
        userAnswersRef.current = cleanAnswers;
        scorePointsRef.current = nextScorePoints;
        omrMobileIndexRef.current = safeResumeIndex;
        saveStateRef.current.latestAnswers = cleanAnswers;
        saveStateRef.current.latestGraded = Boolean(nextDetail.myProgress.isGraded);
        saveStateRef.current.pending = shouldUseDraft && JSON.stringify(cleanAnswers) !== JSON.stringify(serverAnswers);
        writeRoomExamDraft(uid, sessionId, cleanAnswers, safeResumeIndex);
      }
    } catch (error) {
      console.error(error);
      if (!background) {
        alert(error instanceof Error ? error.message : "시험방 정보를 불러오지 못했습니다.");
        router.push(`/rooms/${roomId}`);
      }
    } finally {
      if (!background) {
        setLoading(false);
      }
    }
  }, [roomId, router, sessionId]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      if (!currentUser) {
        router.push("/login");
        return;
      }
      setUser(currentUser);
      void loadSession(currentUser.uid, false);
    });

    return () => unsubscribe();
  }, [loadSession, router]);

  useEffect(() => {
    if (!user) return;
    const poller = window.setInterval(() => {
      void loadSession(user.uid, true, { background: true });
    }, ROOM_EXAM_BACKGROUND_REFRESH_INTERVAL_MS);
    return () => window.clearInterval(poller);
  }, [loadSession, user]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!user) return;

    const persistBeforeLeaving = () => {
      persistCurrentDraft();
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState !== "hidden") return;
      persistCurrentDraft();
    };

    window.addEventListener("pagehide", persistBeforeLeaving);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      window.removeEventListener("pagehide", persistBeforeLeaving);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [persistCurrentDraft, user]);

  const me = useMemo(
    () => detail?.participants.find((participant) => participant.userId === user?.uid),
    [detail, user?.uid],
  );
  const answersList = useMemo(() => detail?.sheet.answers ?? [], [detail?.sheet.answers]);
  const duration = Number(detail?.session.durationSeconds ?? 0);
  const elapsedOrNull = detail?.session.status === "running" ? getElapsedSeconds(detail.session.startedAtMs, now) : 0;
  const elapsed = elapsedOrNull ?? 0;
  const timerReady = detail?.session.status === "running" && (duration <= 0 || elapsedOrNull !== null);
  const remaining = duration > 0 ? Math.max(0, duration - elapsed) : elapsed;
  const finished = Boolean(me?.finishedAt) || detail?.session.status === "finished";
  const answersLocked = finished && !reviewEditing;
  const canViewParticipantProgress = detail?.session.myRole === "owner" || detail?.session.myRole === "admin";
  const correctQuestionNumbers = useMemo(
    () =>
      finished
        ? answersList
            .filter((item) => {
              const value = String(gradedAnswers[item.number] ?? gradedAnswers[String(item.number)] ?? "").trim();
              return value !== "" && value === item.answer.trim();
            })
            .map((item) => item.number)
        : [],
    [answersList, finished, gradedAnswers],
  );
  const correctQuestionNumberSet = useMemo(
    () => new Set(correctQuestionNumbers.map((number) => String(number))),
    [correctQuestionNumbers],
  );
  const activeSessionId = detail?.session.id ?? null;

  useEffect(() => {
    if (!user || !activeSessionId || finished) return;

    const syncTimer = window.setInterval(() => {
      if (!saveStateRef.current.pending) return;
      void flushProgress(false);
    }, ROOM_EXAM_DB_SYNC_INTERVAL_MS);

    return () => window.clearInterval(syncTimer);
  }, [activeSessionId, finished, flushProgress, user]);

  const syncProgress = useCallback((updated: Record<string | number, string>, forceGraded = false) => {
    userAnswersRef.current = updated;
    queueProgressSync(updated, forceGraded);
  }, [queueProgressSync]);

  const moveToOmrMobileIndex = (nextIndex: number) => {
    const next = clampIndex(nextIndex, answersList);
    setOmrMobileIndex(next);
    omrMobileIndexRef.current = next;
    if (user) {
      writeRoomExamDraft(user.uid, sessionId, userAnswersRef.current, next);
    }
  };

  const moveToFirstWrongAnswer = useCallback((answers: Record<string | number, string>, nextAnswersList = answersList) => {
    const firstWrongIndex = findFirstWrongAnswerIndex(answers, nextAnswersList);
    if (firstWrongIndex < 0) return;

    const next = clampIndex(firstWrongIndex, nextAnswersList);
    setOmrMobileIndex(next);
    omrMobileIndexRef.current = next;
    if (userRef.current) {
      writeRoomExamDraft(userRef.current.uid, sessionId, answers, next);
    }
    setOmrFocusSignal((signal) => signal + 1);
  }, [answersList, sessionId]);

  const handleReady = async () => {
    if (!user || !detail || saving) return;
    setSaving(true);
    try {
      const nextDetail = await setRoomExamReady(detail.session.id, user.uid, !me?.isReady) as RoomExamDetail;
      setDetail(nextDetail);
    } catch (error) {
      console.error(error);
      alert(error instanceof Error ? error.message : "준비 상태를 바꾸지 못했습니다.");
    } finally {
      setSaving(false);
    }
  };

  const handleRevealScore = async () => {
    if (!user || !detail || saving) return;
    setSaving(true);
    try {
      const nextDetail = await setRoomExamScoreReveal(detail.session.id, user.uid, !me?.revealScore) as RoomExamDetail;
      setDetail(nextDetail);
    } catch (error) {
      console.error(error);
      alert(error instanceof Error ? error.message : "점수 공개 상태를 바꾸지 못했습니다.");
    } finally {
      setSaving(false);
    }
  };

  const handleFinish = useCallback(async (autoExpire = false) => {
    if (!user || !detail || saving) return false;
    setSaving(true);
    try {
      if (autoExpire) {
        const nextDetail = await finishRoomExamSession(detail.session.id, user.uid, true) as RoomExamDetail;
        const nextMe = nextDetail.participants.find((participant) => participant.userId === user.uid);
        const didFinish = Boolean(nextMe?.finishedAt) || nextDetail.session.status === "finished";

        if (!didFinish) {
          persistCurrentDraft();
          setDetail(nextDetail);
          return false;
        }

        await flushProgress(true);
        const refreshedDetail = await getRoomExamSession(detail.session.id, user.uid) as RoomExamDetail;
        setDetail(refreshedDetail);
        setGradedAnswers(userAnswersRef.current);
        moveToFirstWrongAnswer(userAnswersRef.current, refreshedDetail.sheet.answers);
        return true;
      }

      await flushProgress(true);
      const nextDetail = await finishRoomExamSession(detail.session.id, user.uid, autoExpire) as RoomExamDetail;
      setDetail(nextDetail);
      setGradedAnswers(userAnswersRef.current);
      moveToFirstWrongAnswer(userAnswersRef.current, nextDetail.sheet.answers);
      return true;
    } catch (error) {
      console.error(error);
      alert(error instanceof Error ? error.message : "시험을 종료하지 못했습니다.");
      return false;
    } finally {
      setSaving(false);
    }
  }, [detail, flushProgress, moveToFirstWrongAnswer, persistCurrentDraft, saving, user]);

  const handleOmrAction = useCallback(async () => {
    if (!finished) {
      await handleFinish();
      return;
    }

    if (!reviewEditing) {
      setReviewEditing(true);
      moveToFirstWrongAnswer(userAnswersRef.current);
      return;
    }

    if (!user || !detail || saving) return;
    setSaving(true);
    try {
      await flushProgress(true);
      const refreshedDetail = await getRoomExamSession(detail.session.id, user.uid) as RoomExamDetail;
      setDetail(refreshedDetail);
      setGradedAnswers(userAnswersRef.current);
      setReviewEditing(false);
      moveToFirstWrongAnswer(userAnswersRef.current, refreshedDetail.sheet.answers);
    } catch (error) {
      console.error(error);
      alert(error instanceof Error ? error.message : "수정한 답안을 재채점하지 못했습니다.");
    } finally {
      setSaving(false);
    }
  }, [detail, finished, flushProgress, handleFinish, moveToFirstWrongAnswer, reviewEditing, saving, user]);

  useEffect(() => {
    if (!detail || !user || autoFinishedRef.current) return;
    if (detail.session.status !== "running" || detail.session.durationSeconds <= 0) return;
    if (!timerReady || remaining > 0 || finished) return;
    autoFinishedRef.current = true;
    const timeout = window.setTimeout(() => {
      void handleFinish(true).then((didFinish) => {
        if (!didFinish) {
          autoFinishedRef.current = false;
        }
      });
    }, 0);

    return () => window.clearTimeout(timeout);
  }, [detail, finished, handleFinish, remaining, timerReady, user]);

  if (loading || !detail) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#f7f8f4] px-4">
        <p className="text-sm font-black text-[#214832]">같이 시험방을 불러오는 중...</p>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[#f1f2ec] text-[#17201b]">
      <header className="border-b border-[#d9ded4] bg-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-3 py-3 sm:px-5">
          <div className="min-w-0">
            <p className="text-[11px] font-black text-[#214832]">{detail.session.roomName} · 같이 시험보기</p>
            <h1 className="truncate text-lg font-black">{detail.sheet.title}</h1>
          </div>
          <button
            type="button"
            onClick={() => router.push(`/rooms/${roomId}`)}
            className="h-11 shrink-0 border border-[#214832] bg-white px-3 text-xs font-black text-[#214832]"
          >
            방으로
          </button>
        </div>
      </header>

      {detail.session.status === "waiting" ? (
        <section className="mx-auto grid max-w-5xl gap-3 px-3 py-4 sm:px-5 lg:grid-cols-[1fr_320px]">
          <section className="border border-[#cfd7cc] bg-white p-4">
            <p className="text-xs font-black text-[#667067]">모두 들어와서 준비 완료를 누르면 자동으로 시작합니다.</p>
            <h2 className="mt-2 text-2xl font-black">대기실</h2>
            <div className="mt-5 divide-y divide-[#edf0ec] border-y border-[#edf0ec]">
              {detail.participants.map((participant) => (
                <div key={participant.userId} className="flex items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className={`h-2.5 w-2.5 rounded-full ${participant.isOnline ? "bg-emerald-500" : "bg-[#cfd7cc]"}`} />
                      <p className="truncate text-sm font-black">{getParticipantName(participant)}</p>
                    </div>
                    <p className="mt-1 text-xs font-bold text-[#667067]">
                      {participant.nickname && participant.email ? `${participant.email} · ` : ""}{participant.isOnline ? "접속 중" : "잠시 자리 비움"}
                    </p>
                  </div>
                  <span className={`border px-3 py-1 text-xs font-black ${participant.isReady ? "border-[#214832] bg-[#214832] text-white" : "border-[#cfd7cc] bg-white text-[#667067]"}`}>
                    {participant.isReady ? "준비 완료" : "대기"}
                  </span>
                </div>
              ))}
            </div>
          </section>

          <aside className="border border-[#cfd7cc] bg-white p-4">
            <h3 className="text-base font-black">내 상태</h3>
            <button
              type="button"
              onClick={() => void handleReady()}
              disabled={saving}
              className={`mt-4 h-12 w-full border text-sm font-black disabled:opacity-45 ${
                me?.isReady
                  ? "border-[#214832] bg-white text-[#214832]"
                  : "border-[#214832] bg-[#214832] text-white"
              }`}
            >
              {me?.isReady ? "준비 취소" : "준비 완료"}
            </button>
            <button
              type="button"
              onClick={() => void handleRevealScore()}
              disabled={saving}
              className="mt-2 h-12 w-full border border-[#214832] bg-white text-sm font-black text-[#214832] disabled:opacity-45"
            >
              {me?.revealScore ? "점수 비공개로 변경" : "끝나고 점수 공개"}
            </button>
          </aside>
        </section>
      ) : (
        <>
          <section className="sticky top-0 z-20 border-b border-[#cfd7cc] bg-white/95 px-3 py-2 backdrop-blur sm:px-5">
            <div className="mx-auto flex max-w-7xl flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-3">
                <AnalogTimer elapsed={elapsed} duration={duration} />
                <div>
                  <p className="text-xs font-black text-[#667067]">{duration > 0 ? "남은 시간" : "경과 시간"}</p>
                  <p className="font-mono text-2xl font-black text-[#214832] sm:text-3xl">{formatTime(remaining)}</p>
                  <p className="mt-1 text-xs font-bold text-[#667067]">
                    {detail.participants.filter((participant) => participant.finishedAt).length}/{detail.participants.length}명 종료
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:flex">
                {finished && (
                  <button
                    type="button"
                    onClick={() => void handleOmrAction()}
                    disabled={saving}
                    className="h-11 border border-[#214832] bg-[#eef6e9] px-3 text-xs font-black text-[#214832] disabled:opacity-45"
                  >
                    {reviewEditing ? "수정 답안 재채점" : "오답 수정"}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleRevealScore()}
                  disabled={saving}
                  className="h-11 border border-[#214832] bg-white px-3 text-xs font-black text-[#214832] disabled:opacity-45"
                >
                  {me?.revealScore ? "점수 공개 중" : "점수 공개"}
                </button>
                <button
                  type="button"
                  onClick={() => void handleFinish()}
                  disabled={saving || Boolean(me?.finishedAt)}
                  className="h-11 border border-[#214832] bg-[#214832] px-3 text-xs font-black text-white disabled:opacity-45"
                >
                  {me?.finishedAt ? "내 시험 종료됨" : "내 시험 종료"}
                </button>
              </div>
            </div>
          </section>

          <section className="mx-auto grid max-w-7xl gap-3 p-2 sm:p-3 lg:grid-cols-[minmax(0,1fr)_300px] lg:p-5">
            <div className={finished ? "opacity-90" : ""}>
              <OmrLayout
                mode="grading"
                palette={BLACK_OMR_THEME}
                title={detail.sheet.title}
                setTitle={() => {}}
                subject={detail.sheet.pageLabel}
                setSubject={() => {}}
                answersList={answersList}
                userAnswers={userAnswers}
                gradedAnswers={gradedAnswers}
                onChangeAnswer={(num, val) => {
                  if (answersLocked) return;
                  if (correctQuestionNumberSet.has(String(num))) return;
                  const next = { ...userAnswers, [num]: val };
                  setUserAnswers(next);
                  void syncProgress(next, false);
                }}
                isGraded={finished && !reviewEditing}
                answersLocked={answersLocked}
                lockedQuestionNumbers={correctQuestionNumbers}
                actionLabel={finished ? (reviewEditing ? "수정 답안 재채점" : "오답 수정하기") : "내 시험 종료"}
                statusLabel={finished ? (reviewEditing ? "오답 수정 중" : "채점 완료 상태") : "작성 답안 채점"}
                onAction={() => void handleOmrAction()}
                period="1"
                setPeriod={() => {}}
                mobileActiveIndex={omrMobileIndex}
                onMobileActiveIndexChange={moveToOmrMobileIndex}
                focusActiveQuestionSignal={omrFocusSignal}
              />
            </div>

            <aside className="border border-[#cfd7cc] bg-white p-3 lg:sticky lg:top-32 lg:self-start">
              <h3 className="text-sm font-black sm:text-base">친구 진행</h3>
              <div className="mt-2 grid gap-2 sm:mt-3 lg:block lg:divide-y lg:divide-[#edf0ec]">
                {detail.participants.map((participant) => (
                  <div key={participant.userId} className="border border-[#edf0ec] p-2 lg:border-0 lg:px-0 lg:py-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className={`h-2.5 w-2.5 rounded-full ${participant.isOnline ? "bg-emerald-500" : "bg-[#cfd7cc]"}`} />
                          <p className="truncate text-xs font-black">{getParticipantName(participant)}</p>
                        </div>
                        <p className="mt-1 text-[11px] font-bold text-[#667067]">
                          {participant.nickname && participant.email ? `${participant.email} · ` : ""}{participant.finishedAt ? "종료" : "응시 중"}
                          {canViewParticipantProgress ? ` · ${participant.answeredCount}/${participant.totalCount} · ${participant.progressPercent}%` : ""}
                        </p>
                      </div>
                      {participant.score ? (
                        <span className="shrink-0 text-xs font-black text-[#214832]">
                          {participant.score.score}/{participant.score.totalScore}
                        </span>
                      ) : (
                        <span className="shrink-0 text-[11px] font-black text-[#667067]">
                          {participant.revealScore ? "대기" : "비공개"}
                        </span>
                      )}
                    </div>
                    {canViewParticipantProgress && (
                      <div className="mt-2 h-2 bg-[#e5e9e2]">
                        <div className="h-full bg-[#214832]" style={{ width: `${participant.progressPercent}%` }} />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </aside>
          </section>
        </>
      )}
    </main>
  );
}
