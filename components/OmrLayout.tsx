"use client";

import { useCallback, useEffect, useState, useMemo, useRef } from "react";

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

type UnitConfig = {
  name: string;
  count: number;
};

type OmrLayoutProps = {
  mode: "create" | "grading";
  palette: {
    primary: string;
    fillBg: string;
    accentBg: string;
    solidText: string;
    cellBorder: string;
  };
  title: string;
  setTitle: (val: string) => void;
  subject: string;
  setSubject: (val: string) => void;
  questionCount?: number;
  setQuestionCount?: (val: number) => void;
  answersList: ExtractedAnswer[];
  userAnswers: Record<string | number, string>;
  gradedAnswers?: Record<string | number, string>;
  onChangeAnswer: (num: number, val: string) => void;
  onChangeKind?: (num: number, kind: "choice" | "short") => void;
  isGraded?: boolean;
  answersLocked?: boolean;
  actionLabel?: string;
  statusLabel?: string;
  disabledChoiceMap?: Record<string | number, string[]>;
  lockedQuestionNumbers?: Array<string | number>;
  onAction: () => void;
  period: string;
  setPeriod: (val: string) => void;
  mobileActiveIndex?: number;
  onMobileActiveIndexChange?: (index: number) => void;
  focusActiveQuestionSignal?: number;
  getAutoAdvanceIndex?: (
    currentIndex: number,
    nextAnswers: Record<string | number, string>,
  ) => number | null | undefined;
  unitMode?: boolean;
  setUnitMode?: (val: boolean) => void;
  unitRowCount?: number;
  setUnitRowCount?: (val: number) => void;
  unitNames?: string[];
  setUnitName?: (index: number, val: string) => void;
  unitConfigs?: UnitConfig[];
  setUnitConfig?: (index: number, config: UnitConfig) => void;
  addUnitConfig?: () => void;
  removeUnitConfig?: (index: number) => void;
};

export default function OmrLayout({
  mode,
  palette,
  title,
  setTitle,
  subject,
  setSubject,
  questionCount,
  setQuestionCount,
  answersList,
  userAnswers,
  gradedAnswers,
  onChangeAnswer,
  onChangeKind,
  isGraded = false,
  answersLocked,
  actionLabel,
  statusLabel,
  disabledChoiceMap,
  lockedQuestionNumbers,
  onAction,
  period,
  setPeriod,
  mobileActiveIndex,
  onMobileActiveIndexChange,
  focusActiveQuestionSignal,
  getAutoAdvanceIndex,
  unitMode = false,
  setUnitMode,
  unitRowCount,
  setUnitRowCount,
  unitNames,
  setUnitName,
  unitConfigs,
  setUnitConfig,
  addUnitConfig,
  removeUnitConfig,
}: OmrLayoutProps) {
  
  // 모바일 "한 문제 집중 모드"를 제어하기 위한 포커스 인덱스 상태
  const [internalMobileActiveIndex, setInternalMobileActiveIndex] = useState(0);
  const activeDesktopSlotRef = useRef<HTMLDivElement | null>(null);
  const activeMobileCardRef = useRef<HTMLDivElement | null>(null);
  const activeDesktopShortInputRef = useRef<HTMLInputElement | null>(null);
  const mobileShortInputRef = useRef<HTMLInputElement | null>(null);
  const prevActiveKindRef = useRef<string | null>(null);
  const prevActiveIndexRef = useRef<number | null>(null);
  const currentMobileActiveIndex = mobileActiveIndex ?? internalMobileActiveIndex;
  const activeIndex =
    answersList.length === 0
      ? 0
      : Math.min(currentMobileActiveIndex, answersList.length - 1);
  const activeItem = answersList[activeIndex];
  const [questionCountDraft, setQuestionCountDraft] = useState<string | null>(null);
  const questionCountValue = questionCountDraft ?? (questionCount !== undefined ? String(questionCount) : "");
  const resultAnswers = isGraded && mode === "grading" ? (gradedAnswers ?? userAnswers) : userAnswers;
  const inputsLocked = answersLocked ?? (mode === "grading" && isGraded);
  const lockedQuestionSet = useMemo(
    () => new Set((lockedQuestionNumbers ?? []).map((number) => String(number))),
    [lockedQuestionNumbers],
  );
  const disabledChoicesByQuestion = useMemo(() => {
    const entries = Object.entries(disabledChoiceMap ?? {}).map(([number, values]) => [
      String(number),
      new Set(values.map((value) => String(value))),
    ] as const);
    return new Map(entries);
  }, [disabledChoiceMap]);
  const isQuestionLocked = useCallback(
    (questionNumber: number) => inputsLocked || lockedQuestionSet.has(String(questionNumber)),
    [inputsLocked, lockedQuestionSet],
  );
  const getDisabledChoiceSet = useCallback(
    (questionNumber: number) => disabledChoicesByQuestion.get(String(questionNumber)),
    [disabledChoicesByQuestion],
  );

  const handleQuestionCountInput = (value: string) => {
    setQuestionCountDraft(value);
    if (!setQuestionCount || value.trim() === "") {
      return;
    }

    const nextCount = Number(value);
    if (Number.isFinite(nextCount)) {
      setQuestionCount(Math.max(1, nextCount));
    }
  };

  const restoreQuestionCountDraft = () => {
    setQuestionCountDraft(null);
  };

  const handleUnitRowCountInput = (value: string) => {
    if (!setUnitRowCount || value.trim() === "") {
      return;
    }

    const nextCount = Number(value);
    if (Number.isFinite(nextCount)) {
      setUnitRowCount(Math.max(1, nextCount));
    }
  };

  const moveMobileActiveIndex = useCallback((nextIndexOrUpdater: number | ((previous: number) => number)) => {
    const rawNext =
      typeof nextIndexOrUpdater === "function"
        ? nextIndexOrUpdater(activeIndex)
        : nextIndexOrUpdater;
    const next = Math.min(Math.max(rawNext, 0), Math.max(0, answersList.length - 1));

    if (onMobileActiveIndexChange) {
      onMobileActiveIndexChange(next);
      return;
    }

    setInternalMobileActiveIndex(next);
  }, [activeIndex, answersList.length, onMobileActiveIndexChange]);

  const focusActiveShortInput = useCallback(() => {
    window.setTimeout(() => {
      const isDesktop = window.matchMedia("(min-width: 768px)").matches;
      const target = isDesktop ? activeDesktopShortInputRef.current : mobileShortInputRef.current;
      target?.focus();
      target?.select();
    }, 0);
  }, []);

  useEffect(() => {
    const currentKind = activeItem?.kind ?? null;
    const becameShort = prevActiveKindRef.current === "choice" && currentKind === "short";
    const movedToShort =
      prevActiveIndexRef.current !== null &&
      prevActiveIndexRef.current !== activeIndex &&
      currentKind === "short";

    if (mode === "create" && (becameShort || movedToShort)) {
      focusActiveShortInput();
    }

    prevActiveKindRef.current = currentKind;
    prevActiveIndexRef.current = activeIndex;
  }, [activeIndex, activeItem?.kind, focusActiveShortInput, mode]);

  useEffect(() => {
    if (!focusActiveQuestionSignal) {
      return;
    }

    const timeout = window.setTimeout(() => {
      const isDesktop = window.matchMedia("(min-width: 768px)").matches;
      const target = isDesktop ? activeDesktopSlotRef.current : activeMobileCardRef.current;
      target?.scrollIntoView({ behavior: "smooth", block: "center", inline: "center" });
    }, 0);

    return () => window.clearTimeout(timeout);
  }, [activeIndex, focusActiveQuestionSignal]);

  const unitControls = unitConfigs?.length
    ? unitConfigs
    : Array.from({
        length: unitMode && unitRowCount ? Math.max(1, Math.ceil(answersList.length / Math.max(1, unitRowCount))) : 0,
      }, (_, index) => ({
        name: unitNames?.[index] ?? `${index + 1}단원`,
        count: Math.max(1, unitRowCount ?? answersList.length),
      }));

  // OMR 가로 정렬 다단 구조 가공 (데스크톱 전용)
  const chunkedColumns = useMemo(() => {
    if (!unitMode) {
      const columnCount = Math.ceil(answersList.length / 20);
      return Array.from({ length: columnCount }, (_, i) => answersList.slice(i * 20, (i + 1) * 20));
    }

    const unitChunks: ExtractedAnswer[][] = [];
    let currentChunk: ExtractedAnswer[] = [];
    answersList.forEach((item, index) => {
      if (index > 0 && item.isUnitStart) {
        unitChunks.push(currentChunk);
        currentChunk = [];
      }
      currentChunk.push(item);
    });
    if (currentChunk.length > 0) unitChunks.push(currentChunk);
    return unitChunks.length > 0 ? unitChunks : [answersList];
  }, [answersList, unitMode]);
  const columnStartIndexes = useMemo(() => {
    let cursor = 0;
    return chunkedColumns.map((column) => {
      const start = cursor;
      cursor += column.length;
      return start;
    });
  }, [chunkedColumns]);
  const shouldShowUnitNumbers = unitMode || answersList.some((item) => Boolean(item.unitName));
  const getDisplayQuestionNumber = useCallback(
    (item: ExtractedAnswer, index: number) => {
      if (!shouldShowUnitNumbers || !item.unitName) {
        return item.number;
      }

      const previousUnitStartIndex = answersList
        .slice(0, index + 1)
        .map((candidate, candidateIndex) => ({ candidate, candidateIndex }))
        .filter(({ candidate }) => candidate.unitName === item.unitName && candidate.isUnitStart)
        .at(-1)?.candidateIndex;
      const unitStartIndex =
        previousUnitStartIndex ??
        answersList.findIndex((candidate) => candidate.unitName === item.unitName);

      if (unitStartIndex < 0) {
        return item.number;
      }

      return index - unitStartIndex + 1;
    },
    [answersList, shouldShowUnitNumbers],
  );

  const scheduleAnswerAutoAdvance = useCallback(
    (currentIndex: number, itemNum: number, value: string, delayMs: number) => {
      if (value === "") {
        return;
      }

      const nextAnswers = { ...userAnswers, [itemNum]: value };
      window.setTimeout(() => {
        const preferredIndex = getAutoAdvanceIndex?.(currentIndex, nextAnswers);
        if (preferredIndex === null) {
          return;
        }
        if (typeof preferredIndex === "number") {
          moveMobileActiveIndex(preferredIndex);
          return;
        }
        moveMobileActiveIndex((prev) => {
          if (prev < answersList.length - 1) return prev + 1;
          return prev;
        });
      }, delayMs);
    },
    [answersList.length, getAutoAdvanceIndex, moveMobileActiveIndex, userAnswers],
  );

  const moveToNextAutoAdvanceTarget = useCallback(
    (currentIndex: number) => {
      const preferredIndex = getAutoAdvanceIndex?.(currentIndex, userAnswers);
      if (preferredIndex === null) {
        return;
      }
      if (typeof preferredIndex === "number") {
        moveMobileActiveIndex(preferredIndex);
        return;
      }
      moveMobileActiveIndex((prev) => Math.min(answersList.length - 1, prev + 1));
    },
    [answersList.length, getAutoAdvanceIndex, moveMobileActiveIndex, userAnswers],
  );

  // 마킹 시 다음 문항 자동 이동 처리 헬퍼 (Auto-Advance)
  const handleMobileSelection = (itemNum: number, value: string) => {
    onChangeAnswer(itemNum, value);
    scheduleAnswerAutoAdvance(activeIndex, itemNum, value, 180);
  };

  useEffect(() => {
    if (inputsLocked) {
      return;
    }

    const handleKeyboardMarking = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isFormField =
        target &&
        ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
      const isAnswerInput = target?.dataset.omrAnswerInput === "true";
      if (
        isFormField &&
        !isAnswerInput
      ) {
        return;
      }

      const item = answersList[activeIndex];
      if (!item) {
        return;
      }

      if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
        event.preventDefault();
        moveMobileActiveIndex((prev) => Math.max(0, prev - 1));
        return;
      }

      if (event.key === "ArrowRight" || event.key === "ArrowDown") {
        event.preventDefault();
        moveMobileActiveIndex((prev) => Math.min(answersList.length - 1, prev + 1));
        return;
      }

      if (isQuestionLocked(item.number)) {
        return;
      }

      if (mode === "create" && onChangeKind && event.code === "Space") {
        event.preventDefault();
        onChangeKind(item.number, item.kind === "choice" ? "short" : "choice");
        return;
      }

      if (item.kind === "short" && event.key === "Enter") {
        event.preventDefault();
        moveToNextAutoAdvanceTarget(activeIndex);
        return;
      }

      if (isAnswerInput) {
        return;
      }

      if (event.key === "Backspace" || event.key === "Delete") {
        event.preventDefault();
        const currentValue = userAnswers[item.number] ?? "";
        onChangeAnswer(
          item.number,
          item.kind === "short" ? currentValue.slice(0, -1) : "",
        );
        return;
      }

      if (item.kind === "choice" && /^[1-5]$/.test(event.key)) {
        event.preventDefault();
        if (getDisabledChoiceSet(item.number)?.has(event.key)) {
          return;
        }
        onChangeAnswer(item.number, event.key);
        scheduleAnswerAutoAdvance(activeIndex, item.number, event.key, 120);
      }

      if (item.kind === "short" && /^[0-9]$/.test(event.key)) {
        event.preventDefault();
        const currentValue = userAnswers[item.number] ?? "";
        onChangeAnswer(item.number, `${currentValue}${event.key}`);
      }
    };

    window.addEventListener("keydown", handleKeyboardMarking);
    return () => window.removeEventListener("keydown", handleKeyboardMarking);
  }, [activeIndex, answersList, getDisabledChoiceSet, inputsLocked, isQuestionLocked, mode, moveMobileActiveIndex, moveToNextAutoAdvanceTarget, onChangeAnswer, onChangeKind, scheduleAnswerAutoAdvance, userAnswers]);

  // 진행 통계 계산
  const answeredCount = useMemo(() => {
    return answersList.filter((item) => (userAnswers[item.number] ?? "").trim() !== "").length;
  }, [answersList, userAnswers]);

  return (
    <div className="w-full max-w-7xl">
      
      {/* ────────────────────────────────────────────────────────
         [레이아웃 A] 데스크톱/태블릿 대형 뷰 (실물 규격 Q-net OMR 지면)
         ──────────────────────────────────────────────────────── */}
      <div className={`hidden md:block w-full bg-white border-4 ${palette.primary} p-6 shadow-md overflow-x-auto select-none`}>
        <div className="min-w-[960px] flex gap-4">
          
          {/* 지면 좌측 패널 */}
          <div className={`w-[260px] flex-shrink-0 border-2 ${palette.primary} p-3 flex flex-col gap-4 text-xs`}>
            
            <div className="border border-gray-400 p-1 bg-white">
              <div className={`text-center font-bold border-b ${palette.cellBorder} pb-1 ${palette.solidText}`}>
                시험지 명칭 기재 (성명)
              </div>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="예: 기출 수학 모의고사"
                className="w-full mt-1 border-0 focus:outline-hidden text-center text-xs font-bold bg-transparent"
              />
            </div>

            <div className="border border-gray-400 p-1 bg-white">
              <div className={`text-center font-bold border-b ${palette.cellBorder} pb-1 ${palette.solidText}`}>
                교시 (차수)
              </div>
              <div className="flex justify-around items-center mt-2 text-[10px]">
                {["1", "2", "3"].map((num) => (
                  <label key={num} className="flex items-center gap-1 cursor-pointer">
                    <input
                      type="radio"
                      name="desktop-period"
                      checked={period === num}
                      onChange={() => setPeriod(num)}
                      className="cursor-pointer"
                    />
                    {num}교시
                  </label>
                ))}
              </div>
            </div>

            <div className="border border-gray-400 p-1 bg-white">
              <div className={`text-center font-bold border-b ${palette.cellBorder} pb-1 ${palette.solidText}`}>
                선택 과목 기재란 <span className="text-red-600 font-extrabold">*</span>
              </div>
              <input
                type="text"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="정답 과목명 입력 (필수)"
                className="w-full mt-1 border-b border-gray-100 focus:outline-hidden text-center text-xs font-bold bg-transparent text-gray-800"
              />
              <p className="text-[9px] text-red-500 text-center mt-1.5 font-semibold">* 과목 정보 기입 필수</p>
            </div>

            {mode === "create" && setQuestionCount && questionCount !== undefined && (
              <div className="border border-gray-400 p-1 bg-white">
                <div className={`text-center font-bold border-b ${palette.cellBorder} pb-1 ${palette.solidText}`}>
                  설정 문항 수 (제한 없음)
                </div>
                <div className="flex items-center gap-1.5 mt-2 px-1">
                  <span className="text-[10px] text-gray-500 font-bold shrink-0">문항 수:</span>
                  <input
                    type="number"
                    value={questionCountValue}
                    onChange={(e) => handleQuestionCountInput(e.target.value)}
                    onBlur={restoreQuestionCountDraft}
                    className="w-full border border-gray-300 text-center font-mono font-bold py-0.5 rounded text-xs bg-slate-50"
                    min={1}
                  />
                </div>
              </div>
            )}

            {mode === "create" && activeItem && (
              <div className="border border-[#cbd5e1] bg-[#f8fafc] p-2 text-center">
                <p className="text-[10px] font-black text-slate-700">
                  키보드 마킹: {getDisplayQuestionNumber(activeItem, activeIndex)}번
                </p>
                <p className="mt-1 text-[9px] font-semibold text-slate-500">
                  숫자 1~5 입력 · Space 전환 · Enter 다음 · 방향키 이동
                </p>
              </div>
            )}

            {mode === "create" && setUnitMode && (setUnitConfig || (setUnitRowCount && setUnitName)) && (
              <div className="border border-gray-400 bg-white p-2">
                <label className="flex cursor-pointer items-center justify-between gap-2">
                  <span className={`text-[10px] font-black ${palette.solidText}`}>단원 기능</span>
                  <input
                    type="checkbox"
                    checked={unitMode}
                    onChange={(event) => setUnitMode(event.target.checked)}
                    className="h-4 w-4 cursor-pointer accent-[#214832]"
                  />
                </label>

                {unitMode && (
                  <div className="mt-2 space-y-2 border-t border-gray-200 pt-2">
                    <div className="max-h-36 space-y-1 overflow-y-auto pr-1">
                      {unitControls.map((unit, index) => (
                        <div key={index} className="grid grid-cols-[36px_1fr_48px_20px] items-center gap-1 text-[10px] font-bold text-gray-600">
                          <span>{index + 1}</span>
                          <input
                            type="text"
                            value={unit.name}
                            onChange={(event) =>
                              setUnitConfig
                                ? setUnitConfig(index, { ...unit, name: event.target.value })
                                : setUnitName?.(index, event.target.value)
                            }
                            className="h-8 border border-gray-300 bg-slate-50 px-2 text-xs font-black text-gray-800"
                            placeholder="단원 이름"
                          />
                          <input
                            type="number"
                            min={1}
                            value={unit.count}
                            onChange={(event) =>
                              setUnitConfig
                                ? setUnitConfig(index, { ...unit, count: Math.max(1, Number(event.target.value) || 1) })
                                : handleUnitRowCountInput(event.target.value)
                            }
                            className="h-8 border border-gray-300 bg-slate-50 text-center font-mono text-xs font-black"
                            aria-label={`${index + 1}단원 문제수`}
                          />
                          <button
                            type="button"
                            onClick={() => removeUnitConfig?.(index)}
                            disabled={!removeUnitConfig || unitControls.length <= 1}
                            className="h-8 border border-gray-300 bg-white text-xs font-black text-red-700 disabled:opacity-30"
                            aria-label={`${index + 1}단원 삭제`}
                          >
                            -
                          </button>
                        </div>
                      ))}
                    </div>
                    {addUnitConfig && (
                      <button
                        type="button"
                        onClick={addUnitConfig}
                        className="h-8 w-full border border-[#214832] bg-[#eef6e9] text-[10px] font-black text-[#214832]"
                      >
                        단원 추가
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className={`border-2 border-dashed ${palette.primary} p-3 text-center bg-white mt-auto`}>
              <p className={`text-[10px] font-bold ${palette.solidText}`}>
                {statusLabel ?? (mode === "create" ? "정답 데이터 저장" : isGraded ? "채점 완료 상태" : "작성 답안 채점")}
              </p>
              <button
                type="button"
                onClick={onAction}
                className={`mt-3 w-14 h-14 rounded-full border-2 ${palette.primary} hover:bg-rose-50 flex flex-col items-center justify-center font-black text-[10px] transition cursor-pointer shadow-xs`}
              >
                {actionLabel ? (
                  <span className={`px-1 text-center text-[9px] leading-tight ${palette.solidText}`}>
                    {actionLabel}
                  </span>
                ) : (
                  <>
                    <span>{mode === "create" ? "정답지" : "답안"}</span>
                    <span className={`text-[11px] font-extrabold ${palette.solidText}`}>
                      {mode === "create" ? "저장" : "확인"}
                    </span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* 지면 우측 답 마킹 그리드 */}
          <div className="flex-1 flex gap-3">
            {chunkedColumns.map((colAnswers, colIdx) => (
              <div
                key={colIdx}
                className="w-[210px] shrink-0 border-2 bg-white flex flex-col overflow-hidden"
                style={{ borderColor: palette.primary.split(" ")[0].replace("border-", "") }}
              >
                {unitMode ? (
                  <div className={`${palette.fillBg} space-y-1.5 p-2 text-white`}>
                    {mode === "create" && setUnitConfig ? (
                      <>
                        <div className="grid grid-cols-[minmax(0,1fr)_52px] gap-1">
                          <input
                            type="text"
                            value={unitControls[colIdx]?.name ?? `${colIdx + 1}단원`}
                            onChange={(event) =>
                              setUnitConfig(colIdx, {
                                name: event.target.value,
                                count: unitControls[colIdx]?.count ?? colAnswers.length,
                              })
                            }
                            className="h-8 min-w-0 border border-white/40 bg-white/95 px-2 text-center text-[11px] font-black text-[#1e293b] outline-hidden focus:border-white"
                            aria-label={`${colIdx + 1}단원 이름`}
                          />
                          <input
                            type="number"
                            min={1}
                            value={unitControls[colIdx]?.count ?? colAnswers.length}
                            onChange={(event) =>
                              setUnitConfig(colIdx, {
                                name: unitControls[colIdx]?.name ?? `${colIdx + 1}단원`,
                                count: Math.max(1, Number(event.target.value) || 1),
                              })
                            }
                            className="h-8 border border-white/40 bg-white/95 text-center font-mono text-[11px] font-black text-[#1e293b] outline-hidden focus:border-white"
                            aria-label={`${colIdx + 1}단원 문제수`}
                          />
                        </div>
                        <p className="text-center text-[9px] font-black text-white/80">
                          단원명 · 문제수
                        </p>
                      </>
                    ) : (
                      <div className="text-center">
                        <p className="truncate text-xs font-black">{colAnswers[0]?.unitName ?? `${colIdx + 1}단원`}</p>
                        <p className="mt-0.5 text-[9px] font-bold text-white/80">{colAnswers.length}문항 · 1번부터</p>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className={`${palette.fillBg} text-white text-center font-black text-xs py-1.5`}>
                    {getDisplayQuestionNumber(colAnswers[0], columnStartIndexes[colIdx])} ~ {getDisplayQuestionNumber(colAnswers[colAnswers.length - 1], columnStartIndexes[colIdx] + colAnswers.length - 1)}
                  </div>
                )}

                <div className="divide-y divide-gray-200 flex-1">
                  {colAnswers.map((item, itemIdx) => {
                    const userVal = userAnswers[item.number] ?? "";
                    const resultVal = resultAnswers[item.number] ?? resultAnswers[String(item.number)] ?? "";
                    const isCorrect = resultVal.trim() === item.answer.trim();
                    const itemGlobalIndex = columnStartIndexes[colIdx] + itemIdx;
                    const isActive = activeIndex === itemGlobalIndex;
                    const questionLocked = isQuestionLocked(item.number);
                    const disabledChoiceSet = getDisabledChoiceSet(item.number);
                    const showUnitLabel = Boolean(item.isUnitStart && item.unitName) && mode === "grading" && !unitMode;
                    const showUnitBlock = Boolean(item.unitName) && (mode === "grading" || unitMode);
                    const displayQuestionNumber = getDisplayQuestionNumber(item, itemGlobalIndex);

                    return (
                      <div key={item.number}>
                        {showUnitLabel && (
                          <div className="flex items-center gap-2 border-y border-[#b7d4b5] bg-[#e5f3df] px-2 py-1">
                            <span className="h-4 w-1 rounded-full bg-[#214832]" />
                            <span className="truncate text-[10px] font-black text-[#214832]">{item.unitName}</span>
                            <span className="shrink-0 text-[9px] font-bold text-[#667067]">
                              1~{Math.max(1, Number(item.unitRowSpan ?? 1))}번
                            </span>
                          </div>
                        )}
                        <div
                          ref={isActive ? activeDesktopSlotRef : undefined}
                          onClick={() => moveMobileActiveIndex(itemGlobalIndex)}
                          className={`flex items-center justify-between p-1 text-xs gap-1.5 h-[34px] transition cursor-pointer ${
                            isActive ? "ring-2 ring-[#214832] ring-inset" : ""
                          } ${
                            isGraded
                              ? isCorrect
                                ? "bg-emerald-50"
                                : "bg-amber-50"
                              : showUnitBlock
                                ? "border-l-4 border-l-[#79aa77] bg-[#fbfdf9] hover:bg-[#f4faef]"
                                : "bg-white hover:bg-slate-50"
                          }`}
                        >
                        <div className="flex flex-col items-center justify-center w-8 text-[10px] shrink-0">
                          <span className={`font-black ${palette.solidText}`}>{displayQuestionNumber}</span>
                          {mode === "create" && onChangeKind && (
                            <button
                              type="button"
                              onClick={() => {
                                const nextKind = item.kind === "choice" ? "short" : "choice";
                                onChangeKind(item.number, nextKind);
                              }}
                              className="text-[8px] font-semibold bg-gray-100 hover:bg-gray-200 text-gray-600 px-0.5 rounded scale-90 cursor-pointer"
                            >
                              {item.kind === "choice" ? "객관" : "단답"}
                            </button>
                          )}
                        </div>

                        <div className="flex-1 flex items-center justify-center">
                          {item.kind === "choice" ? (
                            <div className="grid grid-cols-5 gap-0.5">
                              {[1, 2, 3, 4, 5].map((val) => {
                                const valStr = String(val);
                                const isSelected = userVal === valStr;
                                const choiceDisabled = Boolean(disabledChoiceSet?.has(valStr));

                                return (
                                  <button
                                    key={val}
                                    type="button"
                                    disabled={questionLocked || choiceDisabled}
                                    title={choiceDisabled ? "내가 선택했던 오답" : undefined}
                                    onClick={() => {
                                      const nextValue = isSelected ? "" : valStr;
                                      moveMobileActiveIndex(itemGlobalIndex);
                                      onChangeAnswer(item.number, nextValue);
                                      scheduleAnswerAutoAdvance(itemGlobalIndex, item.number, nextValue, 150);
                                    }}
                                    className={`w-5.5 h-5.5 rounded-full border flex items-center justify-center text-[9px] font-black transition cursor-pointer ${
                                      choiceDisabled
                                        ? "border-gray-300 bg-gray-100 text-gray-400 opacity-60 line-through"
                                        : isSelected
                                        ? mode === "create"
                                          ? "bg-black border-transparent text-white scale-105"
                                          : `${palette.fillBg} border-transparent text-white`
                                        : "border-gray-400 text-gray-700 hover:bg-slate-200"
                                    }`}
                                  >
                                    {val}
                                  </button>
                                );
                              })}
                            </div>
                          ) : (
                            <input
                              ref={isActive ? activeDesktopShortInputRef : undefined}
                              type="text"
                              data-omr-answer-input="true"
                              value={userVal}
                              disabled={questionLocked}
                              placeholder="정답"
                              onFocus={() => moveMobileActiveIndex(itemGlobalIndex)}
                              onChange={(e) => onChangeAnswer(item.number, e.target.value)}
                              className="w-[110px] h-5.5 border border-gray-300 text-center font-mono font-bold text-[10px] focus:border-rose-500 focus:outline-hidden"
                            />
                          )}
                        </div>

                        <div className="w-3 text-center">
                          {mode === "create" ? (
                            userVal ? (
                              <span className="text-emerald-600 font-bold text-[10px]">✓</span>
                            ) : (
                              <span className="text-gray-300 text-[10px]">?</span>
                            )
                          ) : isGraded ? (
                            isCorrect ? (
                              <span className="text-emerald-700 font-bold">O</span>
                            ) : (
                              <span className="text-amber-600 font-bold">△</span>
                            )
                          ) : (
                            <span className="text-gray-300">-</span>
                          )}
                        </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* ────────────────────────────────────────────────────────
         [레이아웃 B] 모바일 전용 한 문항씩 카드 집중 뷰 (Thumb-Optimized)
         ──────────────────────────────────────────────────────── */}
      <div className="flex md:hidden flex-col w-full gap-3 pb-20 select-none">
        
        {mode === "create" && (
          <div className="bg-white border-2 border-slate-700 p-3 space-y-3 shadow-xs">
            <div className="grid grid-cols-1 gap-2 min-[380px]:grid-cols-2">
              <div>
                <label className="text-[10px] font-bold text-gray-500 block mb-0.5">시험지 이름(성명)</label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="시험명 입력"
                  className="h-11 w-full border border-gray-300 bg-slate-50 px-3 text-base font-bold focus:bg-white focus:outline-hidden min-[380px]:text-sm"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold text-gray-500 block mb-0.5">선택 과목 <span className="text-red-600">*</span></label>
                <input
                  type="text"
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder="과목 기입 필수"
                  className="h-11 w-full border border-gray-300 bg-slate-50 px-3 text-base font-bold focus:bg-white focus:outline-hidden min-[380px]:text-sm"
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-gray-200">
              <div className="flex items-center gap-2">
                <span className="text-[10px] text-gray-500 font-bold">마킹 완료도:</span>
                <span className="text-xs font-black text-slate-800">{answeredCount} / {answersList.length}</span>
              </div>
              {setQuestionCount && questionCount !== undefined && (
                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] text-gray-500 font-bold">총 문제수:</span>
                  <input
                    type="number"
                    value={questionCountValue}
                    onChange={(e) => handleQuestionCountInput(e.target.value)}
                    onBlur={restoreQuestionCountDraft}
                    className="h-10 w-16 border border-gray-300 bg-slate-50 text-center text-base font-bold"
                  />
                </div>
              )}
            </div>

            {setUnitMode && (setUnitConfig || (setUnitRowCount && setUnitName)) && (
              <div className="border-t border-gray-200 pt-3">
                <label className="flex h-11 items-center justify-between border border-slate-300 bg-slate-50 px-3">
                  <span className="text-xs font-black text-slate-700">단원 기능 켜기</span>
                  <input
                    type="checkbox"
                    checked={unitMode}
                    onChange={(event) => setUnitMode(event.target.checked)}
                    className="h-5 w-5 accent-[#214832]"
                  />
                </label>
                {unitMode && (
                  <div className="mt-2 space-y-2">
                    <div className="grid max-h-36 gap-2 overflow-y-auto pr-1">
                      {unitControls.map((unit, index) => (
                        <div key={index} className="grid grid-cols-[40px_minmax(0,1fr)_72px_40px] items-center gap-2 text-xs font-black text-slate-600">
                          <span>{index + 1}</span>
                          <input
                            type="text"
                            value={unit.name}
                            onChange={(event) =>
                              setUnitConfig
                                ? setUnitConfig(index, { ...unit, name: event.target.value })
                                : setUnitName?.(index, event.target.value)
                            }
                            placeholder="단원 이름"
                            className="h-10 border border-gray-300 bg-slate-50 px-3 text-sm font-black text-slate-800"
                          />
                          <input
                            type="number"
                            min={1}
                            value={unit.count}
                            onChange={(event) =>
                              setUnitConfig
                                ? setUnitConfig(index, { ...unit, count: Math.max(1, Number(event.target.value) || 1) })
                                : handleUnitRowCountInput(event.target.value)
                            }
                            className="h-10 border border-gray-300 bg-slate-50 text-center text-sm font-black"
                            aria-label={`${index + 1}단원 문제수`}
                          />
                          <button
                            type="button"
                            onClick={() => removeUnitConfig?.(index)}
                            disabled={!removeUnitConfig || unitControls.length <= 1}
                            className="h-10 border border-gray-300 bg-white text-base font-black text-red-700 disabled:opacity-30"
                            aria-label={`${index + 1}단원 삭제`}
                          >
                            -
                          </button>
                        </div>
                      ))}
                    </div>
                    {addUnitConfig && (
                      <button
                        type="button"
                        onClick={addUnitConfig}
                        className="h-10 w-full border border-[#214832] bg-[#eef6e9] text-xs font-black text-[#214832]"
                      >
                        단원 추가
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* 현재 집중 문항 마킹 카드 */}
        {answersList.length > 0 && (
          <div
            ref={activeMobileCardRef}
            className={`border-3 ${palette.primary} bg-white p-4 shadow-sm flex flex-col items-center justify-center relative min-h-[260px]`}
          >
            
            {/* 문항 헤더 */}
            <div className="absolute top-3 left-3 right-3 flex items-center justify-between gap-2">
              <div className="min-w-0">
                {answersList[activeIndex].unitName && (mode === "grading" || unitMode) && (
                  <p className="truncate text-[11px] font-black text-[#214832]">{answersList[activeIndex].unitName}</p>
                )}
                <span className={`text-base font-black ${palette.solidText}`}>
                  {getDisplayQuestionNumber(answersList[activeIndex], activeIndex)}번 문항
                </span>
              </div>
              {mode === "create" && onChangeKind && (
                <button
                  type="button"
                  onClick={() => {
                    const item = answersList[activeIndex];
                    const nextKind = item.kind === "choice" ? "short" : "choice";
                    onChangeKind(item.number, nextKind);
                  }}
                  className="h-9 shrink-0 bg-slate-100 px-3 text-xs font-bold text-gray-700 hover:bg-slate-200 cursor-pointer"
                >
                  {answersList[activeIndex].kind === "choice" ? "객관식" : "단답형"} 스위치
                </button>
              )}
            </div>

            {/* 마킹 카드 알리미 뱃지 (채점 완료 모드일 때 큼직하게 표출) */}
            {isGraded && mode === "grading" && (
              <div className="absolute top-12 right-3 font-black">
                {String(resultAnswers[answersList[activeIndex].number] ?? resultAnswers[String(answersList[activeIndex].number)] ?? "").trim() === answersList[activeIndex].answer.trim() ? (
                  <span className="text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-300 text-xs">O 정답</span>
                ) : (
                  <span className="text-amber-700 bg-amber-50 px-2 py-0.5 rounded-full border border-amber-300 text-xs">△ 오답</span>
                )}
              </div>
            )}

            {/* 실제 타겟 기입 버튼 세트 */}
            <div className="w-full flex justify-center py-8 mt-8">
              {answersList[activeIndex].kind === "choice" ? (
                <div className="grid w-full grid-cols-5 gap-2">
                  {[1, 2, 3, 4, 5].map((val) => {
                    const valStr = String(val);
                    const isSelected = (userAnswers[answersList[activeIndex].number] ?? "") === valStr;
                    const choiceDisabled = Boolean(getDisabledChoiceSet(answersList[activeIndex].number)?.has(valStr));
                    const questionLocked = isQuestionLocked(answersList[activeIndex].number);

                    return (
                      <button
                        key={val}
                        type="button"
                        disabled={questionLocked || choiceDisabled}
                        title={choiceDisabled ? "내가 선택했던 오답" : undefined}
                        onClick={() => handleMobileSelection(answersList[activeIndex].number, isSelected ? "" : valStr)}
                        className={`relative h-14 border-2 flex items-center justify-center text-lg font-black transition cursor-pointer ${
                          choiceDisabled
                            ? "border-gray-300 bg-gray-100 text-gray-400 opacity-60 line-through"
                            : isSelected
                            ? mode === "create"
                              ? "bg-black border-transparent text-white scale-110 shadow-md"
                              : `${palette.fillBg} border-transparent text-white scale-110 shadow-md`
                            : "border-gray-400 text-gray-700 bg-slate-50 hover:bg-slate-100 active:bg-slate-200"
                        }`}
                      >
                        {val}
                        {choiceDisabled && (
                          <span className="absolute inset-x-1 bottom-1 truncate text-[9px] font-black leading-none no-underline">
                            내가 선택
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="w-full max-w-xs">
                  <input
                    ref={mobileShortInputRef}
                    type="text"
                    data-omr-answer-input="true"
                    value={userAnswers[answersList[activeIndex].number] ?? ""}
                    disabled={isQuestionLocked(answersList[activeIndex].number)}
                    placeholder="단답 정답 입력"
                    onChange={(e) => onChangeAnswer(answersList[activeIndex].number, e.target.value)}
                    className="h-14 w-full border-2 border-slate-400 bg-slate-50 text-center font-mono text-lg font-bold focus:border-rose-500 focus:outline-hidden"
                  />
                </div>
              )}
            </div>

            {/* 좌우 이동 및 저장 단추 */}
            <div className="sticky bottom-3 z-20 mt-auto grid w-full grid-cols-[1fr_1.25fr_1fr] gap-2 border border-gray-200 bg-white p-2 shadow-lg">
              <button
                type="button"
                disabled={activeIndex === 0}
                onClick={() => moveMobileActiveIndex((prev) => Math.max(0, prev - 1))}
                className="h-11 border border-gray-300 bg-white px-2 text-xs font-bold text-gray-700 hover:bg-gray-50 disabled:opacity-30 disabled:pointer-events-none cursor-pointer"
              >
                &lt; 이전 문항
              </button>
              
              <button
                type="button"
                onClick={onAction}
                className={`h-11 px-2 text-xs font-black text-white ${palette.fillBg} cursor-pointer`}
              >
                {actionLabel ?? (mode === "create" ? "정답지 저장 💾" : isGraded ? "재채점 실행 🔄" : "즉시 채점 📝")}
              </button>

              <button
                type="button"
                disabled={activeIndex === answersList.length - 1}
                onClick={() => moveMobileActiveIndex((prev) => Math.min(answersList.length - 1, prev + 1))}
                className="h-11 border border-gray-300 bg-white px-2 text-xs font-bold text-gray-700 hover:bg-gray-50 disabled:opacity-30 disabled:pointer-events-none cursor-pointer"
              >
                다음 문항 &gt;
              </button>
            </div>
          </div>
        )}

        {/* 하단 미니맵 네비게이터 (바둑판식 20개 행렬 이동판) */}
        <div className="bg-white border border-[#cfd7cc] p-4">
          <p className="text-[10px] font-bold text-gray-500 mb-2.5">OMR 미니맵 (터치 시 빠른 슬롯 이동)</p>
          <div className="grid grid-cols-8 gap-2 max-h-[190px] overflow-y-auto pr-1 min-[420px]:grid-cols-10">
            {answersList.map((item, idx) => {
              const val = userAnswers[item.number] ?? "";
              const resultVal = resultAnswers[item.number] ?? resultAnswers[String(item.number)] ?? "";
              const isFilled = val.trim() !== "";
              const isCorrect = resultVal.trim() === item.answer.trim();
              const isCurrent = activeIndex === idx;
              const displayQuestionNumber = getDisplayQuestionNumber(item, idx);

              return (
                <button
                  key={item.number}
                  type="button"
                  onClick={() => moveMobileActiveIndex(idx)}
                  className={`aspect-square min-h-9 text-[10px] font-bold border transition flex items-center justify-center cursor-pointer ${
                    isCurrent
                      ? "ring-2 ring-slate-800 ring-offset-1 font-black"
                      : ""
                  } ${
                    isGraded && mode === "grading"
                      ? isCorrect
                        ? "bg-emerald-600 border-transparent text-white"
                        : "bg-amber-500 border-transparent text-white"
                      : isFilled
                      ? "bg-slate-700 border-transparent text-white"
                      : "border-gray-300 text-gray-600 bg-slate-50"
                  }`}
                >
                  {displayQuestionNumber}
                </button>
              );
            })}
          </div>
        </div>

      </div>

    </div>
  );
}
