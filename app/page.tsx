"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { auth, signOut } from "@/lib/firebase";
import { onAuthStateChanged, User } from "firebase/auth";
import { Loader2, Pencil, QrCode, Share2, Trash2, Unlink, X } from "lucide-react";
import BidapSkeleton from "@/components/BidapSkeleton";
import {
  deleteOfflineSheet,
  getOfflineGroups,
  getOfflineProfile,
  getOfflineSheets,
  saveOfflineGroups,
  saveOfflineProfile,
  saveOfflineSheets,
} from "@/lib/offline-store";
import {
  getDashboardBootstrap,
  getUserSheets,
  getUserSheetGroups,
  createAnswerSheetGroup,
  updateAnswerSheetGroup,
  deleteAnswerSheetGroup,
  shareAnswerSheet,
  unshareAnswerSheet,
  shareAnswerSheetGroup,
  unshareAnswerSheetGroup,
  setAnswerSheetSharedHidden,
  setAnswerSheetGroupSharedHidden,
  deleteAnswerSheet,
} from "@/app/actions";

const SHEET_CACHE_PREFIX = "bidap:sheets:";
const DASHBOARD_SERVER_ERROR_MESSAGE =
  "서버 데이터를 불러오지 못했습니다. 배포 환경변수와 데이터베이스 연결을 확인한 뒤 다시 시도해 주세요.";

type ExtractedAnswer = {
  number: number;
  answer: string;
  kind: "choice" | "short";
  confidence: number;
  column: number;
  unitName?: string;
  unitIndex?: number;
  unitRowSpan?: number;
  isUnitStart?: boolean;
};

type SheetPurpose = "workbook" | "mock" | "exam";
type SheetBucket = "active" | "wrong" | "new" | "done";
type ShareBucket = "sharedMine" | "sharedReceived" | "sharedHidden";
type StatusFilter = "all" | SheetBucket | ShareBucket;
type PurposeFilter = "all" | SheetPurpose;

type UserProfile = {
  nickname?: string | null;
  email?: string | null;
};

type ScanResult = {
  id?: number;
  title: string;
  pageLabel: string;
  answers: ExtractedAnswer[];
  userAnswers?: Record<string | number, string> | null;
  isGraded?: boolean;
  progressUpdatedAt?: string | null;
  purpose?: SheetPurpose;
  mockSubject?: string | null;
  warnings?: string[];
  isShared?: boolean;
  shareToken?: string | null;
  shareBlocked?: boolean;
  importedFromShare?: boolean;
  sharedHidden?: boolean;
  sharedViewCount?: number;
  sharedSolveCount?: number;
};

type AnswerSheetGroup = {
  id: number;
  name: string;
  sheets: ScanResult[];
  isShared?: boolean;
  shareToken?: string | null;
  shareBlocked?: boolean;
  importedFromShare?: boolean;
  sharedHidden?: boolean;
};

function getAnsweredCount(sheet: ScanResult) {
  const answers = sheet.userAnswers ?? {};
  return Object.values(answers).filter((value) => String(value ?? "").trim() !== "").length;
}

function getCorrectCount(sheet: ScanResult) {
  if (!sheet.isGraded) return 0;
  const answers = sheet.userAnswers ?? {};
  return sheet.answers.filter((item) => {
    const userAnswer = String(answers[item.number] ?? "").trim();
    return userAnswer !== "" && userAnswer === item.answer.trim();
  }).length;
}

function getBucket(sheet: ScanResult): SheetBucket {
  const answeredCount = getAnsweredCount(sheet);
  const correctCount = getCorrectCount(sheet);

  if (sheet.isGraded && answeredCount > correctCount) {
    return "wrong";
  }
  if (sheet.isGraded) return "done";
  if (answeredCount > 0) {
    return "active";
  }
  return "new";
}

function getPurposeLabel(purpose?: SheetPurpose) {
  if (purpose === "mock") return "모의고사";
  if (purpose === "exam") return "시험지";
  return "문제집";
}

function getRouteMode(purpose?: SheetPurpose) {
  return purpose ?? "workbook";
}

function getSheetCacheKey(userId: string) {
  return `${SHEET_CACHE_PREFIX}${userId}`;
}

function persistSheetCache(userId: string | undefined, sheets: ScanResult[]) {
  if (!userId || typeof window === "undefined") return;
  window.localStorage.setItem(getSheetCacheKey(userId), JSON.stringify(sheets));
  saveOfflineSheets(userId, sheets);
}

function updateGroupSheets(
  groups: AnswerSheetGroup[],
  updater: (sheet: ScanResult) => ScanResult | null,
) {
  return groups.map((group) => ({
    ...group,
    sheets: (group.sheets ?? [])
      .map((sheet) => updater(sheet))
      .filter((sheet): sheet is ScanResult => Boolean(sheet)),
  }));
}

function getDashboardErrorMessage(error: unknown) {
  if (!(error instanceof Error) || !error.message) {
    return DASHBOARD_SERVER_ERROR_MESSAGE;
  }

  if (
    error.message.includes("Server Components render") ||
    error.message.includes("digest")
  ) {
    return DASHBOARD_SERVER_ERROR_MESSAGE;
  }

  return error.message;
}

export default function DashboardPage() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [mySheets, setMySheets] = useState<ScanResult[]>([]);
  const [sheetGroups, setSheetGroups] = useState<AnswerSheetGroup[]>([]);
  const [isAdmin, setIsAdmin] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [dashboardError, setDashboardError] = useState<string | null>(null);
  const [loadingSheets, setLoadingSheets] = useState(false);
  const [deletingSheetId, setDeletingSheetId] = useState<number | null>(null);
  const [deletingGroupId, setDeletingGroupId] = useState<number | null>(null);
  const [sharingSheetId, setSharingSheetId] = useState<number | null>(null);
  const [sharingGroupId, setSharingGroupId] = useState<number | null>(null);
  const [hidingSheetId, setHidingSheetId] = useState<number | null>(null);
  const [hidingGroupId, setHidingGroupId] = useState<number | null>(null);
  const [hidingSharedBulk, setHidingSharedBulk] = useState(false);
  const [shareDialog, setShareDialog] = useState<{ title: string; url: string } | null>(null);
  const [groupEditor, setGroupEditor] = useState<{ mode: "create" | "edit"; group?: AnswerSheetGroup } | null>(null);
  const [groupName, setGroupName] = useState("");
  const [selectedGroupSheetIds, setSelectedGroupSheetIds] = useState<number[]>([]);
  const [expandedGroupIds, setExpandedGroupIds] = useState<number[]>([]);
  const [groupSheetSearch, setGroupSheetSearch] = useState("");
  const [savingGroup, setSavingGroup] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [purposeFilter, setPurposeFilter] = useState<PurposeFilter>("all");
  const [offlineMode, setOfflineMode] = useState(false);

  const groupedSheetIds = useMemo(() => {
    const ids = new Set<number>();
    sheetGroups.forEach((group) => {
      (group.sheets ?? []).forEach((sheet) => {
        if (sheet.id !== undefined) {
          ids.add(sheet.id);
        }
      });
    });
    return ids;
  }, [sheetGroups]);

  const filteredSheets = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();

    return mySheets.filter((sheet) => {
      const isSharedMine = Boolean(sheet.isShared && !sheet.importedFromShare);
      const isHiddenShared = Boolean(isSharedMine && sheet.sharedHidden);

      if (statusFilter !== "sharedHidden" && isHiddenShared) {
        return false;
      }

      if (statusFilter !== "sharedHidden" && sheet.id !== undefined && groupedSheetIds.has(sheet.id)) {
        return false;
      }

      const bucket = getBucket(sheet);
      const purpose = sheet.purpose ?? "workbook";
      const bucketLabel =
        bucket === "active"
          ? "풀고있는 문제 진행중"
          : bucket === "wrong"
            ? "오답 남은 문제 다시풀기"
            : bucket === "done"
              ? "푼 문제 완료"
              : "아직 안푼 문제 대기";
      const searchableText = [
        sheet.title,
        sheet.pageLabel,
        getPurposeLabel(purpose),
        purpose,
        bucketLabel,
        sheet.isShared ? "내가 공유한 정답지 공유중 QR 링크" : "",
        isHiddenShared ? "숨긴 공유 정답지" : "",
        sheet.importedFromShare ? "공유 받은 정답지 가져온 답지 공유불가" : "",
        `${sheet.answers.length}문항`,
        ...(sheet.warnings ?? []),
      ]
        .join(" ")
        .toLowerCase();

      const matchesSearch = query === "" || searchableText.includes(query);
      const matchesStatus =
        statusFilter === "all" ||
        (statusFilter === "sharedMine" && isSharedMine) ||
        (statusFilter === "sharedReceived" && Boolean(sheet.importedFromShare)) ||
        (statusFilter === "sharedHidden" && isHiddenShared) ||
        (statusFilter !== "sharedMine" &&
          statusFilter !== "sharedReceived" &&
          statusFilter !== "sharedHidden" &&
          !sheet.importedFromShare &&
          bucket === statusFilter);
      const matchesPurpose = purposeFilter === "all" || purpose === purposeFilter;

      return matchesSearch && matchesStatus && matchesPurpose;
    });
  }, [mySheets, purposeFilter, searchQuery, statusFilter, groupedSheetIds]);

  const filteredSheetIdSet = useMemo(() => new Set(filteredSheets.map((sheet) => sheet.id).filter(Boolean)), [filteredSheets]);

  const filteredGroups = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return sheetGroups.filter((group) => {
      const groupSheets = group.sheets ?? [];
      const isSharedMine = Boolean(group.isShared && !group.importedFromShare);
      const isHiddenShared = Boolean(isSharedMine && group.sharedHidden);
      if (statusFilter !== "sharedHidden" && isHiddenShared) {
        return false;
      }
      const purposeMatch =
        purposeFilter === "all" || groupSheets.some((sheet) => (sheet.purpose ?? "workbook") === purposeFilter);
      const statusMatch =
        statusFilter === "all" ||
        (statusFilter === "sharedMine" && isSharedMine) ||
        (statusFilter === "sharedReceived" && Boolean(group.importedFromShare)) ||
        (statusFilter === "sharedHidden" && isHiddenShared) ||
        (statusFilter !== "sharedMine" &&
          statusFilter !== "sharedReceived" &&
          statusFilter !== "sharedHidden" &&
          groupSheets.some((sheet) => !sheet.importedFromShare && getBucket(sheet) === statusFilter));
      const searchableText = [
        group.name,
        group.isShared ? "공유중 그룹 QR 링크" : "",
        isHiddenShared ? "숨긴 공유 그룹" : "",
        group.importedFromShare ? "공유 받은 그룹" : "",
        ...groupSheets.flatMap((sheet) => [sheet.title, sheet.pageLabel, getPurposeLabel(sheet.purpose)]),
      ]
        .join(" ")
        .toLowerCase();
      const queryMatch =
        query === "" ||
        searchableText.includes(query) ||
        groupSheets.some((sheet) => sheet.id !== undefined && filteredSheetIdSet.has(sheet.id));

      return purposeMatch && statusMatch && queryMatch;
    });
  }, [filteredSheetIdSet, purposeFilter, searchQuery, sheetGroups, statusFilter]);

  const groupSheetCandidates = useMemo(() => {
    const query = groupSheetSearch.trim().toLowerCase();
    if (!query) return mySheets;

    return mySheets.filter((sheet) => {
      const purpose = sheet.purpose ?? "workbook";
      const searchableText = [
        sheet.title,
        sheet.pageLabel,
        getPurposeLabel(purpose),
        purpose,
        `${sheet.answers.length}문항`,
        sheet.isShared ? "공유중 내가 공유한 정답지" : "",
        sheet.importedFromShare ? "공유받음 공유 받은 정답지" : "",
        ...(sheet.warnings ?? []),
      ]
        .join(" ")
        .toLowerCase();

      return searchableText.includes(query);
    });
  }, [groupSheetSearch, mySheets]);

  const visibleGroupSheetIds = useMemo(
    () => groupSheetCandidates.map((sheet) => sheet.id).filter((id): id is number => id !== undefined),
    [groupSheetCandidates],
  );
  const allVisibleGroupSheetsSelected =
    visibleGroupSheetIds.length > 0 && visibleGroupSheetIds.every((id) => selectedGroupSheetIds.includes(id));
  const sharedSheetsToHide = useMemo(
    () =>
      mySheets.filter(
        (sheet) =>
          sheet.id !== undefined &&
          sheet.isShared &&
          !sheet.importedFromShare &&
          !sheet.sharedHidden,
      ),
    [mySheets],
  );
  const sharedGroupsToHide = useMemo(
    () =>
      sheetGroups.filter(
        (group) =>
          group.isShared &&
          !group.importedFromShare &&
          !group.sharedHidden,
      ),
    [sheetGroups],
  );
  const sharedItemHideCount = sharedSheetsToHide.length + sharedGroupsToHide.length;
  const sharedHiddenItemCount = useMemo(
    () =>
      mySheets.filter((sheet) => sheet.isShared && !sheet.importedFromShare && sheet.sharedHidden).length +
      sheetGroups.filter((group) => group.isShared && !group.importedFromShare && group.sharedHidden).length,
    [mySheets, sheetGroups],
  );
  const sharedHideTargetCount = sharedItemHideCount + sharedHiddenItemCount;
  const allSharedItemsHidden = sharedHideTargetCount > 0 && sharedItemHideCount === 0;

  const loadUserSheets = useCallback(async (uid: string, useCache = true) => {
    let hydratedFromCache = false;

    if (useCache && typeof window !== "undefined") {
      try {
        const cachedSheets = getOfflineSheets<ScanResult>(uid);
        const cachedGroups = getOfflineGroups<AnswerSheetGroup>(uid);
        if (cachedSheets.length > 0 || cachedGroups.length > 0) {
          setMySheets(cachedSheets);
          setSheetGroups(cachedGroups);
          hydratedFromCache = true;
        }
      } catch (error) {
        console.error(error);
      }
    }

    setLoadingSheets(!hydratedFromCache);
    try {
      const data = await getUserSheets(uid);
      const sheets = data as ScanResult[];
      setMySheets(sheets);
      setOfflineMode(false);
      if (typeof window !== "undefined") {
        persistSheetCache(uid, sheets);
      }
    } catch (e) {
      console.error(e);
      const cachedSheets = getOfflineSheets<ScanResult>(uid);
      if (cachedSheets.length > 0) {
        setMySheets(cachedSheets);
        setOfflineMode(true);
      }
    } finally {
      setLoadingSheets(false);
    }
  }, []);

  const loadUserGroups = useCallback(async (uid: string) => {
    try {
      const data = await getUserSheetGroups(uid);
      const groups = data as AnswerSheetGroup[];
      setSheetGroups(groups);
      saveOfflineGroups(uid, groups);
      setExpandedGroupIds((current) => {
        const groupIds = new Set(groups.map((group) => group.id));
        return current.filter((id) => groupIds.has(id));
      });
    } catch (error) {
      console.error(error);
    }
  }, []);

  const refreshDashboardQuietly = useCallback(async (currentUser: User, showSkeleton = false) => {
    if (showSkeleton) {
      setLoadingSheets(true);
    }

    try {
      const data = await getDashboardBootstrap(currentUser.uid, currentUser.email);
      const sheets = data.sheets as ScanResult[];
      const groups = data.groups as AnswerSheetGroup[];
      setMySheets(sheets);
      setSheetGroups(groups);
      setProfile(data.profile as UserProfile);
      setIsAdmin(Boolean(data.isAdmin));
      setOfflineMode(false);
      setDashboardError(null);
      setExpandedGroupIds((current) => {
        const groupIds = new Set(groups.map((group) => group.id));
        return current.filter((id) => groupIds.has(id));
      });
      if (typeof window !== "undefined") {
        persistSheetCache(currentUser.uid, sheets);
        saveOfflineGroups(currentUser.uid, groups);
        saveOfflineProfile(currentUser.uid, data.profile as UserProfile);
      }
    } catch (error) {
      console.error(error);
      const cachedSheets = getOfflineSheets<ScanResult>(currentUser.uid);
      const cachedGroups = getOfflineGroups<AnswerSheetGroup>(currentUser.uid);
      const cachedProfile = getOfflineProfile<UserProfile>(currentUser.uid);
      if (cachedSheets.length > 0 || cachedGroups.length > 0) {
        setMySheets(cachedSheets);
        setSheetGroups(cachedGroups);
        setProfile(cachedProfile);
        setDashboardError(null);
        setOfflineMode(true);
      } else {
        setDashboardError(getDashboardErrorMessage(error));
        setProfile(null);
      }
      setIsAdmin(false);
    } finally {
      setLoadingSheets(false);
    }
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      if (!currentUser) {
        setIsAdmin(false);
        setProfile(null);
        setDashboardError(null);
        router.push("/login");
      } else {
        setUser(currentUser);
        setLoading(false);
        let hydratedFromCache = false;
        if (typeof window !== "undefined") {
          try {
            const cachedSheets = getOfflineSheets<ScanResult>(currentUser.uid);
            const cachedGroups = getOfflineGroups<AnswerSheetGroup>(currentUser.uid);
            const cachedProfile = getOfflineProfile<UserProfile>(currentUser.uid);
            if (cachedSheets.length > 0 || cachedGroups.length > 0) {
              setMySheets(cachedSheets);
              setSheetGroups(cachedGroups);
              setProfile(cachedProfile);
              setOfflineMode(!navigator.onLine);
              hydratedFromCache = true;
            }
          } catch (error) {
            console.error(error);
          }
        }
        void refreshDashboardQuietly(currentUser, !hydratedFromCache);
      }
    });
    return () => unsubscribe();
  }, [refreshDashboardQuietly, router]);

  useEffect(() => {
    if (!user) return;
    const timer = window.setInterval(() => {
      void refreshDashboardQuietly(user, false);
    }, 60 * 1000);

    return () => window.clearInterval(timer);
  }, [refreshDashboardQuietly, user]);

  const handleDelete = async (sheetId: number, event: React.MouseEvent) => {
    event.stopPropagation();
    if (!Number.isFinite(sheetId)) {
      alert("삭제할 정답지 ID를 확인하지 못했습니다. 화면을 새로고침한 뒤 다시 시도해 주세요.");
      return;
    }
    if (!user || !confirm("정답지를 완전히 소거하시겠습니까? 관련된 사용자의 채점 진척 정보 또한 함께 일괄 삭제됩니다.")) return;
    setDeletingSheetId(sheetId);
    try {
      await deleteAnswerSheet(sheetId, user.uid);
      setMySheets((prev) => {
        const next = prev.filter((sheet) => sheet.id !== sheetId);
        persistSheetCache(user.uid, next);
        deleteOfflineSheet(user.uid, sheetId);
        return next;
      });
      setSheetGroups((prev) => {
        const nextGroups = updateGroupSheets(prev, (sheet) => (sheet.id === sheetId ? null : sheet));
        saveOfflineGroups(user.uid, nextGroups);
        return nextGroups;
      });
      void loadUserSheets(user.uid);
      void loadUserGroups(user.uid);
    } catch (e) {
      console.error(e);
      alert(e instanceof Error ? e.message : "삭제 과정에서 오류가 발생했습니다.");
    } finally {
      setDeletingSheetId(null);
    }
  };

  const openGroupEditor = (group?: AnswerSheetGroup) => {
    setGroupEditor(group ? { mode: "edit", group } : { mode: "create" });
    setGroupName(group?.name ?? "");
    setSelectedGroupSheetIds((group?.sheets ?? []).map((sheet) => sheet.id).filter((id): id is number => id !== undefined));
    setGroupSheetSearch("");
  };

  const closeGroupEditor = () => {
    setGroupEditor(null);
    setGroupSheetSearch("");
  };

  const toggleGroupSheet = (sheetId: number) => {
    setSelectedGroupSheetIds((prev) =>
      prev.includes(sheetId) ? prev.filter((id) => id !== sheetId) : [...prev, sheetId],
    );
  };

  const toggleVisibleGroupSheets = () => {
    if (visibleGroupSheetIds.length === 0) return;

    setSelectedGroupSheetIds((prev) => {
      const visibleSet = new Set(visibleGroupSheetIds);
      const allVisibleSelected = visibleGroupSheetIds.every((id) => prev.includes(id));
      if (allVisibleSelected) {
        return prev.filter((id) => !visibleSet.has(id));
      }
      return Array.from(new Set([...prev, ...visibleGroupSheetIds]));
    });
  };

  const toggleGroupDetail = (groupId: number, event: React.MouseEvent) => {
    event.stopPropagation();
    setExpandedGroupIds((current) =>
      current.includes(groupId) ? current.filter((id) => id !== groupId) : [...current, groupId],
    );
  };

  const handleSaveGroup = async () => {
    if (!user || savingGroup) return;
    setSavingGroup(true);
    try {
      if (groupEditor?.mode === "edit" && groupEditor.group) {
        await updateAnswerSheetGroup(groupEditor.group.id, user.uid, groupName, selectedGroupSheetIds);
      } else {
        await createAnswerSheetGroup(user.uid, groupName, selectedGroupSheetIds);
      }
      await loadUserGroups(user.uid);
      setGroupEditor(null);
      setGroupName("");
      setSelectedGroupSheetIds([]);
      setGroupSheetSearch("");
    } catch (error) {
      console.error(error);
      alert(error instanceof Error ? error.message : "그룹 저장 중 오류가 발생했습니다.");
    } finally {
      setSavingGroup(false);
    }
  };

  const handleDeleteGroup = async (group: AnswerSheetGroup, event: React.MouseEvent) => {
    event.stopPropagation();
    if (!user || !confirm(`"${group.name}" 그룹을 삭제할까요? 정답지는 삭제되지 않습니다.`)) return;
    setDeletingGroupId(group.id);
    try {
      await deleteAnswerSheetGroup(group.id, user.uid);
      setSheetGroups((prev) => {
        const nextGroups = prev.filter((item) => item.id !== group.id);
        saveOfflineGroups(user.uid, nextGroups);
        return nextGroups;
      });
    } catch (error) {
      console.error(error);
      alert(error instanceof Error ? error.message : "그룹 삭제 중 오류가 발생했습니다.");
    } finally {
      setDeletingGroupId(null);
    }
  };

  const handleShareGroup = async (group: AnswerSheetGroup, event: React.MouseEvent) => {
    event.stopPropagation();
    if (!user || sharingGroupId) return;

    if (group.importedFromShare) {
      alert("공유에서 가져온 그룹은 다시 공유할 수 없습니다.");
      return;
    }

    if (group.isShared) {
      if (!confirm("이 그룹 공유를 해제할까요?")) return;
      setSharingGroupId(group.id);
      try {
        await unshareAnswerSheetGroup(group.id, user.uid);
        setSheetGroups((prev) => {
          const nextGroups = prev.map((item) =>
            item.id === group.id ? { ...item, isShared: false, shareToken: null, sharedHidden: false } : item,
          );
          saveOfflineGroups(user.uid, nextGroups);
          return nextGroups;
        });
      } catch (error) {
        console.error(error);
        alert(error instanceof Error ? error.message : "그룹 공유 해제 중 오류가 발생했습니다.");
      } finally {
        setSharingGroupId(null);
      }
      return;
    }

    setSharingGroupId(group.id);
    try {
      const result = await shareAnswerSheetGroup(group.id, user.uid);
      const shareToken = String(result.shareToken);
      const shareUrl = `${window.location.origin}/shared/group/${shareToken}`;
      setSheetGroups((prev) => {
        const nextGroups = prev.map((item) =>
          item.id === group.id ? { ...item, isShared: true, shareToken, sharedHidden: false } : item,
        );
        saveOfflineGroups(user.uid, nextGroups);
        return nextGroups;
      });
      await navigator.clipboard?.writeText(shareUrl);
      setShareDialog({ title: group.name, url: shareUrl });
    } catch (error) {
      console.error(error);
      alert(error instanceof Error ? error.message : "그룹 공유 처리 중 오류가 발생했습니다.");
    } finally {
      setSharingGroupId(null);
    }
  };

  const handleOpenGroupQr = (group: AnswerSheetGroup, event: React.MouseEvent) => {
    event.stopPropagation();
    if (!group.shareToken) return;
    setShareDialog({ title: group.name, url: `${window.location.origin}/shared/group/${group.shareToken}` });
  };

  const handleOpenSheetQr = (sheet: ScanResult, event: React.MouseEvent) => {
    event.stopPropagation();
    if (!sheet.shareToken) {
      alert("공유 링크를 찾지 못했습니다. 공유를 해제한 뒤 다시 공유해 주세요.");
      return;
    }
    setShareDialog({ title: sheet.title, url: `${window.location.origin}/shared/${sheet.shareToken}` });
  };

  const handleToggleSheetHidden = async (sheet: ScanResult) => {
    if (!user || !sheet.id || hidingSheetId) return;
    if (!sheet.isShared || sheet.importedFromShare) return;

    const nextHidden = !sheet.sharedHidden;
    setHidingSheetId(sheet.id);
    try {
      await setAnswerSheetSharedHidden(sheet.id, user.uid, nextHidden);
      setMySheets((prev) => {
        const next = prev.map((item) => (item.id === sheet.id ? { ...item, sharedHidden: nextHidden } : item));
        persistSheetCache(user.uid, next);
        return next;
      });
      setSheetGroups((prev) => {
        const nextGroups = updateGroupSheets(prev, (item) =>
          item.id === sheet.id ? { ...item, sharedHidden: nextHidden } : item,
        );
        saveOfflineGroups(user.uid, nextGroups);
        return nextGroups;
      });
    } catch (error) {
      console.error(error);
      alert(error instanceof Error ? error.message : "공유 정답지 숨김 처리 중 오류가 발생했습니다.");
    } finally {
      setHidingSheetId(null);
    }
  };

  const handleToggleGroupHidden = async (group: AnswerSheetGroup) => {
    if (!user || hidingGroupId) return;
    if (!group.isShared || group.importedFromShare) return;

    const nextHidden = !group.sharedHidden;
    setHidingGroupId(group.id);
    try {
      await setAnswerSheetGroupSharedHidden(group.id, user.uid, nextHidden);
      setSheetGroups((prev) => {
        const nextGroups = prev.map((item) =>
          item.id === group.id ? { ...item, sharedHidden: nextHidden } : item,
        );
        saveOfflineGroups(user.uid, nextGroups);
        return nextGroups;
      });
    } catch (error) {
      console.error(error);
      alert(error instanceof Error ? error.message : "공유 그룹 숨김 처리 중 오류가 발생했습니다.");
    } finally {
      setHidingGroupId(null);
    }
  };

  const handleHideSharedItems = async () => {
    if (!user || hidingSharedBulk || sharedItemHideCount === 0) return;

    setHidingSharedBulk(true);
    try {
      await Promise.all([
        ...sharedSheetsToHide.map((sheet) =>
          setAnswerSheetSharedHidden(sheet.id as number, user.uid, true),
        ),
        ...sharedGroupsToHide.map((group) =>
          setAnswerSheetGroupSharedHidden(group.id, user.uid, true),
        ),
      ]);

      setMySheets((prev) => {
        const hiddenSheetIds = new Set(sharedSheetsToHide.map((sheet) => sheet.id));
        const next = prev.map((sheet) =>
          hiddenSheetIds.has(sheet.id) ? { ...sheet, sharedHidden: true } : sheet,
        );
        persistSheetCache(user.uid, next);
        return next;
      });
      setSheetGroups((prev) => {
        const hiddenSheetIds = new Set(sharedSheetsToHide.map((sheet) => sheet.id));
        const hiddenGroupIds = new Set(sharedGroupsToHide.map((group) => group.id));
        const nextGroups = prev.map((group) => ({
          ...group,
          sharedHidden: hiddenGroupIds.has(group.id) ? true : group.sharedHidden,
          sheets: (group.sheets ?? []).map((sheet) =>
            hiddenSheetIds.has(sheet.id) ? { ...sheet, sharedHidden: true } : sheet,
          ),
        }));
        saveOfflineGroups(user.uid, nextGroups);
        return nextGroups;
      });
      setStatusFilter("all");
    } catch (error) {
      console.error(error);
      alert(error instanceof Error ? error.message : "공유 정답지 숨김 처리 중 오류가 발생했습니다.");
    } finally {
      setHidingSharedBulk(false);
    }
  };

  const handleShare = async (sheet: ScanResult, event: React.MouseEvent) => {
    event.stopPropagation();
    if (!user || !sheet.id || sharingSheetId) return;
    if (sheet.importedFromShare) {
      alert("공유에서 가져온 정답지는 다시 공유할 수 없습니다.");
      return;
    }

    if (sheet.isShared) {
      if (!confirm("이 정답지 공유를 해제할까요?")) return;
      setSharingSheetId(sheet.id);
      try {
        await unshareAnswerSheet(sheet.id, user.uid);
        setMySheets((prev) => {
          const next = prev.map((item) =>
            item.id === sheet.id ? { ...item, isShared: false, shareToken: null, sharedHidden: false } : item,
          );
          persistSheetCache(user.uid, next);
          return next;
        });
        setSheetGroups((prev) => {
          const nextGroups = updateGroupSheets(prev, (item) =>
            item.id === sheet.id ? { ...item, isShared: false, shareToken: null, sharedHidden: false } : item,
          );
          saveOfflineGroups(user.uid, nextGroups);
          return nextGroups;
        });
      } catch (error) {
        console.error(error);
        alert(error instanceof Error ? error.message : "공유 해제 중 오류가 발생했습니다.");
      } finally {
        setSharingSheetId(null);
      }
      return;
    }

    setSharingSheetId(sheet.id);
    try {
      const result = await shareAnswerSheet(sheet.id, user.uid);
      const shareToken = String(result.shareToken);
      const shareUrl = `${window.location.origin}/shared/${shareToken}`;
      setMySheets((prev) => {
        const next = prev.map((item) =>
          item.id === sheet.id ? { ...item, isShared: true, shareToken, sharedHidden: false } : item,
        );
        persistSheetCache(user.uid, next);
        return next;
      });
      setSheetGroups((prev) => {
        const nextGroups = updateGroupSheets(prev, (item) =>
          item.id === sheet.id ? { ...item, isShared: true, shareToken, sharedHidden: false } : item,
        );
        saveOfflineGroups(user.uid, nextGroups);
        return nextGroups;
      });
      await navigator.clipboard?.writeText(shareUrl);
      setShareDialog({ title: sheet.title, url: shareUrl });
    } catch (error) {
      console.error(error);
      alert(error instanceof Error ? error.message : "공유 처리 중 오류가 발생했습니다.");
    } finally {
      setSharingSheetId(null);
    }
  };

  const handleLogout = async () => {
    if (confirm("로그아웃 하시겠습니까?")) {
      await signOut(auth);
      router.push("/login");
    }
  };

  const renderSheetRow = (sheet: ScanResult) => {
    const answeredCount = getAnsweredCount(sheet);
    const totalCount = sheet.answers.length;
    const hasResult = Boolean(sheet.isGraded);
    const progressRate = totalCount > 0 ? Math.round((answeredCount / totalCount) * 100) : 0;
    const correctCount = hasResult
      ? sheet.answers.filter((item) => {
          const userAnswer = String(sheet.userAnswers?.[item.number] ?? "").trim();
          return userAnswer !== "" && userAnswer === item.answer.trim();
        }).length
      : 0;
    const wrongCount = hasResult ? Math.max(0, answeredCount - correctCount) : 0;
    const correctBarRate = hasResult && totalCount > 0 ? Math.round((correctCount / totalCount) * 100) : 0;
    const wrongBarRate = hasResult && totalCount > 0 ? Math.round((wrongCount / totalCount) * 100) : 0;
    const accuracyRate = hasResult && answeredCount > 0 ? Math.round((correctCount / answeredCount) * 100) : 0;
    const unitProgress = (() => {
      const units = new Map<string, { name: string; total: number; answered: number; correct: number; wrong: number }>();

      sheet.answers.forEach((item) => {
        const cleanName = item.unitName?.trim();
        if (!cleanName) return;
        const key = `${item.unitIndex ?? units.size}:${cleanName}`;
        const current = units.get(key) ?? {
          name: cleanName,
          total: 0,
          answered: 0,
          correct: 0,
          wrong: 0,
        };
        const userAnswer = String(sheet.userAnswers?.[item.number] ?? sheet.userAnswers?.[String(item.number)] ?? "").trim();
        const isAnswered = userAnswer !== "";
        const isCorrect = hasResult && isAnswered && userAnswer === item.answer.trim();

        current.total += 1;
        if (isAnswered) {
          current.answered += 1;
        }
        if (hasResult && isCorrect) {
          current.correct += 1;
        } else if (hasResult && isAnswered) {
          current.wrong += 1;
        }
        units.set(key, current);
      });

      return Array.from(units.values());
    })();
    const visibleUnitProgress = unitProgress.slice(0, 2);

    return (
      <div
        key={sheet.id}
        onClick={() => router.push(`/grading/${sheet.id}?mode=${getRouteMode(sheet.purpose)}`)}
        className="group relative flex min-h-[238px] cursor-pointer flex-col justify-between overflow-hidden border border-[#dfe4dc] bg-[#fbfcfa] p-3 shadow-xs transition hover:-translate-y-0.5 hover:border-[#214832] hover:bg-white hover:shadow-md"
      >
        <span className="absolute inset-y-0 left-0 w-1.5 bg-[#214832]" aria-hidden="true" />
        {sheet.isShared && !sheet.importedFromShare && (
          <div className="absolute right-2 top-2 z-10 border border-[#214832] bg-[#eef6e9] px-2 py-1 text-[10px] font-black text-[#214832] shadow-sm">
            공유중
          </div>
        )}
        <div className="relative z-10 flex min-w-0 flex-1 flex-col justify-between gap-3 pl-2">
          <div className="min-w-0">
            <div className={`flex min-w-0 flex-wrap items-center gap-1.5 ${sheet.isShared && !sheet.importedFromShare ? "pr-14" : ""}`}>
              <span className="shrink-0 border border-[#cfd7cc] bg-[#f8fafc] px-1.5 py-0.5 text-[10px] font-black text-[#566158]">
                {getPurposeLabel(sheet.purpose)}
              </span>
              {sheet.importedFromShare && (
                <span className="shrink-0 border border-[#dfe4dc] bg-white px-1.5 py-0.5 text-[10px] font-black text-[#667067]">
                  가져온 답지
                </span>
              )}
            </div>
            <h3 className={`mt-3 line-clamp-3 min-h-[66px] text-lg font-black leading-[1.22] text-[#101612] group-hover:text-[#214832] ${sheet.isShared && !sheet.importedFromShare ? "pr-12" : ""}`}>
              {sheet.title}
            </h3>
            <p className="mt-2 line-clamp-1 text-[11px] font-semibold text-[#667067]">
              {sheet.pageLabel || "과목 미입력"} · {answeredCount}/{totalCount}문항
            </p>
            {sheet.isShared && !sheet.importedFromShare && (
              <p className="mt-1 text-[10px] font-black text-[#214832]">
                {sheet.sharedSolveCount ?? 0}명이 풀었어요 · 조회 {sheet.sharedViewCount ?? 0}
              </p>
            )}
          </div>

          <div className="flex min-w-0 flex-wrap items-center gap-1.5 border-t border-[#e6ebe4] pt-3">
            {sheet.isShared && !sheet.importedFromShare && (
              <label
                onClick={(event) => event.stopPropagation()}
                title={sheet.sharedHidden ? "다시 표시" : "숨기기"}
                className={`inline-flex h-9 shrink-0 items-center gap-1.5 border px-2 text-[11px] font-black transition ${
                  sheet.sharedHidden
                    ? "border-[#214832] bg-[#eef6e9] text-[#214832]"
                    : "border-[#cfd7cc] bg-white text-[#566158] hover:bg-[#f1f4ef]"
                } ${hidingSheetId === sheet.id ? "cursor-wait opacity-60" : "cursor-pointer"}`}
              >
                <input
                  type="checkbox"
                  checked={Boolean(sheet.sharedHidden)}
                  onChange={() => void handleToggleSheetHidden(sheet)}
                  disabled={hidingSheetId === sheet.id}
                  aria-label={sheet.sharedHidden ? `${sheet.title} 숨김 해제` : `${sheet.title} 숨김`}
                  className="h-4 w-4 accent-[#214832]"
                />
                {hidingSheetId === sheet.id && <Loader2 size={13} className="animate-spin" />}
                <span>{sheet.sharedHidden ? "숨김" : "숨기기"}</span>
              </label>
            )}
            {sheet.isShared && !sheet.importedFromShare && (
              <button
                type="button"
                onClick={(event) => handleOpenSheetQr(sheet, event)}
                disabled={!sheet.shareToken}
                aria-label={`${sheet.title} QR 보기`}
                title="QR"
                className="flex h-9 w-9 shrink-0 items-center justify-center border border-[#214832] bg-[#eef6e9] text-[#214832] hover:bg-[#dff3e2] cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
              >
                <QrCode size={16} />
              </button>
            )}
            <button
              type="button"
              onClick={(event) => void handleShare(sheet, event)}
              disabled={sharingSheetId === sheet.id || sheet.shareBlocked || sheet.importedFromShare}
              aria-label={
                sheet.importedFromShare
                  ? `${sheet.title} 공유 불가`
                  : sheet.isShared
                    ? `${sheet.title} 공유 해제`
                    : `${sheet.title} 공유`
              }
              title={sheet.importedFromShare ? "공유불가" : sheet.isShared ? "공유 해제" : "공유"}
              className="flex h-9 w-9 shrink-0 items-center justify-center border border-[#214832] bg-white text-[#214832] hover:bg-[#eef6e9] cursor-pointer disabled:cursor-wait disabled:opacity-50"
            >
              {sharingSheetId === sheet.id ? (
                <Loader2 size={16} className="animate-spin" />
              ) : sheet.importedFromShare ? (
                <X size={16} />
              ) : sheet.isShared ? (
                <Unlink size={16} />
              ) : (
                <Share2 size={16} />
              )}
            </button>
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                router.push(`/edit/${sheet.id}`);
              }}
              aria-label={`${sheet.title} 수정`}
              title="수정"
              className="flex h-9 w-9 shrink-0 items-center justify-center border border-[#cfd7cc] bg-[#f8fafc] text-[#1e293b] hover:bg-white cursor-pointer"
            >
              <Pencil size={16} />
            </button>
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                if (sheet.id !== undefined) {
                  void handleDelete(sheet.id, event);
                }
              }}
              aria-label={`${sheet.title} 삭제`}
              title="삭제"
              disabled={deletingSheetId === sheet.id}
              className="flex h-9 w-9 shrink-0 items-center justify-center text-[#a8201a] hover:bg-red-50 cursor-pointer disabled:cursor-wait disabled:opacity-50"
            >
              {deletingSheetId === sheet.id ? <Loader2 size={16} className="animate-spin" /> : <Trash2 size={16} />}
            </button>
          </div>
        </div>

        <div className="relative z-10 mt-3 grid w-full grid-cols-[minmax(0,1fr)_56px] items-center gap-2 pl-2 sm:grid-cols-[minmax(0,1fr)_76px]">
          <div className="flex h-2 overflow-hidden bg-[#e5e9e2]">
            {hasResult ? (
              <>
                <div className="h-full bg-[#214832]" style={{ width: `${correctBarRate}%` }} />
                <div className="h-full bg-[#c24132]" style={{ width: `${wrongBarRate}%` }} />
              </>
            ) : (
              <div className="h-full bg-[#214832]" style={{ width: `${progressRate}%` }} />
            )}
          </div>
          <div className="text-right leading-none">
            {hasResult ? (
              <>
                <p className="text-sm font-black text-[#214832] sm:text-xs">
                  <span className="hidden sm:inline">정답률 </span>
                  {accuracyRate}%
                </p>
                <p className="mt-1 text-[11px] font-black text-[#c24132]">오답 {wrongCount}</p>
              </>
            ) : (
              <p className="text-sm font-black text-[#214832] sm:text-xs">
                <span className="hidden sm:inline">진행률 </span>
                {progressRate}%
              </p>
            )}
          </div>
        </div>

        {unitProgress.length > 0 && (
          <div className="relative z-10 mt-3 grid gap-2 border-t border-[#edf0ec] pl-2 pt-3">
            {visibleUnitProgress.map((unit, index) => {
              const unitCorrectRate = unit.total > 0 ? Math.round((unit.correct / unit.total) * 100) : 0;
              const unitWrongRate = unit.total > 0 ? Math.round((unit.wrong / unit.total) * 100) : 0;
              const unitAccuracyRate = unit.answered > 0 ? Math.round((unit.correct / unit.answered) * 100) : 0;
              const unitProgressRate = unit.total > 0 ? Math.round((unit.answered / unit.total) * 100) : 0;

              return (
                <div
                  key={`${sheet.id ?? sheet.title}-${unit.name}-${index}`}
                  className="grid grid-cols-[minmax(0,1fr)_64px] items-center gap-2"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="shrink-0 text-[11px] font-black text-[#214832]">{index + 1}.</span>
                      <span className="truncate text-[11px] font-black text-[#17201b]">{unit.name}</span>
                      <span className="shrink-0 text-[10px] font-bold text-[#667067]">
                        {unit.answered}/{unit.total}
                      </span>
                    </div>
                    <div className="mt-1 flex h-2 overflow-hidden rounded-full bg-[#e5e9e2]">
                      {hasResult ? (
                        <>
                          <div className="h-full bg-[#214832]" style={{ width: `${unitCorrectRate}%` }} />
                          <div className="h-full bg-[#c24132]" style={{ width: `${unitWrongRate}%` }} />
                        </>
                      ) : (
                        <div className="h-full bg-[#214832]" style={{ width: `${unitProgressRate}%` }} />
                      )}
                    </div>
                  </div>
                  <div className="text-right">
                    <p className="text-[12px] font-black text-[#214832]">
                      {hasResult ? `${unitAccuracyRate}%` : `${unitProgressRate}%`}
                    </p>
                    {hasResult && unit.wrong > 0 && <p className="text-[10px] font-black text-[#c24132]">오답 {unit.wrong}</p>}
                  </div>
                </div>
              );
            })}
            {unitProgress.length > visibleUnitProgress.length && (
              <p className="text-[10px] font-black text-[#667067]">
                +{unitProgress.length - visibleUnitProgress.length}개 단원 더
              </p>
            )}
          </div>
        )}
      </div>
    );
  };

  const renderGroupRow = (group: AnswerSheetGroup) => {
    const isExpanded = expandedGroupIds.includes(group.id);
    const groupSheets = group.sheets ?? [];
    const canShare = !group.importedFromShare && !groupSheets.some((sheet) => sheet.importedFromShare);
    const visibleGroupSheets =
      statusFilter === "sharedHidden"
        ? groupSheets
        : groupSheets.filter((sheet) => !(sheet.isShared && !sheet.importedFromShare && sheet.sharedHidden));
    const hiddenGroupSheetCount = groupSheets.length - visibleGroupSheets.length;

    return (
      <div key={`group-${group.id}`} className="border border-[#dfe4dc] bg-white p-3 shadow-xs">
        <div className="grid min-w-0 gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-3">
          <div className="min-w-0">
            <div className="flex min-w-0 items-start justify-between gap-2 sm:gap-3">
              <div className="min-w-0">
                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                  <h4 className="truncate text-sm font-black text-[#101612]">{group.name}</h4>
                  <span className="shrink-0 border border-[#214832] bg-[#eef6e9] px-1.5 py-0.5 text-[10px] font-black text-[#214832]">
                    그룹
                  </span>
                  <span className="shrink-0 border border-[#cfd7cc] bg-[#f8fafc] px-1.5 py-0.5 text-[10px] font-black text-[#566158]">
                    {groupSheets.length}개
                  </span>
                  {group.importedFromShare && (
                    <span className="shrink-0 border border-[#dfe4dc] bg-white px-1.5 py-0.5 text-[10px] font-black text-[#667067]">
                      공유 받은 그룹
                    </span>
                  )}
                </div>
                <p className="mt-1 truncate text-[11px] font-semibold text-[#667067]">
                  {groupSheets.length > 0
                    ? hiddenGroupSheetCount > 0
                      ? `포함된 정답지 ${hiddenGroupSheetCount}개 숨김`
                      : "포함된 정답지는 자세히에서 확인"
                    : "정답지 없음"}
                </p>
              </div>
              {group.isShared && (
                <span className="shrink-0 border border-[#214832] bg-[#eef6e9] px-2 py-1 text-[10px] font-black text-[#214832]">
                  공유중
                </span>
              )}
            </div>
          </div>

          <div className="flex min-w-0 shrink-0 flex-wrap items-center justify-end gap-1.5">
            <button
              type="button"
              onClick={(event) => toggleGroupDetail(group.id, event)}
              aria-label={`${group.name} 상세 보기`}
              title={isExpanded ? "접기" : "자세히"}
              className="h-10 border border-[#214832] bg-white px-2.5 text-[11px] font-black text-[#214832] hover:bg-[#eef6e9] cursor-pointer md:h-8"
            >
              {isExpanded ? "접기" : "자세히"}
            </button>
            {group.isShared ? (
              <>
                {!group.importedFromShare && (
                  <label
                    onClick={(event) => event.stopPropagation()}
                    title={group.sharedHidden ? "다시 표시" : "숨기기"}
                    className={`inline-flex h-10 items-center gap-1.5 border px-2 text-[11px] font-black transition md:h-8 ${
                      group.sharedHidden
                        ? "border-[#214832] bg-[#eef6e9] text-[#214832]"
                        : "border-[#cfd7cc] bg-white text-[#566158] hover:bg-[#f1f4ef]"
                    } ${hidingGroupId === group.id ? "cursor-wait opacity-60" : "cursor-pointer"}`}
                  >
                    <input
                      type="checkbox"
                      checked={Boolean(group.sharedHidden)}
                      onChange={() => void handleToggleGroupHidden(group)}
                      disabled={hidingGroupId === group.id}
                      aria-label={group.sharedHidden ? `${group.name} 숨김 해제` : `${group.name} 숨김`}
                      className="h-4 w-4 accent-[#214832]"
                    />
                    {hidingGroupId === group.id && <Loader2 size={13} className="animate-spin" />}
                    <span>{group.sharedHidden ? "숨김" : "숨기기"}</span>
                  </label>
                )}
                <button
                  type="button"
                  onClick={(event) => handleOpenGroupQr(group, event)}
                  aria-label={`${group.name} QR 보기`}
                  title="QR"
                  className="flex h-10 w-10 items-center justify-center border border-[#214832] bg-[#eef6e9] text-[#214832] hover:bg-[#dff3e2] cursor-pointer md:h-8 md:w-8"
                >
                  <QrCode size={16} />
                </button>
                <button
                  type="button"
                  onClick={(event) => void handleShareGroup(group, event)}
                  disabled={sharingGroupId === group.id}
                  aria-label={`${group.name} 공유 해제`}
                  title="공유 해제"
                  className="flex h-10 w-10 items-center justify-center border border-[#214832] bg-white text-[#214832] hover:bg-[#eef6e9] cursor-pointer disabled:cursor-wait disabled:opacity-50 md:h-8 md:w-8"
                >
                  {sharingGroupId === group.id ? <Loader2 size={16} className="animate-spin" /> : <Unlink size={16} />}
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={(event) => void handleShareGroup(group, event)}
                disabled={sharingGroupId === group.id || !canShare || group.shareBlocked}
                aria-label={canShare ? `${group.name} 공유` : `${group.name} 공유 불가`}
                title={canShare ? "공유" : "공유불가"}
                className="flex h-10 w-10 items-center justify-center border border-[#214832] bg-white text-[#214832] hover:bg-[#eef6e9] cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 md:h-8 md:w-8"
              >
                {sharingGroupId === group.id ? <Loader2 size={16} className="animate-spin" /> : canShare ? <Share2 size={16} /> : <X size={16} />}
              </button>
            )}
            <button
              type="button"
              onClick={() => openGroupEditor(group)}
              aria-label={`${group.name} 수정`}
              title="수정"
              className="flex h-10 w-10 items-center justify-center border border-[#cfd7cc] bg-[#f8fafc] text-[#1e293b] hover:bg-white cursor-pointer md:h-8 md:w-8"
            >
              <Pencil size={16} />
            </button>
            <button
              type="button"
              onClick={(event) => void handleDeleteGroup(group, event)}
              disabled={deletingGroupId === group.id}
              aria-label={`${group.name} 삭제`}
              title="삭제"
              className="flex h-10 w-10 items-center justify-center text-[#a8201a] hover:bg-red-50 cursor-pointer disabled:cursor-wait disabled:opacity-50 md:h-8 md:w-8"
            >
              {deletingGroupId === group.id ? <Loader2 size={16} className="animate-spin" /> : <Trash2 size={16} />}
            </button>
          </div>
        </div>

        {isExpanded && (
          <div className="mt-3 border-t border-[#edf0ec] pt-3">
            {visibleGroupSheets.length === 0 ? (
              <p className="text-xs font-bold text-[#8a948c]">
                {groupSheets.length > 0 ? "표시할 정답지가 없습니다." : "그룹에 포함된 정답지가 없습니다."}
              </p>
            ) : (
              <div className="grid gap-2">
                {visibleGroupSheets.map((sheet) => renderSheetRow(sheet))}
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  if (loading) {
    return <BidapSkeleton variant="dashboard" rows={4} fullScreen />;
  }

  return (
      <main className="min-h-screen overflow-x-hidden bg-[#f7f8f4] text-[#17201b]">
        <header className="sticky top-0 z-20 border-b border-[#e9ece9] bg-white">
        <div className="mx-auto flex max-w-[1400px] flex-nowrap items-center justify-between gap-2 px-3 py-3 sm:gap-3 sm:px-7 lg:h-[70px] lg:py-0">
          <div className="flex min-w-0 items-center gap-2 lg:gap-3">
            <span className="hidden h-[38px] w-[38px] shrink-0 items-center justify-center rounded-[10px] bg-[#214832] text-[22px] font-extrabold leading-none text-white lg:flex">B</span>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/icon.svg" alt="비답" className="h-8 w-8 shrink-0 lg:hidden" />
            <span className="truncate text-base font-black tracking-[-0.5px] text-[#1f2a23] sm:text-lg lg:text-[21px]">비답 대시보드</span>
            <span className="hidden rounded-full bg-[#e4efe6] px-2.5 py-1 text-[10px] font-bold tracking-[0.5px] text-[#3a7a52] sm:inline lg:text-[11px]">BIDAP DASHBOARD</span>
          </div>
          <div className="flex min-w-fit shrink-0 flex-nowrap items-center gap-1 text-[11px] sm:gap-2.5 sm:text-xs lg:text-[13px]">
            <span className="hidden items-center gap-2 sm:flex">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#e4efe6] text-[12px] font-extrabold text-[#2d6a46]">
                {(profile?.nickname || user?.email || (user?.isAnonymous ? "익" : "체")).trim().charAt(0).toUpperCase()}
              </span>
              <span className="max-w-[200px] truncate font-semibold text-[#5a675d]">
                {profile?.nickname || user?.email || (user?.isAnonymous ? "익명 사용자" : "체험 모드 회원")}
              </span>
            </span>
            <button
              type="button"
              onClick={() => router.push("/mypage")}
              className="h-10 whitespace-nowrap rounded-full border-[1.5px] border-[#cfd8d0] bg-transparent px-3 font-semibold text-[#36443b] transition hover:border-[#2d6a46] hover:bg-[#eef3ef] sm:h-auto sm:px-4 sm:py-2"
            >
              내 정보
            </button>
            {isAdmin && (
              <button
                type="button"
                onClick={() => router.push("/admin")}
                className="h-10 whitespace-nowrap rounded-full border-[1.5px] border-[#2d6a46] bg-[#e4efe6] px-3 font-bold text-[#2d6a46] transition hover:bg-[#dbe9de] sm:h-auto sm:px-4 sm:py-2"
              >
                관리자
              </button>
            )}
            <button
              onClick={handleLogout}
              className="h-10 whitespace-nowrap rounded-full border-[1.5px] border-[#cfd8d0] bg-transparent px-3 font-semibold text-[#36443b] transition hover:border-red-300 hover:bg-red-50 hover:text-red-600 cursor-pointer sm:h-auto sm:px-4 sm:py-2"
            >
              로그아웃
            </button>
          </div>
        </div>
      </header>

      <section className="mx-auto max-w-[1400px] px-0 py-3 sm:px-7 sm:py-6">
        {offlineMode && (
          <div className="mx-3 mb-3 border border-[#bdd8c2] bg-[#eef6e9] px-4 py-3 text-sm font-bold leading-6 text-[#214832] sm:mx-0">
            오프라인 저장본으로 보고 있습니다. 답지 풀이는 이 기기에 저장되고, 인터넷이 연결되면 서버와 다시 동기화됩니다.
          </div>
        )}
        {dashboardError && (
          <div className="mx-3 mb-3 border border-red-200 bg-red-50 px-4 py-3 text-sm font-bold leading-6 text-red-700 sm:mx-0">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <span>{dashboardError}</span>
              {user && (
                <button
                  type="button"
                  onClick={() => void refreshDashboardQuietly(user, true)}
                  className="h-10 border border-red-300 bg-white px-3 text-xs font-black text-red-700 transition hover:bg-red-100"
                >
                  다시 시도
                </button>
              )}
            </div>
          </div>
        )}
        <div className="lg:flex lg:items-start lg:gap-7">

          {/* 데스크톱 좌측 사이드바 */}
          <aside className="hidden w-[248px] shrink-0 flex-col rounded-2xl border border-[#e9ece9] bg-white p-[18px] lg:flex">
            <nav className="flex flex-col gap-1">
              <button
                onClick={() => router.push("/create-ocr")}
                className="flex items-center gap-3 rounded-xl bg-[#eef4ef] px-3.5 py-3 text-[15px] font-bold text-[#2d6a46]"
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"></path><circle cx="12" cy="13" r="4"></circle></svg>
                OCR 촬영 스캔
              </button>
              <button
                onClick={() => router.push("/create-manual")}
                className="flex items-center gap-3 rounded-xl bg-transparent px-3.5 py-3 text-[15px] font-semibold text-[#57645a] transition hover:bg-[#f3f5f3] hover:text-[#2d6a46]"
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9"></path><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"></path></svg>
                수동 OMR 기입
              </button>
              <button
                onClick={() => router.push("/shared")}
                className="flex items-center gap-3 rounded-xl bg-transparent px-3.5 py-3 text-[15px] font-semibold text-[#57645a] transition hover:bg-[#f3f5f3] hover:text-[#2d6a46]"
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="7"></circle><path d="m21 21-4.3-4.3"></path></svg>
                공유 답지 찾기
              </button>
              <button
                onClick={() => router.push("/progress")}
                className="flex items-center gap-3 rounded-xl bg-transparent px-3.5 py-3 text-[15px] font-semibold text-[#57645a] transition hover:bg-[#f3f5f3] hover:text-[#2d6a46]"
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 3v18h18"></path><rect x="7" y="11" width="3" height="6"></rect><rect x="13" y="7" width="3" height="10"></rect></svg>
                문제집별 현황
              </button>
              <button
                onClick={() => router.push("/rooms")}
                className="flex items-center gap-3 rounded-xl bg-transparent px-3.5 py-3 text-[15px] font-semibold text-[#57645a] transition hover:bg-[#f3f5f3] hover:text-[#2d6a46]"
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"></path><circle cx="9" cy="7" r="4"></circle><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13A4 4 0 0 1 16 11"></path></svg>
                스터디 방
              </button>
              <button
                onClick={() => router.push("/insights")}
                className="flex items-center gap-3 rounded-xl bg-transparent px-3.5 py-3 text-[15px] font-semibold text-[#57645a] transition hover:bg-[#f3f5f3] hover:text-[#2d6a46]"
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 3v18h18"></path><path d="M8 17V9"></path><path d="M13 17V5"></path><path d="M18 17v-6"></path></svg>
                학습 인사이트
              </button>
            </nav>
          </aside>

          {/* 콘텐츠 컬럼 */}
          <div className="min-w-0 flex-1 lg:flex lg:flex-col">

            {/* 데스크톱 환영 배너 */}
            <section className="relative mb-[26px] hidden overflow-hidden rounded-[20px] border border-[#e6ece6] bg-gradient-to-br from-[#f1f6f1] to-[#eef4ee] px-10 py-[38px] lg:order-1 lg:block">
              <div className="relative z-[2] max-w-[560px]">
                <h2 className="mb-3 text-[32px] font-extrabold tracking-[-0.6px] text-[#1f2a23]">안녕하세요!</h2>
                <p className="mb-[26px] text-base font-medium text-[#5d6a61]">오늘도 시험 대비를 효율적으로 시작해보세요.</p>
                <div className="flex flex-wrap gap-3.5">
                  <button
                    onClick={() => router.push("/create-ocr")}
                    className="inline-flex items-center gap-2.5 rounded-[13px] bg-[#2d6a46] px-6 py-3.5 text-base font-bold text-white transition hover:bg-[#25613f]"
                  >
                    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"></path><circle cx="12" cy="13" r="4"></circle></svg>
                    OCR 스캔 시작
                  </button>
                  <button
                    onClick={() => router.push("/create-manual")}
                    className="inline-flex items-center gap-2.5 rounded-[13px] border-[1.5px] border-[#c4d2c8] bg-white px-6 py-3.5 text-base font-bold text-[#2d6a46] transition hover:border-[#2d6a46] hover:bg-[#f3f8f4]"
                  >
                    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 5v14M5 12h14"></path></svg>
                    정답지 만들기
                  </button>
                </div>
              </div>
              <div className="pointer-events-none absolute right-[38px] top-1/2 z-[1] -translate-y-1/2">
                <svg width="360" height="220" viewBox="0 0 360 220" fill="none" xmlns="http://www.w3.org/2000/svg">
                  <defs>
                    <linearGradient id="bidapSheet" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#ffffff" />
                      <stop offset="100%" stopColor="#f2f8f4" />
                    </linearGradient>
                    <linearGradient id="bidapBubble" x1="0" y1="0" x2="1" y2="1">
                      <stop offset="0%" stopColor="#5aa178" />
                      <stop offset="100%" stopColor="#2d6a46" />
                    </linearGradient>
                    <linearGradient id="bidapBadge" x1="0" y1="0" x2="1" y2="1">
                      <stop offset="0%" stopColor="#3f8358" />
                      <stop offset="100%" stopColor="#214832" />
                    </linearGradient>
                    <filter id="bidapShadow" x="-30%" y="-30%" width="160%" height="160%">
                      <feDropShadow dx="0" dy="8" stdDeviation="10" floodColor="#1f4631" floodOpacity="0.16" />
                    </filter>
                    <filter id="bidapShadowSm" x="-50%" y="-50%" width="200%" height="200%">
                      <feDropShadow dx="0" dy="5" stdDeviation="6" floodColor="#1f4631" floodOpacity="0.22" />
                    </filter>
                  </defs>

                  {/* 배경 소프트 블롭 */}
                  <circle cx="116" cy="56" r="94" fill="#e3eee5" opacity="0.5" />
                  <circle cx="302" cy="174" r="62" fill="#dcecdf" opacity="0.5" />
                  <circle cx="320" cy="44" r="6" fill="#bcd9c6" />
                  <circle cx="40" cy="156" r="5" fill="#bcd9c6" />
                  <circle cx="332" cy="118" r="4" fill="#a9cdb6" />

                  {/* 뒤쪽 카드 (깊이감) */}
                  <g transform="rotate(8 256 120)">
                    <rect x="210" y="58" width="116" height="120" rx="16" fill="#eef5f0" stroke="#d7e7dc" strokeWidth="1.5" />
                    <rect x="226" y="78" width="58" height="9" rx="4.5" fill="#cfe3d6" />
                    <rect x="226" y="98" width="84" height="6" rx="3" fill="#e0ece4" />
                    <rect x="226" y="112" width="72" height="6" rx="3" fill="#e0ece4" />
                    <rect x="226" y="126" width="80" height="6" rx="3" fill="#e0ece4" />
                  </g>

                  {/* 메인 OMR 답안카드 */}
                  <g transform="rotate(-5 120 118)" filter="url(#bidapShadow)">
                    <rect x="44" y="36" width="150" height="166" rx="16" fill="url(#bidapSheet)" stroke="#e2efe6" strokeWidth="1.5" />
                    <rect x="62" y="54" width="62" height="12" rx="6" fill="url(#bidapBubble)" />
                    <rect x="62" y="74" width="98" height="6" rx="3" fill="#e4eee7" />
                    <g fill="none" stroke="#cfe0d3" strokeWidth="2">
                      <circle cx="74" cy="102" r="7" /><circle cx="102" cy="102" r="7" /><circle cx="130" cy="102" r="7" /><circle cx="158" cy="102" r="7" />
                      <circle cx="74" cy="126" r="7" /><circle cx="102" cy="126" r="7" /><circle cx="130" cy="126" r="7" /><circle cx="158" cy="126" r="7" />
                      <circle cx="74" cy="150" r="7" /><circle cx="102" cy="150" r="7" /><circle cx="130" cy="150" r="7" /><circle cx="158" cy="150" r="7" />
                      <circle cx="74" cy="174" r="7" /><circle cx="102" cy="174" r="7" /><circle cx="130" cy="174" r="7" /><circle cx="158" cy="174" r="7" />
                    </g>
                    <circle cx="102" cy="102" r="7" fill="url(#bidapBubble)" />
                    <circle cx="158" cy="126" r="7" fill="url(#bidapBubble)" />
                    <circle cx="74" cy="150" r="7" fill="url(#bidapBubble)" />
                    <circle cx="130" cy="174" r="7" fill="url(#bidapBubble)" />
                    <g fill="#dbe8df">
                      <rect x="50" y="99" width="5" height="6" rx="2" /><rect x="50" y="123" width="5" height="6" rx="2" /><rect x="50" y="147" width="5" height="6" rx="2" /><rect x="50" y="171" width="5" height="6" rx="2" />
                    </g>
                  </g>

                  {/* 채점 완료 뱃지 */}
                  <g filter="url(#bidapShadowSm)">
                    <circle cx="196" cy="62" r="22" fill="url(#bidapBadge)" />
                    <path d="M186 62.5 l6.5 6.5 L208 53.5" stroke="#ffffff" strokeWidth="3.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
                  </g>
                </svg>
              </div>
            </section>

            {/* 데스크톱 주요 기능 — 컴팩트 바로가기 (내 저장 정답지 아래로 배치) */}
            <div className="mt-8 hidden lg:order-3 lg:block">
              <h3 className="mb-3 text-[15px] font-extrabold tracking-[-0.2px] text-[#5a675d]">주요 기능 바로가기</h3>
              <div className="flex flex-wrap gap-2.5">
                {[
                  { title: "OCR 촬영 스캔", href: "/create-ocr", icon: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"></path><circle cx="12" cy="13" r="4"></circle></svg> },
                  { title: "수동 OMR 기입", href: "/create-manual", icon: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9"></path><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"></path></svg> },
                  { title: "공유 답지 찾기", href: "/shared", icon: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="7"></circle><path d="m21 21-4.3-4.3"></path></svg> },
                  { title: "문제집별 현황", href: "/progress", icon: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 3v18h18"></path><rect x="7" y="11" width="3" height="6"></rect><rect x="13" y="7" width="3" height="10"></rect></svg> },
                  { title: "스터디 방", href: "/rooms", icon: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"></path><circle cx="9" cy="7" r="4"></circle><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13A4 4 0 0 1 16 11"></path></svg> },
                  { title: "학습 인사이트", href: "/insights", icon: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 3v18h18"></path><path d="M8 17V9"></path><path d="M13 17V5"></path><path d="M18 17v-6"></path></svg> },
                ].map((chip) => (
                  <button
                    key={chip.href}
                    onClick={() => router.push(chip.href)}
                    className="inline-flex items-center gap-2 rounded-full border border-[#e3e8e3] bg-white px-4 py-2.5 text-sm font-bold text-[#36443b] transition hover:border-[#c4d2c8] hover:bg-[#f3f8f4] hover:text-[#2d6a46]"
                  >
                    <span className="text-[#2d6a46]">{chip.icon}</span>
                    {chip.title}
                  </button>
                ))}
              </div>
            </div>

            {/* 모바일 환영 배너 (데스크톱 배너의 모바일판 — 일러스트 생략) */}
            <section className="mb-3 overflow-hidden rounded-2xl border border-[#e6ece6] bg-gradient-to-br from-[#f1f6f1] to-[#eef4ee] px-4 py-4 lg:hidden">
              <h2 className="text-lg font-extrabold tracking-[-0.4px] text-[#1f2a23]">안녕하세요!</h2>
              <p className="mt-1 text-[13px] font-medium text-[#5d6a61]">오늘도 시험 대비를 효율적으로 시작해보세요.</p>
              <div className="mt-3.5 flex gap-2">
                <button
                  onClick={() => router.push("/create-ocr")}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#2d6a46] px-3 py-2.5 text-sm font-bold text-white transition hover:bg-[#25613f] cursor-pointer"
                >
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"></path><circle cx="12" cy="13" r="4"></circle></svg>
                  OCR 스캔
                </button>
                <button
                  onClick={() => router.push("/create-manual")}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border-[1.5px] border-[#c4d2c8] bg-white px-3 py-2.5 text-sm font-bold text-[#2d6a46] transition hover:border-[#2d6a46] hover:bg-[#f3f8f4] cursor-pointer"
                >
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 5v14M5 12h14"></path></svg>
                  정답지 만들기
                </button>
              </div>
            </section>

            {/* 모바일/태블릿 바로가기 (데스크톱 칩 톤 통일) */}
            <div className="mb-3 grid grid-cols-3 gap-2 sm:flex sm:flex-wrap lg:hidden">
              {[
                { title: "OCR 스캔", href: "/create-ocr", tabletOnly: true, icon: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"></path><circle cx="12" cy="13" r="4"></circle></svg> },
                { title: "수동 기입", href: "/create-manual", tabletOnly: true, icon: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9"></path><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"></path></svg> },
                { title: "공유 답지", href: "/shared", icon: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="7"></circle><path d="m21 21-4.3-4.3"></path></svg> },
                { title: "문제집 현황", href: "/progress", icon: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 3v18h18"></path><rect x="7" y="11" width="3" height="6"></rect><rect x="13" y="7" width="3" height="10"></rect></svg> },
                { title: "스터디 방", href: "/rooms", icon: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"></path><circle cx="9" cy="7" r="4"></circle><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13A4 4 0 0 1 16 11"></path></svg> },
                { title: "학습 인사이트", href: "/insights", icon: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 3v18h18"></path><path d="M8 17V9"></path><path d="M13 17V5"></path><path d="M18 17v-6"></path></svg> },
              ].map((chip) => (
                <button
                  key={chip.href}
                  onClick={() => router.push(chip.href)}
                  className={`${chip.tabletOnly ? "hidden sm:inline-flex" : "inline-flex"} min-h-[64px] flex-col items-center justify-center gap-1.5 rounded-xl border border-[#e3e8e3] bg-white px-2 py-3 text-center transition hover:border-[#c4d2c8] hover:bg-[#f3f8f4] hover:text-[#2d6a46] cursor-pointer sm:min-h-0 sm:flex-row sm:gap-2 sm:rounded-full sm:px-4 sm:py-2.5`}
                >
                  <span className="text-[#2d6a46]">{chip.icon}</span>
                  <span className="text-xs font-bold text-[#36443b] sm:text-sm">{chip.title}</span>
                </button>
              ))}
            </div>

          <div className="min-w-0 border border-[#cfd7cc] bg-white p-2.5 shadow-xs sm:p-4 lg:order-2 lg:rounded-[18px] lg:border-[#e9ece9] lg:p-6 lg:shadow-none">
            <div className="flex flex-col gap-3 border-b border-[#dfe4dc] pb-3 lg:flex-row lg:items-end lg:justify-between">
              <div>
                <h2 className="text-base font-black text-[#101612] lg:text-[17px] lg:font-extrabold lg:text-[#1f2a23]">내 저장 정답지</h2>
                <p className="mt-0.5 text-xs font-semibold text-[#667067]">
                  {filteredSheets.length}개 표시 중 · 전체 {mySheets.length}개
                </p>
              </div>

              <div className="grid min-w-0 gap-2 lg:grid-cols-[260px_170px_150px]">
                <label className="block">
                  <span className="sr-only">문제 검색</span>
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(event) => setSearchQuery(event.target.value)}
                    placeholder="문제 검색: 제목, 과목, 유형"
                    className="h-12 w-full border border-[#cfd7cc] bg-[#f8fafc] px-3 text-base font-bold text-[#101612] outline-hidden placeholder:text-sm placeholder:text-[#8a948c] focus:border-[#214832] sm:h-9 sm:text-xs"
                  />
                </label>

                <select
                  value={statusFilter}
                  onChange={(event) => setStatusFilter(event.target.value as StatusFilter)}
                  className="h-12 border border-[#cfd7cc] bg-[#f8fafc] px-3 text-sm font-black text-[#101612] outline-hidden focus:border-[#214832] sm:h-9 sm:text-xs"
                  aria-label="상태 필터"
                >
                  <option value="all">상태 전체</option>
                  <option value="active">풀고있는 문제</option>
                  <option value="wrong">오답 남은 문제</option>
                  <option value="new">아직 안푼 문제</option>
                  <option value="done">푼 문제</option>
                  <option value="sharedMine">내가 공유한 정답지</option>
                  <option value="sharedReceived">공유 받은 정답지</option>
                  <option value="sharedHidden">숨긴 공유</option>
                </select>

                <select
                  value={purposeFilter}
                  onChange={(event) => setPurposeFilter(event.target.value as PurposeFilter)}
                  className="h-12 border border-[#cfd7cc] bg-[#f8fafc] px-3 text-sm font-black text-[#101612] outline-hidden focus:border-[#214832] sm:h-9 sm:text-xs"
                  aria-label="유형 필터"
                >
                  <option value="all">유형 전체</option>
                  <option value="workbook">문제집</option>
                  <option value="mock">모의고사</option>
                  <option value="exam">시험지</option>
                </select>
              </div>
              <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-[11px] font-bold text-[#667067]">
                  공유한 정답지는 숨기면 기본 목록에서 빠지고, 숨긴 공유 필터에서 다시 표시할 수 있습니다.
                </p>
                <label
                  className={`inline-flex h-10 shrink-0 items-center gap-2 border px-3 text-xs font-black transition ${
                    allSharedItemsHidden
                      ? "border-[#214832] bg-[#eef6e9] text-[#214832]"
                      : "border-[#214832] bg-white text-[#214832] hover:bg-[#eef6e9]"
                  } ${
                    hidingSharedBulk || sharedItemHideCount === 0
                      ? "cursor-not-allowed opacity-60"
                      : "cursor-pointer"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={allSharedItemsHidden}
                    onChange={(event) => {
                      if (event.target.checked) {
                        void handleHideSharedItems();
                      }
                    }}
                    disabled={hidingSharedBulk || sharedItemHideCount === 0}
                    aria-label="공유한 정답지 숨기기"
                    className="h-4 w-4 accent-[#214832]"
                  />
                  {hidingSharedBulk && <Loader2 size={13} className="animate-spin" />}
                  <span>
                    {hidingSharedBulk
                      ? "숨기는 중"
                      : allSharedItemsHidden
                        ? "공유 답지 숨김 완료"
                        : sharedItemHideCount > 0
                          ? `공유 답지 숨기기 (${sharedItemHideCount})`
                          : "숨길 공유 답지 없음"}
                  </span>
                </label>
              </div>
            </div>

            <div className="mt-3 md:max-h-[calc(100vh-285px)] md:overflow-y-auto md:pr-1">
              {loadingSheets ? (
                <BidapSkeleton variant="list" rows={4} />
              ) : mySheets.length === 0 ? (
                <p className="py-12 text-center text-xs text-[#566158]">아직 정답지가 존재하지 않습니다. 상단 옵션을 통해 정답지를 제작하세요.</p>
              ) : filteredSheets.length === 0 && filteredGroups.length === 0 ? (
                <div className="flex min-h-[260px] items-center justify-center border border-dashed border-[#cfd7cc] bg-[#fbfcfa]">
                  <p className="text-xs font-bold text-[#667067]">검색/필터 조건에 맞는 정답지가 없습니다.</p>
                </div>
              ) : (
                <div className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {filteredGroups.map(renderGroupRow)}
                  {filteredSheets.map(renderSheetRow)}
                </div>
              )}
            </div>
          </div>

          </div>
        </div>
      </section>
      {!groupEditor && !shareDialog && (
        <button
          type="button"
          onClick={() => openGroupEditor()}
          className="bidap-dashboard-fab group flex h-[60px] w-[60px] items-center justify-center rounded-full bg-[#2d6a46] leading-none text-white transition hover:bg-[#25613f]"
          aria-label="정답지 그룹 만들기"
          title="그룹 만들기"
        >
          <span className="pointer-events-none absolute right-[72px] top-1/2 -translate-y-1/2 whitespace-nowrap rounded-lg bg-[#1f2a23] px-3 py-1.5 text-xs font-bold text-white opacity-0 shadow-lg transition duration-150 group-hover:opacity-100">
            그룹 만들기
          </span>
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M12 5v14M5 12h14"></path></svg>
        </button>
      )}
      {groupEditor && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/45 px-3 py-4 sm:py-6"
          role="dialog"
          aria-modal="true"
          onClick={closeGroupEditor}
        >
          <div
            className="grid max-h-[calc(100dvh-32px)] w-full max-w-xl grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden border border-[#cfd7cc] bg-white shadow-xl sm:max-h-[92vh]"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-[#dfe4dc] p-4">
              <div className="min-w-0">
                <p className="text-xs font-black text-[#214832]">
                  {groupEditor.mode === "edit" ? "정답지 그룹 수정" : "정답지 그룹 만들기"}
                </p>
                <h2 className="mt-1 text-xl font-black leading-8 text-[#101612] sm:text-lg sm:leading-7">
                  그룹 이름과 포함할 답지를 선택하세요
                </h2>
              </div>
              <button
                type="button"
                onClick={closeGroupEditor}
                className="h-12 w-12 shrink-0 border border-[#cfd7cc] bg-white text-lg font-black sm:h-10 sm:w-10"
                aria-label="그룹 창 닫기"
              >
                ×
              </button>
            </div>

            <div className="min-h-0 overflow-y-auto p-4">
              <label className="block">
                <span className="text-xs font-black text-[#566158]">그룹 이름</span>
                <input
                  value={groupName}
                  onChange={(event) => setGroupName(event.target.value)}
                  placeholder="예: 6월 모고 세트, 수학 오답 묶음"
                  className="mt-2 h-12 w-full border border-[#cfd7cc] bg-[#f8fafc] px-3 text-base font-bold outline-hidden focus:border-[#214832]"
                />
              </label>

              <label className="mt-4 block">
                <span className="text-xs font-black text-[#566158]">그룹에 넣을 정답지 검색</span>
                <div className="mt-2 grid grid-cols-[minmax(0,1fr)_auto] gap-2">
                  <input
                    type="search"
                    value={groupSheetSearch}
                    onChange={(event) => setGroupSheetSearch(event.target.value)}
                    placeholder="제목, 과목, 유형, 공유받음"
                    className="h-12 w-full border border-[#cfd7cc] bg-[#f8fafc] px-3 text-base font-bold outline-hidden placeholder:text-sm placeholder:text-[#8a948c] focus:border-[#214832]"
                  />
                  <button
                    type="button"
                    onClick={() => setGroupSheetSearch("")}
                    disabled={groupSheetSearch.trim() === ""}
                    className="h-12 border border-[#cfd7cc] bg-white px-3 text-xs font-black text-[#566158] disabled:opacity-45"
                  >
                    초기화
                  </button>
                </div>
              </label>

              <div className="mt-4 flex items-center justify-between gap-3">
                <p className="text-xs font-black text-[#566158]">
                  정답지 선택 {selectedGroupSheetIds.length}개 · 표시 {groupSheetCandidates.length}개
                </p>
                <button
                  type="button"
                  onClick={toggleVisibleGroupSheets}
                  disabled={visibleGroupSheetIds.length === 0}
                  className="h-9 border border-[#cfd7cc] bg-white px-3 text-xs font-black text-[#214832] disabled:opacity-45"
                >
                  {allVisibleGroupSheetsSelected ? "표시 항목 해제" : "표시 항목 선택"}
                </button>
              </div>

              <div className="mt-2 divide-y divide-[#edf0ec] border border-[#dfe4dc]">
                {mySheets.length === 0 ? (
                  <p className="p-4 text-xs font-bold text-[#667067]">먼저 정답지를 만들어 주세요.</p>
                ) : groupSheetCandidates.length === 0 ? (
                  <p className="p-4 text-xs font-bold text-[#667067]">검색 조건에 맞는 정답지가 없습니다.</p>
                ) : (
                  groupSheetCandidates.map((sheet) => {
                    if (!sheet.id) return null;
                    const checked = selectedGroupSheetIds.includes(sheet.id);
                    return (
                      <label
                        key={sheet.id}
                        className={`flex min-h-16 cursor-pointer items-center gap-3 px-3 py-3 ${
                          checked ? "bg-[#eef6e9]" : "bg-white"
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleGroupSheet(sheet.id!)}
                          className="h-5 w-5 shrink-0 accent-[#214832]"
                        />
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-black text-[#101612]">{sheet.title}</span>
                          <span className="mt-0.5 block truncate text-xs font-semibold text-[#667067]">
                            {getPurposeLabel(sheet.purpose)} · {sheet.pageLabel || "과목 미입력"} · {sheet.answers.length}문항
                            {sheet.importedFromShare ? " · 공유받음" : ""}
                          </span>
                        </span>
                      </label>
                    );
                  })
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 border-t border-[#dfe4dc] bg-white p-3 pb-[calc(12px+env(safe-area-inset-bottom))]">
              <button
                type="button"
                onClick={closeGroupEditor}
                className="h-12 border border-[#cfd7cc] bg-white text-sm font-black text-[#566158]"
              >
                취소
              </button>
              <button
                type="button"
                onClick={() => void handleSaveGroup()}
                disabled={savingGroup}
                className="h-12 border border-[#214832] bg-[#214832] text-sm font-black text-white disabled:cursor-wait disabled:opacity-60"
              >
                {savingGroup ? "저장 중" : "저장"}
              </button>
            </div>
          </div>
        </div>
      )}
      {shareDialog && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/45 px-3 py-6"
          role="dialog"
          aria-modal="true"
          onClick={() => setShareDialog(null)}
        >
          <div
            className="w-full max-w-sm border border-[#cfd7cc] bg-white p-4 shadow-xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-black text-[#214832]">공유 QR</p>
                <h2 className="mt-1 line-clamp-2 text-base font-black text-[#101612]">{shareDialog.title}</h2>
              </div>
              <button
                type="button"
                onClick={() => setShareDialog(null)}
                className="h-9 w-9 shrink-0 border border-[#cfd7cc] bg-white text-lg font-black"
                aria-label="공유 QR 닫기"
              >
                ×
              </button>
            </div>

            <div className="mt-4 border border-[#dfe4dc] bg-[#fbfcfa] p-3 text-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={`https://api.qrserver.com/v1/create-qr-code/?size=260x260&data=${encodeURIComponent(shareDialog.url)}`}
                alt="공유 QR 코드"
                className="mx-auto h-[240px] w-[240px] max-w-full"
              />
            </div>

            <input
              readOnly
              value={shareDialog.url}
              className="mt-3 h-11 w-full border border-[#cfd7cc] bg-[#f8fafc] px-2 text-xs font-bold text-[#566158]"
              onFocus={(event) => event.currentTarget.select()}
            />

            <div className="mt-3 grid gap-2">
              <button
                type="button"
                onClick={() => void navigator.clipboard?.writeText(shareDialog.url)}
                className="h-11 border border-[#214832] bg-[#214832] text-xs font-black text-white"
              >
                링크 복사
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
