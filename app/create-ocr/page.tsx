"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { auth } from "@/lib/firebase";
import { onAuthStateChanged, User } from "firebase/auth";
import { extractAnswersWithVision, saveAnswerSheet } from "@/app/actions";
import BidapLoading from "@/components/BidapLoading";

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

type ScanResult = {
  title: string;
  pageLabel: string;
  columns: number;
  answers: ExtractedAnswer[];
  warnings: string[];
  ocrText?: string;
};

type OcrPreviewItem = {
  name: string;
  size: number;
  type: string;
  url: string | null;
};

type OcrScanPiece = {
  file: File;
  result: ScanResult;
};

type SheetPurpose = "workbook" | "mock" | "exam";
type MockSubject = "korean" | "math" | "english" | "history" | "inquiry";
type MockMathGrade = "high12" | "high3";
type OcrScanMode = "quick" | "solution";

const MOCK_SUBJECTS: Array<{ value: MockSubject; label: string }> = [
  { value: "korean", label: "국어" },
  { value: "math", label: "수학" },
  { value: "english", label: "영어" },
  { value: "history", label: "한국사" },
  { value: "inquiry", label: "탐구" },
];

const MOCK_MATH_GRADE_LABELS: Record<MockMathGrade, string> = {
  high12: "고1·고2",
  high3: "고3",
};

function formatFileSize(bytes: number) {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)}KB`;
  return `${bytes}B`;
}

function formatSelectedFilesLabel(files: File[]) {
  const totalSize = files.reduce((sum, file) => sum + file.size, 0);
  if (files.length === 1) {
    return `${files[0].name} · ${formatFileSize(files[0].size)}`;
  }

  return `${files.length}개 파일 · ${formatFileSize(totalSize)} · ${files[0].name} 외 ${files.length - 1}개`;
}

function revokePreviewItems(items: OcrPreviewItem[]) {
  items.forEach((item) => {
    if (item.url) {
      URL.revokeObjectURL(item.url);
    }
  });
}

function isMathShortAnswer(questionNumber: number, grade: MockMathGrade) {
  if (grade === "high3") {
    return (questionNumber >= 16 && questionNumber <= 22) || questionNumber >= 29;
  }

  return questionNumber >= 21;
}

function applySheetPurposeRules(
  answers: ExtractedAnswer[],
  purpose: SheetPurpose,
  mockSubject: MockSubject,
  mockMathGrade: MockMathGrade,
) {
  if (purpose !== "mock") {
    return answers;
  }

  if (mockSubject === "math") {
    return answers.map((item) => ({
      ...item,
      kind: isMathShortAnswer(item.number, mockMathGrade) ? ("short" as const) : ("choice" as const),
    }));
  }

  return answers.map((item) => ({
    ...item,
    kind: "choice" as const,
  }));
}

function readFileAsDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

async function readImageAsOptimizedDataUrl(file: File) {
  if (!file.type.startsWith("image/")) {
    return readFileAsDataUrl(file);
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = objectUrl;
    await image.decode();

    const maxSide = 1600;
    const scale = Math.min(1, maxSide / Math.max(image.naturalWidth, image.naturalHeight));
    const width = Math.max(1, Math.round(image.naturalWidth * scale));
    const height = Math.max(1, Math.round(image.naturalHeight * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) {
      return readFileAsDataUrl(file);
    }

    context.drawImage(image, 0, 0, width, height);
    return canvas.toDataURL("image/jpeg", 0.86);
  } catch {
    return readFileAsDataUrl(file);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function getAutoOcrTitle(result: ScanResult) {
  const cleanTitle = result.title.trim();
  if (cleanTitle && cleanTitle !== "AI 빠답 스캔") {
    return cleanTitle;
  }

  return result.pageLabel?.trim()
    ? `OCR 정답지 ${result.pageLabel.trim()}`
    : "OCR 빠답 정답지";
}

type DetectedUnit = { name: string; count: number };

function summarizeDetectedUnits(answers: ExtractedAnswer[]): DetectedUnit[] {
  const units: DetectedUnit[] = [];

  for (const item of answers) {
    const name = item.unitName?.trim();
    if (!name) continue;

    const current = units.at(-1);
    if (!current || item.isUnitStart || current.name !== name) {
      units.push({ name, count: 1 });
      continue;
    }

    current.count += 1;
  }

  return units;
}

function getDisplayQuestionNumber(answers: ExtractedAnswer[], item: ExtractedAnswer, index: number) {
  if (!item.unitName) return item.number;

  const previousUnitStartIndex = answers
    .slice(0, index + 1)
    .map((candidate, candidateIndex) => ({ candidate, candidateIndex }))
    .filter(({ candidate }) => candidate.unitName === item.unitName && candidate.isUnitStart)
    .at(-1)?.candidateIndex;
  const unitStartIndex =
    previousUnitStartIndex ??
    answers.findIndex((candidate) => candidate.unitName === item.unitName);

  return unitStartIndex >= 0 ? index - unitStartIndex + 1 : item.number;
}

function inferColumnCount(answerCount: number) {
  return answerCount >= 80 ? 5 : answerCount >= 40 ? 4 : answerCount >= 20 ? 2 : 1;
}

function mergeOcrScanPieces(pieces: OcrScanPiece[], scanMode: OcrScanMode): ScanResult {
  if (pieces.length === 1) {
    return pieces[0].result;
  }

  const usedNumbers = new Set<number>();
  const mergedAnswers: ExtractedAnswer[] = [];
  let maxNumber = 0;

  pieces.forEach(({ result }) => {
    const hasOverlap = result.answers.some((item) => usedNumbers.has(item.number));
    const nextStartNumber = maxNumber + 1;

    result.answers.forEach((item, index) => {
      const nextNumber = hasOverlap ? nextStartNumber + index : item.number;
      usedNumbers.add(nextNumber);
      maxNumber = Math.max(maxNumber, nextNumber);
      mergedAnswers.push({
        ...item,
        number: nextNumber,
      });
    });
  });

  const columns = inferColumnCount(mergedAnswers.length);
  const perColumn = Math.max(1, Math.ceil(mergedAnswers.length / columns));
  const answers = mergedAnswers.map((item, index) => ({
    ...item,
    column: Math.floor(index / perColumn) + 1,
  }));
  const answerNumbers = answers.map((item) => item.number);
  const firstNumber = Math.min(...answerNumbers);
  const lastNumber = Math.max(...answerNumbers);
  const warningSet = new Set<string>();
  pieces.forEach(({ result }) => result.warnings.forEach((warning) => warningSet.add(warning)));
  const fileSummary = pieces.length <= 4
    ? pieces.map(({ file }) => file.name).join(", ")
    : `${pieces.slice(0, 3).map(({ file }) => file.name).join(", ")} 외 ${pieces.length - 3}개`;

  return {
    title: scanMode === "solution" ? `AI 해설지 스캔 ${pieces.length}장` : `AI 빠답 스캔 ${pieces.length}장`,
    pageLabel: `${firstNumber}-${lastNumber}`,
    columns,
    answers,
    warnings: [
      `${pieces.length}개 파일을 선택 순서대로 병합했습니다.`,
      `병합 파일: ${fileSummary}`,
      ...Array.from(warningSet),
    ],
    ocrText: JSON.stringify({
      mergedFiles: pieces.map(({ file, result }) => ({
        fileName: file.name,
        pageLabel: result.pageLabel,
        ocrText: result.ocrText,
      })),
    }),
  };
}

export default function CreateOcrPage() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  const [ocrStatus, setOcrStatus] = useState<"idle" | "scanning" | "ready">("idle");
  const [ocrProgress, setOcrProgress] = useState(0);
  const [ocrScanLabel, setOcrScanLabel] = useState("대기 중");
  const [ocrResult, setOcrResult] = useState<ScanResult | null>(null);
  const [ocrPreviewItems, setOcrPreviewItems] = useState<OcrPreviewItem[]>([]);
  const [ocrFileLabel, setOcrFileLabel] = useState("");
  const [ocrTitleInput, setOcrTitleInput] = useState("");
  const [saving, setSaving] = useState(false);
  const [ocrScanMode, setOcrScanMode] = useState<OcrScanMode>("quick");
  const [purpose, setPurpose] = useState<SheetPurpose>("workbook");
  const [mockSubject, setMockSubject] = useState<MockSubject>("math");
  const [mockMathGrade, setMockMathGrade] = useState<MockMathGrade>("high12");
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      if (!currentUser) {
        router.push("/");
      } else {
        setUser(currentUser);
        setLoading(false);
      }
    });
    return () => unsubscribe();
  }, [router]);

  useEffect(() => () => {
    revokePreviewItems(ocrPreviewItems);
  }, [ocrPreviewItems]);

  const runOcrProcessing = async (files: File[]) => {
    if (files.length === 0) return;

    setOcrStatus("scanning");
    setOcrScanLabel(ocrScanMode === "solution" ? "AI 해설지 스캔 준비 중" : "AI 빠답 스캔 준비 중");
    setOcrProgress(1);
    setOcrResult(null);

    try {
      const scanPieces: OcrScanPiece[] = [];

      for (let index = 0; index < files.length; index += 1) {
        const file = files[index];
        const filePrefix = files.length > 1 ? `${index + 1}/${files.length} · ` : "";
        const baseProgress = (index / files.length) * 100;

        if (file.size > 12 * 1024 * 1024) {
          throw new Error(`${file.name} 파일이 너무 큽니다. 12MB 이하 이미지/PDF로 업로드해 주세요.`);
        }

        setOcrProgress(Math.max(1, Math.round(baseProgress + 15 / files.length)));
        setOcrScanLabel(`${filePrefix}${file.type === "application/pdf" ? "PDF를 AI 입력으로 변환 중" : "파일을 AI 입력으로 변환 중"}`);
        const dataUrl = await readImageAsOptimizedDataUrl(file);
        setOcrProgress(Math.round(baseProgress + 35 / files.length));
        setOcrScanLabel(
          `${filePrefix}${
            ocrScanMode === "solution"
              ? "AI가 해설지에서 최종 정답만 찾는 중"
              : file.type === "application/pdf"
                ? "AI가 PDF 답지를 읽고 JSON으로 정리 중"
                : "AI가 이미지를 읽고 JSON 정답 데이터로 정리 중"
          }`,
        );
        const parsed = await extractAnswersWithVision({
          fileName: file.name,
          mimeType: file.type || "application/octet-stream",
          dataUrl,
          scanMode: ocrScanMode,
        });
        scanPieces.push({ file, result: parsed });
        setOcrProgress(Math.min(98, Math.round(((index + 1) / files.length) * 100)));
      }

      const parsed = mergeOcrScanPieces(scanPieces, ocrScanMode);
      setOcrResult(parsed);
      setOcrTitleInput((prev) => prev.trim() || getAutoOcrTitle(parsed));
      setOcrProgress(100);
      setOcrStatus("ready");
      setOcrScanLabel(files.length > 1 ? `${files.length}개 파일 스캔 완료` : "스캔 완료");
    } catch (e) {
      console.error(e);
      alert(e instanceof Error ? e.message : "AI 스캔 실패");
      setOcrStatus("idle");
    }
  };

  const handleSaveOcrSheet = async (options?: { useAutoTitle?: boolean }) => {
    if (!user || !ocrResult || saving) return;
    const finalTitle = options?.useAutoTitle
      ? ocrTitleInput.trim() || getAutoOcrTitle(ocrResult)
      : ocrTitleInput.trim();

    if (!finalTitle) {
      alert("정답지 타이틀 명칭을 기입해 주세요.");
      return;
    }

    setSaving(true);
    try {
      const normalizedAnswers = applySheetPurposeRules(
        ocrResult.answers,
        purpose,
        mockSubject,
        mockMathGrade,
      );
      const selectedSubject =
        MOCK_SUBJECTS.find((item) => item.value === mockSubject)?.label ?? ocrResult.pageLabel;
      const sheetPayload = {
        title: finalTitle,
        pageLabel: purpose === "mock" ? selectedSubject : ocrResult.pageLabel,
        columns: ocrResult.columns,
        answers: normalizedAnswers,
        warnings: [
          ...ocrResult.warnings,
          `용도: ${purpose === "workbook" ? "문제집" : purpose === "mock" ? "모의고사" : "시험지"}`,
          purpose === "mock" ? `모의고사 과목: ${selectedSubject}` : "",
          purpose === "mock" && mockSubject === "math"
            ? `수학 모의고사 ${MOCK_MATH_GRADE_LABELS[mockMathGrade]} 규칙에 따라 ${
                mockMathGrade === "high3" ? "16~22번, 29~30번" : "21~30번"
              }을 단답형으로 자동 설정했습니다.`
            : "",
        ].filter(Boolean),
        ocrText: ocrResult.ocrText,
        purpose,
        mockSubject: purpose === "mock" ? mockSubject : undefined,
        userId: user.uid,
      };

      const result = await saveAnswerSheet(sheetPayload);
      router.push(`/grading/${result.id}`);
    } catch (e) {
      console.error(e);
      alert("저장 오류가 발생했습니다.");
      setSaving(false);
    }
  };

  const handlePickedFiles = (fileList: FileList | File[] | null | undefined) => {
    const files = Array.from(fileList ?? []);
    if (files.length === 0) return;

    setOcrFileLabel(formatSelectedFilesLabel(files));
    setOcrPreviewItems((previous) => {
      revokePreviewItems(previous);
      return files.map((file) => ({
        name: file.name,
        size: file.size,
        type: file.type,
        url: file.type.startsWith("image/") ? URL.createObjectURL(file) : null,
      }));
    });
    void runOcrProcessing(files);
  };

  const detectedUnits = ocrResult ? summarizeDetectedUnits(ocrResult.answers) : [];

  if (loading) return <BidapLoading message="OCR 스캔 화면을 준비하는 중..." />;

  return (
    <main className="min-h-screen bg-[#f7f8f4] py-8 px-4 sm:px-6 lg:px-8">
      {saving && (
        <div className="fixed inset-0 z-50 bg-[#f7f8f4]/92">
          <BidapLoading message="스캔 결과를 정답지로 저장하는 중..." />
        </div>
      )}
      <div className="mx-auto max-w-4xl">
        <div className="mb-6 flex items-center justify-between">
          <h2 className="text-xl font-bold">AI 빠답 이미지/PDF 스캔</h2>
          <button
            onClick={() => router.push("/")}
            className="text-xs font-semibold text-[#566158] border border-[#cfd7cc] bg-white px-3 py-1.5 hover:bg-[#f1f4ef] cursor-pointer"
          >
            대시보드로 가기
          </button>
        </div>

        <div className="grid gap-6 md:grid-cols-[1fr_1.2fr]">
          <div className="border border-[#cfd7cc] bg-white p-5 flex flex-col gap-4">
            <div>
              <p className="text-xs font-black text-[#566158]">스캔 유형</p>
              <div className="mt-2 grid grid-cols-2 gap-2">
                {[
                  ["quick", "빠답"],
                  ["solution", "해설지"],
                ].map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setOcrScanMode(value as OcrScanMode)}
                    className={`h-10 rounded-xl border text-xs font-black transition ${
                      ocrScanMode === value
                        ? "border-[#214832] bg-[#214832] text-white"
                        : "border-[#cfd7cc] bg-[#f8fafc] text-[#566158] hover:bg-white"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="relative min-h-[300px] overflow-hidden border border-[#232a25] bg-[#1d241f] flex items-center justify-center">
              {ocrPreviewItems.length > 0 ? (
                <div className={`grid h-full min-h-[300px] w-full gap-2 bg-[#101612] p-2 ${ocrPreviewItems.length === 1 ? "grid-cols-1" : "grid-cols-2"}`}>
                  {ocrPreviewItems.slice(0, 4).map((item, index) => (
                    <div key={`${item.name}-${index}`} className="relative overflow-hidden bg-[#fbfcfa]">
                      {item.url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={item.url} alt={`${item.name} 미리보기`} className="h-full min-h-[136px] w-full object-cover" />
                      ) : (
                        <div className="flex h-full min-h-[136px] flex-col items-center justify-center gap-2 px-3 text-center">
                          <span className="rounded-full border border-[#cfd7cc] bg-white px-3 py-1 text-[11px] font-black text-[#214832]">
                            PDF
                          </span>
                          <span className="max-w-full truncate text-xs font-black text-[#566158]">{item.name}</span>
                        </div>
                      )}
                      <span className="absolute left-2 top-2 rounded-full bg-[#101612]/75 px-2 py-0.5 text-[10px] font-black text-white">
                        {index + 1}
                      </span>
                    </div>
                  ))}
                  {ocrPreviewItems.length > 4 && (
                    <div className="absolute bottom-3 right-3 rounded-full bg-[#101612]/80 px-3 py-1 text-xs font-black text-white">
                      +{ocrPreviewItems.length - 4}개 더
                    </div>
                  )}
                </div>
              ) : ocrFileLabel ? (
                <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-[#fbfcfa] px-4 text-center">
                  <span className="rounded-full border border-[#cfd7cc] bg-white px-3 py-1 text-[11px] font-black text-[#214832]">
                    PDF
                  </span>
                  <span className="max-w-full truncate text-xs font-black text-[#566158]">{ocrFileLabel}</span>
                </div>
              ) : (
                <span className="text-xs text-[#b9c3ba]">이미지/PDF 업로드 대기</span>
              )}

              {ocrStatus === "scanning" && (
                <div className="absolute inset-0 bg-[#101612]/70 p-4 flex flex-col justify-end">
                  <p className="text-xs text-white font-bold">{ocrScanLabel}</p>
                  <div className="mt-2 h-1.5 bg-white/10 w-full rounded-full overflow-hidden">
                    <div className="h-full bg-yellow-400" style={{ width: `${ocrProgress}%` }} />
                  </div>
                </div>
              )}
            </div>

            <input
              ref={cameraInputRef}
              className="hidden"
              type="file"
              accept="image/*"
              capture="environment"
              onChange={(e) => {
                handlePickedFiles(e.target.files);
                e.currentTarget.value = "";
              }}
            />
            <input
              ref={fileInputRef}
              className="hidden"
              type="file"
              accept="image/*,application/pdf,.pdf"
              multiple
              onChange={(e) => {
                handlePickedFiles(e.target.files);
                e.currentTarget.value = "";
              }}
            />
            <div className="grid gap-2 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => cameraInputRef.current?.click()}
                className="h-11 bg-[#17201b] hover:bg-[#29372f] text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
              >
                카메라로 촬영해서 AI 스캔
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="h-11 border border-[#214832] bg-[#eef6e9] text-xs font-black text-[#214832] hover:bg-[#dff3e2] cursor-pointer"
              >
                파일 여러 장 선택해서 AI 스캔
              </button>
            </div>
            <p className="text-[11px] font-bold leading-5 text-[#667067]">
              여러 장을 선택하면 선택한 순서대로 인식해 하나의 정답지로 합칩니다. iPad 카메라가 검게 보이면 파일 선택을 사용해 주세요.
            </p>
          </div>

          <div className="border border-[#cfd7cc] bg-white p-5 flex flex-col justify-between">
            <div>
              <h3 className="font-bold text-sm text-[#101612]">
                {ocrScanMode === "solution" ? "AI 추출 해설지 정답" : "AI 추출 빠답 목록"}
              </h3>
              {ocrResult ? (
                <div className="mt-3">
                  <label className="block text-xs font-bold text-[#566158] mb-1">정답지 타이틀</label>
                  <input
                    type="text"
                    value={ocrTitleInput}
                    onChange={(e) => setOcrTitleInput(e.target.value)}
                    placeholder="예: 수능 평가원 수학B형"
                    className="w-full border border-[#cfd7cc] px-2 py-1.5 text-xs font-semibold"
                  />

                  <div className="mt-4 border-t border-[#dfe4dc] pt-3">
                    <p className="text-xs font-black text-[#566158]">정답지 용도</p>
                    <div className="mt-2 grid grid-cols-3 gap-2">
                      {[
                        ["workbook", "문제집"],
                        ["mock", "모의고사"],
                        ["exam", "시험지"],
                      ].map(([value, label]) => (
                        <button
                          key={value}
                          type="button"
                          onClick={() => setPurpose(value as SheetPurpose)}
                          className={`h-9 border text-[11px] font-black transition ${
                            purpose === value
                              ? "border-[#214832] bg-[#214832] text-white"
                              : "border-[#cfd7cc] bg-[#f8fafc] text-[#566158] hover:bg-white"
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>

                    {purpose === "mock" && (
                      <>
                        <label className="mt-3 block text-xs font-black text-[#566158]">
                          모의고사 과목
                        </label>
                        <select
                          value={mockSubject}
                          onChange={(event) => setMockSubject(event.target.value as MockSubject)}
                          className="mt-1 h-9 w-full border border-[#cfd7cc] bg-[#f8fafc] px-2 text-xs font-black text-[#1e293b] focus:outline-hidden"
                        >
                          {MOCK_SUBJECTS.map((item) => (
                            <option key={item.value} value={item.value}>
                              {item.label}
                            </option>
                          ))}
                        </select>
                        {mockSubject === "math" && (
                          <div className="mt-2">
                            <p className="text-[11px] font-black text-[#566158]">수학 학년 구성</p>
                            <div className="mt-1 grid grid-cols-2 gap-2">
                              {Object.entries(MOCK_MATH_GRADE_LABELS).map(([value, label]) => (
                                <button
                                  key={value}
                                  type="button"
                                  onClick={() => setMockMathGrade(value as MockMathGrade)}
                                  className={`h-9 border text-[11px] font-black transition ${
                                    mockMathGrade === value
                                      ? "border-[#214832] bg-[#214832] text-white"
                                      : "border-[#cfd7cc] bg-[#f8fafc] text-[#566158] hover:bg-white"
                                  }`}
                                >
                                  {label}
                                </button>
                              ))}
                            </div>
                            <p className="mt-2 text-[11px] font-semibold text-[#214832]">
                              {mockMathGrade === "high3"
                                ? "저장 시 16~22번, 29~30번이 단답형으로 보정됩니다."
                                : "저장 시 21~30번이 단답형으로 보정됩니다."}
                            </p>
                          </div>
                        )}
                      </>
                    )}
                  </div>

                  {detectedUnits.length > 0 && (
                    <div className="mt-4 border-t border-[#dfe4dc] pt-3">
                      <p className="text-xs font-semibold text-[#566158]">
                        인식된 단원 {detectedUnits.length}개
                      </p>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {detectedUnits.map((unit, index) => (
                          <span
                            key={`${unit.name}-${index}`}
                            className="inline-flex items-center gap-1 border border-[#cfe0d3] bg-[#eef6e9] px-2 py-1 text-[11px] font-black text-[#214832]"
                          >
                            {unit.name}
                            <span className="font-bold text-[#4d7a5e]">· 1-{unit.count}번 ({unit.count})</span>
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="mt-4 border-t border-[#dfe4dc] pt-3">
                    <p className="text-xs font-semibold text-[#566158]">확인 문항 개수: {ocrResult.answers.length}개</p>
                    <div className="mt-2 max-h-[160px] overflow-y-auto border border-[#dfe4dc] p-2 bg-[#fbfcfa] grid grid-cols-4 gap-1">
                      {ocrResult.answers.map((item, index) => (
                        <div key={item.number} className="text-[11px] font-mono border border-slate-100 p-1 flex justify-between bg-white">
                          <span>{getDisplayQuestionNumber(ocrResult.answers, item, index)}번</span>
                          <span className="font-bold text-[#214832]">{item.answer}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              ) : (
                <p className="mt-4 text-xs text-[#667067]">
                  {ocrScanMode === "solution"
                    ? "해설지 이미지/PDF를 올리면 AI가 풀이에서 최종 정답만 추출합니다."
                    : "빠답 이미지/PDF를 올리면 AI가 직접 읽고 문항 번호와 답만 JSON으로 추출합니다."}
                </p>
              )}
            </div>

            {ocrResult && (
              <div className="mt-6 grid gap-2 sm:grid-cols-[1.2fr_1fr]">
                <button
                  type="button"
                  onClick={() => void handleSaveOcrSheet({ useAutoTitle: true })}
                  disabled={saving}
                  className="h-12 border border-[#214832] bg-[#214832] px-3 text-sm font-black text-white hover:bg-[#153021] cursor-pointer disabled:cursor-wait disabled:opacity-70"
                >
                  OCR 결과 바로 답지로 올리기
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveOcrSheet()}
                  disabled={saving}
                  className="h-12 border border-[#214832] bg-[#eef6e9] px-3 text-xs font-black text-[#214832] hover:bg-[#dff3e2] cursor-pointer disabled:cursor-wait disabled:opacity-70"
                >
                  제목 확인 후 저장
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}
