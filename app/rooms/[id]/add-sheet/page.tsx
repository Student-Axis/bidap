"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { onAuthStateChanged, User } from "firebase/auth";
import { auth } from "@/lib/firebase";
import { addRoomSheet, getRoomDetail, getUserSheets } from "@/app/actions";

type RoomDetail = {
  room: {
    id: number;
    name: string;
  };
  sheets: Array<{ id: number }>;
};

type MySheet = {
  id: number;
  title: string;
  pageLabel?: string | null;
  purpose?: "workbook" | "mock" | "exam";
  answers: Array<{ number: number }>;
};

function getPurposeLabel(purpose?: string) {
  if (purpose === "mock") return "모의고사";
  if (purpose === "exam") return "시험지";
  return "문제집";
}

export default function AddRoomSheetPage() {
  const router = useRouter();
  const params = useParams();
  const roomId = Number(params?.id);
  const [user, setUser] = useState<User | null>(null);
  const [detail, setDetail] = useState<RoomDetail | null>(null);
  const [mySheets, setMySheets] = useState<MySheet[]>([]);
  const [selectedSheetId, setSelectedSheetId] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const assignedSheetIds = useMemo(() => new Set(detail?.sheets.map((sheet) => sheet.id) ?? []), [detail]);
  const addableSheets = useMemo(
    () => mySheets.filter((sheet) => !assignedSheetIds.has(sheet.id)),
    [assignedSheetIds, mySheets],
  );

  const loadData = useCallback(async (uid: string) => {
    setLoading(true);
    try {
      const [roomData, sheetRows] = await Promise.all([
        getRoomDetail(roomId, uid),
        getUserSheets(uid),
      ]);
      setDetail(roomData as unknown as RoomDetail);
      setMySheets(sheetRows as MySheet[]);
    } catch (error) {
      console.error(error);
      alert(error instanceof Error ? error.message : "공통 문제 추가 정보를 불러오지 못했습니다.");
      router.push(`/rooms/${roomId}`);
    } finally {
      setLoading(false);
    }
  }, [roomId, router]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      if (!currentUser) {
        router.push("/login");
        return;
      }
      void loadData(currentUser.uid);
    });

    return () => unsubscribe();
  }, [loadData, router]);

  const handleAddSheet = async () => {
    if (!user || !selectedSheetId || saving) return;
    setSaving(true);
    try {
      await addRoomSheet(roomId, Number(selectedSheetId), user.uid);
      router.push(`/rooms/${roomId}`);
    } catch (error) {
      console.error(error);
      alert(error instanceof Error ? error.message : "공통 문제를 추가하지 못했습니다.");
    } finally {
      setSaving(false);
    }
  };

  if (loading || !detail) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#f7f8f4] px-4">
        <p className="text-sm font-black text-[#214832]">공통 문제 추가 정보를 불러오는 중...</p>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[#f7f8f4] text-[#17201b]">
      <header className="border-b border-[#d9ded4] bg-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-3 py-3 sm:px-5">
          <div className="min-w-0">
            <p className="text-[11px] font-black text-[#214832]">공통 문제 추가</p>
            <h1 className="truncate text-lg font-black">{detail.room.name}</h1>
          </div>
          <button
            type="button"
            onClick={() => router.push(`/rooms/${roomId}/manage`)}
            className="h-11 shrink-0 border border-[#cfd7cc] bg-white px-3 text-xs font-black text-[#566158]"
          >
            방 관리
          </button>
        </div>
      </header>

      <section className="mx-auto max-w-5xl px-3 py-3 sm:px-5 sm:py-4">
        <div className="border border-[#cfd7cc] bg-white p-3 shadow-xs sm:p-4">
          <h2 className="text-base font-black">내 정답지 선택</h2>
          <p className="mt-1 text-xs font-bold text-[#667067]">방 멤버는 누구나 자기 정답지를 공통 문제로 추가할 수 있습니다.</p>
          <select
            value={selectedSheetId}
            onChange={(event) => setSelectedSheetId(event.target.value)}
            className="mt-3 h-12 w-full border border-[#cfd7cc] bg-[#f8fafc] px-3 text-sm font-black outline-hidden focus:border-[#214832]"
          >
            <option value="">정답지를 선택하세요</option>
            {addableSheets.map((sheet) => (
              <option key={sheet.id} value={sheet.id}>
                {sheet.title} · {getPurposeLabel(sheet.purpose)} · {sheet.answers.length}문항
              </option>
            ))}
          </select>

          {addableSheets.length === 0 && (
            <p className="mt-3 border border-dashed border-[#cfd7cc] bg-[#fbfcfa] p-4 text-center text-xs font-bold text-[#667067]">
              추가할 수 있는 내 정답지가 없습니다.
            </p>
          )}

          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => void handleAddSheet()}
              disabled={saving || selectedSheetId === ""}
              className="h-12 border border-[#214832] bg-[#214832] text-sm font-black text-white disabled:opacity-45"
            >
              공통 문제로 추가
            </button>
            <button
              type="button"
              onClick={() => router.push(`/create-manual?returnTo=/rooms/${roomId}/add-sheet`)}
              className="h-12 border border-[#cfd7cc] bg-white text-sm font-black text-[#566158]"
            >
              새 문제집/모고 만들기
            </button>
          </div>
        </div>
      </section>
    </main>
  );
}
