"use client";

const PREFIX = "bidap:offline:v1";
const LEGACY_SHEET_PREFIX = "bidap:sheets:";

export type OfflineProgress = {
  userAnswers: Record<string | number, string>;
  scorePoints?: Record<string | number, number> | null;
  isGraded?: boolean;
  updatedAt?: string;
  pendingSync?: boolean;
};

export type OfflineAttempt = {
  id: number;
  questionNumber: number;
  selectedAnswer: string;
  isCorrect: boolean;
  mode: string;
  createdAt: string;
};

function canUseStorage() {
  return typeof window !== "undefined" && Boolean(window.localStorage);
}

function readJson<T>(key: string, fallback: T): T {
  if (!canUseStorage()) return fallback;

  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch (error) {
    console.error("offline store read failed", key, error);
    return fallback;
  }
}

function writeJson<T>(key: string, value: T) {
  if (!canUseStorage()) return;

  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch (error) {
    console.error("offline store write failed", key, error);
  }
}

function removeKey(key: string) {
  if (!canUseStorage()) return;
  window.localStorage.removeItem(key);
}

const keys = {
  sheets: (userId: string) => `${PREFIX}:sheets:${userId}`,
  groups: (userId: string) => `${PREFIX}:groups:${userId}`,
  profile: (userId: string) => `${PREFIX}:profile:${userId}`,
  progress: (userId: string, sheetId: number) => `${PREFIX}:progress:${userId}:${sheetId}`,
  attempts: (userId: string, sheetId: number) => `${PREFIX}:attempts:${userId}:${sheetId}`,
};

export function getOfflineSheets<T>(userId: string): T[] {
  const sheets = readJson<T[]>(keys.sheets(userId), []);
  if (sheets.length > 0) return sheets;

  return readJson<T[]>(`${LEGACY_SHEET_PREFIX}${userId}`, []);
}

export function saveOfflineSheets<T extends { id?: number }>(userId: string, sheets: T[]) {
  writeJson(keys.sheets(userId), sheets);
  writeJson(`${LEGACY_SHEET_PREFIX}${userId}`, sheets);
}

export function deleteOfflineSheet(userId: string, sheetId: number) {
  const nextSheets = getOfflineSheets<{ id?: number }>(userId).filter((sheet) => sheet.id !== sheetId);
  saveOfflineSheets(userId, nextSheets);
  removeKey(keys.progress(userId, sheetId));
  removeKey(keys.attempts(userId, sheetId));
}

export function getOfflineGroups<T>(userId: string): T[] {
  return readJson<T[]>(keys.groups(userId), []);
}

export function saveOfflineGroups<T>(userId: string, groups: T[]) {
  writeJson(keys.groups(userId), groups);
}

export function getOfflineProfile<T>(userId: string): T | null {
  return readJson<T | null>(keys.profile(userId), null);
}

export function saveOfflineProfile<T>(userId: string, profile: T | null) {
  writeJson(keys.profile(userId), profile);
}

export function findOfflineSheet<T extends { id?: number }>(userId: string, sheetId: number): T | null {
  const direct = getOfflineSheets<T>(userId).find((sheet) => sheet.id === sheetId);
  if (direct) return direct;

  const groups = getOfflineGroups<{ sheets?: T[] }>(userId);
  for (const group of groups) {
    const sheet = (group.sheets ?? []).find((item) => item.id === sheetId);
    if (sheet) return sheet;
  }

  return null;
}

export function getOfflineProgress(userId: string, sheetId: number): OfflineProgress | null {
  return readJson<OfflineProgress | null>(keys.progress(userId, sheetId), null);
}

export function saveOfflineProgress(userId: string, sheetId: number, progress: OfflineProgress, options?: { pendingSync?: boolean }) {
  writeJson(keys.progress(userId, sheetId), {
    ...progress,
    updatedAt: new Date().toISOString(),
    pendingSync: options?.pendingSync ?? progress.pendingSync ?? false,
  });
}

export function getOfflineAttempts(userId: string, sheetId: number): OfflineAttempt[] {
  return readJson<OfflineAttempt[]>(keys.attempts(userId, sheetId), []);
}

export function saveOfflineAttempts(userId: string, sheetId: number, attempts: OfflineAttempt[]) {
  writeJson(keys.attempts(userId, sheetId), attempts.slice(0, 300));
}

export function addOfflineAttempt(userId: string, sheetId: number, attempt: Omit<OfflineAttempt, "id" | "createdAt">) {
  const attempts = getOfflineAttempts(userId, sheetId);
  const nextAttempt = {
    ...attempt,
    id: Date.now() * 1000 + Math.floor(Math.random() * 1000),
    createdAt: new Date().toISOString(),
  };
  saveOfflineAttempts(userId, sheetId, [nextAttempt, ...attempts]);
  return nextAttempt;
}

export function clearOfflineAttempts(userId: string, sheetId: number, questionNumber?: number) {
  if (questionNumber === undefined) {
    saveOfflineAttempts(userId, sheetId, []);
    return;
  }

  saveOfflineAttempts(
    userId,
    sheetId,
    getOfflineAttempts(userId, sheetId).filter((attempt) => attempt.questionNumber !== questionNumber),
  );
}
