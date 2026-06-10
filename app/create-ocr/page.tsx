"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { auth } from "@/lib/firebase";
import { onAuthStateChanged, User } from "firebase/auth";
import { extractAnswersWithVision, saveAnswerSheet } from "@/app/actions";

type ExtractedAnswer = {
  number: number;
  answer: string;
  kind: "choice" | "short";
  confidence: number;
  column: number;
};

type ScanResult = {
  title: string;
  pageLabel: string;
  columns: number;
  answers: ExtractedAnswer[];
  warnings: string[];
  ocrText?: string;
};

type SheetPurpose = "workbook" | "mock" | "exam";
type MockSubject = "korean" | "math" | "english" | "history" | "inquiry";
type MockMathGrade = "high12" | "high3";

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

function normalizeOcrDigit(value: string) {
  return value.replace(/[①②③④⑤]/g, (match) => {
    return { "①": "1", "②": "2", "③": "3", "④": "4", "⑤": "5" }[match] ?? match;
  });
}

function buildScanResultFromOcrText(text: string, fallbackTitle: string): ScanResult {
  const normalizedText = normalizeOcrDigit(text)
    .replace(/[|()[\]{}:;,]/g, " ")
    .replace(/[^\d./+\-\s]/g, " ");
  const tokens = normalizedText.match(/\d+(?:[./+\-]\d+)*/g) ?? [];
  const answers: ExtractedAnswer[] = [];

  for (let index = 0; index < tokens.length - 1; index += 2) {
    const number = Number(tokens[index]);
    const answer = tokens[index + 1];
    if (!Number.isInteger(number) || number <= 0 || !answer) continue;

    answers.push({
      number,
      answer,
      kind: /^[1-5]$/.test(answer) ? "choice" : "short",
      confidence: 65,
      column: Math.floor(answers.length / 20) + 1,
    });
  }

  const sortedAnswers = answers
    .filter((item, index, list) => list.findIndex((candidate) => candidate.number === item.number) === index)
    .sort((left, right) => left.number - right.number);

  if (sortedAnswers.length < 3) {
    throw new Error("로컬 OCR로 정답 번호를 충분히 읽지 못했습니다. 정답표를 더 크게, 수평에 가깝게 찍어 주세요.");
  }

  const inferredColumns = sortedAnswers.length >= 80 ? 5 : sortedAnswers.length >= 40 ? 4 : sortedAnswers.length >= 20 ? 2 : 1;

  return {
    title: fallbackTitle.replace(/\.[^.]+$/, "") || "로컬 OCR 빠답 스캔",
    pageLabel: `${sortedAnswers[0].number}-${sortedAnswers[sortedAnswers.length - 1].number}`,
    columns: inferredColumns,
    answers: sortedAnswers.map((item, index) => ({
      ...item,
      column: Math.floor(index / Math.max(1, Math.ceil(sortedAnswers.length / inferredColumns))) + 1,
    })),
    warnings: [
      "Chipp API 제한으로 브라우저 로컬 OCR을 사용했습니다. 저장 전 번호와 답을 꼭 확인해 주세요.",
      "로컬 OCR은 흐린 사진, 기울어진 표, 작은 원문자에서 오인식이 있을 수 있습니다.",
    ],
    ocrText: text,
  };
}

async function extractAnswersWithLocalOcr(file: File, onProgress: (progress: number, label: string) => void) {
  if (!file.type.startsWith("image/")) {
    throw new Error("현재 PDF 로컬 OCR은 지원하지 않습니다. PDF는 이미지로 캡처해서 올리거나 Chipp 유료 플랜을 연결해 주세요.");
  }

  onProgress(42, "Chipp 제한 감지: 로컬 OCR 엔진 준비 중");
  const Tesseract = await import("tesseract.js");
  const worker = await Tesseract.createWorker("eng", undefined, {
    logger: (message) => {
      if (message.status === "recognizing text") {
        onProgress(50 + Math.round(message.progress * 42), "브라우저에서 빠답 숫자를 읽는 중");
      }
    },
  });

  try {
    await worker.setParameters({
      tessedit_pageseg_mode: Tesseract.PSM.SPARSE_TEXT,
      tessedit_char_whitelist: "0123456789①②③④⑤./+- ",
      preserve_interword_spaces: "1",
    });
    const result = await worker.recognize(file);
    return buildScanResultFromOcrText(result.data.text, file.name);
  } finally {
    await worker.terminate();
  }
}

export default function CreateOcrPage() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  const [ocrStatus, setOcrStatus] = useState<"idle" | "scanning" | "ready">("idle");
  const [ocrProgress, setOcrProgress] = useState(0);
  const [ocrScanLabel, setOcrScanLabel] = useState("대기 중");
  const [ocrResult, setOcrResult] = useState<ScanResult | null>(null);
  const [ocrPreviewUrl, setOcrPreviewUrl] = useState<string | null>(null);
  const [ocrTitleInput, setOcrTitleInput] = useState("");
  const [saving, setSaving] = useState(false);
  const [purpose, setPurpose] = useState<SheetPurpose>("workbook");
  const [mockSubject, setMockSubject] = useState<MockSubject>("math");
  const [mockMathGrade, setMockMathGrade] = useState<MockMathGrade>("high12");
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

  const runOcrProcessing = async (file: File) => {
    setOcrStatus("scanning");
    setOcrScanLabel("AI 빠답 스캔 준비 중");
    setOcrProgress(1);
    setOcrResult(null);

    try {
      if (file.size > 12 * 1024 * 1024) {
        throw new Error("파일이 너무 큽니다. 12MB 이하 이미지/PDF로 업로드해 주세요.");
      }

      setOcrProgress(15);
      setOcrScanLabel("파일을 AI 입력으로 변환 중");
      const dataUrl = await readFileAsDataUrl(file);
      setOcrProgress(35);
      setOcrScanLabel("AI가 빠답 번호와 답만 추출 중");
      let parsed: ScanResult;
      try {
        parsed = await extractAnswersWithVision({
          fileName: file.name,
          mimeType: file.type || "application/octet-stream",
          dataUrl,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : "";
        if (!message.startsWith("CHIPP_PAID_PLAN_REQUIRED::")) {
          throw error;
        }
        parsed = await extractAnswersWithLocalOcr(file, (progress, label) => {
          setOcrProgress(progress);
          setOcrScanLabel(label);
        });
      }
      setOcrResult(parsed);
      setOcrProgress(100);
      setOcrStatus("ready");
      setOcrScanLabel("스캔 완료");
    } catch (e) {
      console.error(e);
      alert(e instanceof Error ? e.message : "이미지/PDF AI 스캔 실패");
      setOcrStatus("idle");
    }
  };

  const handleSaveOcrSheet = async () => {
    if (!user || !ocrResult || saving) return;
    if (!ocrTitleInput.trim()) {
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
        title: ocrTitleInput,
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

  if (loading) return null;

  return (
    <main className="min-h-screen bg-[#f7f8f4] py-8 px-4 sm:px-6 lg:px-8">
      {saving && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#f7f8f4]/90">
          <div className="flex flex-col items-center gap-4">
            <div className="h-12 w-12 animate-spin rounded-full border-4 border-[#cfd7cc] border-t-[#214832]" />
            <p className="text-sm font-black text-[#214832]">정답지를 저장하고 채점 화면으로 이동 중...</p>
          </div>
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
            <div className="relative min-h-[300px] overflow-hidden border border-[#232a25] bg-[#1d241f] flex items-center justify-center">
              {ocrPreviewUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={ocrPreviewUrl} alt="지면 사진" className="w-full h-full object-cover" />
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
              ref={fileInputRef}
              className="hidden"
              type="file"
              accept="image/*,application/pdf"
              capture="environment"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) {
                  setOcrPreviewUrl(file.type.startsWith("image/") ? URL.createObjectURL(file) : null);
                  void runOcrProcessing(file);
                }
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="h-11 bg-[#17201b] hover:bg-[#29372f] text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
            >
              이미지/PDF 선택해서 AI 스캔
            </button>
          </div>

          <div className="border border-[#cfd7cc] bg-white p-5 flex flex-col justify-between">
            <div>
              <h3 className="font-bold text-sm text-[#101612]">AI 추출 빠답 목록</h3>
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

                  <div className="mt-4 border-t border-[#dfe4dc] pt-3">
                    <p className="text-xs font-semibold text-[#566158]">확인 문항 개수: {ocrResult.answers.length}개</p>
                    <div className="mt-2 max-h-[160px] overflow-y-auto border border-[#dfe4dc] p-2 bg-[#fbfcfa] grid grid-cols-4 gap-1">
                      {ocrResult.answers.map((item) => (
                        <div key={item.number} className="text-[11px] font-mono border border-slate-100 p-1 flex justify-between bg-white">
                          <span>{item.number}번</span>
                          <span className="font-bold text-[#214832]">{item.answer}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              ) : (
                <p className="mt-4 text-xs text-[#667067]">빠답 이미지나 PDF를 올리면 AI가 문항 번호와 답만 JSON으로 추출합니다.</p>
              )}
            </div>

            {ocrResult && (
              <button
                onClick={handleSaveOcrSheet}
                disabled={saving}
                className="mt-6 h-11 bg-[#214832] hover:bg-[#153021] text-white text-xs font-bold cursor-pointer disabled:cursor-wait disabled:opacity-70"
              >
                정답 정보를 저장하고 OMR 채점 패널 활성화
              </button>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}
