"use server";

import { randomBytes } from "crypto";
import { neon } from "@neondatabase/serverless";

const databaseUrl = process.env.DATABASE_URL;
let ensureTablesPromise: Promise<void> | null = null;
const SCHEMA_VERSION = "2026-06-10-rooms-v1";

type StoredAnswer = {
  number: number;
  answer: string;
  kind: "choice" | "short";
  confidence: number;
  column: number;
};

type SheetPurpose = "workbook" | "mock" | "exam";
type MockSubject = "korean" | "math" | "english" | "history" | "inquiry";
type VisionExtractedAnswer = {
  number: number;
  answer: string | number;
  kind?: "choice" | "short";
};

function createShareToken() {
  return randomBytes(9).toString("base64url");
}

function createInviteToken() {
  return randomBytes(8).toString("base64url");
}

function stripJsonFence(text: string) {
  return text
    .trim()
    .replace(/^```(?:json)?/i, "")
    .replace(/```$/i, "")
    .trim();
}

function pickJsonObject(text: string) {
  const cleanText = stripJsonFence(text);
  const start = cleanText.indexOf("{");
  const end = cleanText.lastIndexOf("}");
  if (start >= 0 && end > start) {
    return cleanText.slice(start, end + 1);
  }
  return cleanText;
}

function normalizeVisionAnswers(rawAnswers: VisionExtractedAnswer[]) {
  return rawAnswers
    .map((item, index) => {
      const number = Number(item.number);
      const answer = String(item.answer ?? "").replace(/[①②③④⑤]/g, (match) => {
        return { "①": "1", "②": "2", "③": "3", "④": "4", "⑤": "5" }[match] ?? match;
      }).replace(/[^\d./+-]/g, "");

      if (!Number.isFinite(number) || number <= 0 || !answer) {
        return null;
      }

      return {
        number,
        answer,
        kind: item.kind ?? (/^[1-5]$/.test(answer) ? ("choice" as const) : ("short" as const)),
        confidence: 92,
        column: Math.floor(index / 20) + 1,
      };
    })
    .filter((item): item is StoredAnswer => Boolean(item))
    .sort((left, right) => left.number - right.number);
}

function getDb() {
  if (!databaseUrl) {
    throw new Error("DATABASE_URL 환경 변수가 유실되었습니다. .env.local을 검수하세요.");
  }
  return neon(databaseUrl);
}

async function isAdminEmail(email: string | null | undefined) {
  if (!email) return false;
  const sql = getDb();
  const rows = await sql`
    SELECT id
    FROM admins
    WHERE LOWER(email) = LOWER(${email})
    LIMIT 1
  `;
  return rows.length > 0;
}

async function assertAdminEmail(email: string | null | undefined) {
  await ensureTables();
  if (!(await isAdminEmail(email))) {
    throw new Error("관리자 권한이 없습니다. admins 테이블에 이메일을 추가해 주세요.");
  }
}

// 0. 3개 분할 테이블 자동 생성 및 외래키(Cascading) 규칙 적용
async function setupTables() {
  const sql = getDb();

  await sql`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version VARCHAR(100) PRIMARY KEY,
      applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `;

  const appliedMigration = await sql`
    SELECT version
    FROM schema_migrations
    WHERE version = ${SCHEMA_VERSION}
    LIMIT 1
  `;

  if (appliedMigration.length > 0) {
    return;
  }
  
  // 1. users 테이블 (프로필 전용)
  await sql`
    CREATE TABLE IF NOT EXISTS users (
      id VARCHAR(128) PRIMARY KEY, -- Firebase UID
      email VARCHAR(255),
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `;

  // 2. answer_sheets 테이블 (정답지 원본 보관)
  await sql`
    CREATE TABLE IF NOT EXISTS answer_sheets (
      id SERIAL PRIMARY KEY,
      title VARCHAR(255) NOT NULL,
      page_label VARCHAR(50),
      columns INTEGER,
      answers JSONB NOT NULL,
      warnings JSONB,
      ocr_text TEXT,
      purpose VARCHAR(20) DEFAULT 'workbook',
      mock_subject VARCHAR(20),
      default_score_points JSONB,
      is_shared BOOLEAN DEFAULT FALSE,
      share_token VARCHAR(64),
      share_blocked BOOLEAN DEFAULT FALSE,
      imported_from_share BOOLEAN DEFAULT FALSE,
      shared_at TIMESTAMP,
      user_id VARCHAR(128) NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT fk_sheet_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
  `;

  // 3. user_progress 테이블 (진척도 전용 분리 테이블)
  await sql`
    CREATE TABLE IF NOT EXISTS user_progress (
      id VARCHAR(255) PRIMARY KEY, -- "user_id_sheet_id" 합성 고유 키
      user_id VARCHAR(128) NOT NULL,
      sheet_id INTEGER NOT NULL,
      user_answers JSONB NOT NULL, -- { "1": "3", "2": "5" } 형태의 유저 답안 마킹 정보
      score_points JSONB,
      is_graded BOOLEAN DEFAULT FALSE,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT fk_progress_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      CONSTRAINT fk_progress_sheet FOREIGN KEY (sheet_id) REFERENCES answer_sheets(id) ON DELETE CASCADE
    );
  `;

  await sql`
    ALTER TABLE user_progress
    ADD COLUMN IF NOT EXISTS score_points JSONB;
  `;

  await sql`
    ALTER TABLE answer_sheets
    ADD COLUMN IF NOT EXISTS purpose VARCHAR(20) DEFAULT 'workbook';
  `;

  await sql`
    ALTER TABLE answer_sheets
    ADD COLUMN IF NOT EXISTS mock_subject VARCHAR(20);
  `;

  await sql`
    ALTER TABLE answer_sheets
    ADD COLUMN IF NOT EXISTS default_score_points JSONB;
  `;

  await sql`
    ALTER TABLE answer_sheets
    ADD COLUMN IF NOT EXISTS is_shared BOOLEAN DEFAULT FALSE;
  `;

  await sql`
    ALTER TABLE answer_sheets
    ADD COLUMN IF NOT EXISTS share_token VARCHAR(64);
  `;

  await sql`
    ALTER TABLE answer_sheets
    ADD COLUMN IF NOT EXISTS share_blocked BOOLEAN DEFAULT FALSE;
  `;

  await sql`
    ALTER TABLE answer_sheets
    ADD COLUMN IF NOT EXISTS imported_from_share BOOLEAN DEFAULT FALSE;
  `;

  await sql`
    ALTER TABLE answer_sheets
    ADD COLUMN IF NOT EXISTS shared_at TIMESTAMP;
  `;

  await sql`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_answer_sheets_share_token
    ON answer_sheets (share_token)
    WHERE share_token IS NOT NULL;
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS idx_answer_sheets_user_id
    ON answer_sheets (user_id);
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS idx_answer_sheets_shared_lookup
    ON answer_sheets (is_shared, share_blocked, shared_at DESC);
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS idx_answer_sheets_owner_shared
    ON answer_sheets (user_id, is_shared, share_blocked, shared_at DESC);
  `;

  await sql`
    UPDATE answer_sheets
    SET imported_from_share = TRUE
    WHERE title LIKE '[공유] %'
      AND COALESCE(imported_from_share, false) = false;
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS idx_user_progress_user_sheet
    ON user_progress (user_id, sheet_id);
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS idx_user_progress_sheet_id
    ON user_progress (sheet_id);
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS admins (
      id SERIAL PRIMARY KEY,
      email VARCHAR(255) UNIQUE NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `;

  await sql`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_admins_lower_email
    ON admins (LOWER(email));
  `;

  const bootstrapAdmins = (process.env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);

  for (const email of bootstrapAdmins) {
    await sql`
      INSERT INTO admins (email)
      VALUES (${email})
      ON CONFLICT DO NOTHING
    `;
  }

  await sql`
    CREATE TABLE IF NOT EXISTS shared_sheet_reports (
      id SERIAL PRIMARY KEY,
      sheet_id INTEGER NOT NULL,
      reporter_user_id VARCHAR(128),
      reason TEXT NOT NULL,
      status VARCHAR(20) DEFAULT 'pending',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      reviewed_at TIMESTAMP,
      CONSTRAINT fk_report_sheet FOREIGN KEY (sheet_id) REFERENCES answer_sheets(id) ON DELETE CASCADE
    );
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS study_rooms (
      id SERIAL PRIMARY KEY,
      name VARCHAR(255) NOT NULL,
      invite_token VARCHAR(64) UNIQUE NOT NULL,
      owner_user_id VARCHAR(128) NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT fk_room_owner FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE
    );
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS room_members (
      room_id INTEGER NOT NULL,
      user_id VARCHAR(128) NOT NULL,
      role VARCHAR(20) DEFAULT 'member',
      joined_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (room_id, user_id),
      CONSTRAINT fk_room_member_room FOREIGN KEY (room_id) REFERENCES study_rooms(id) ON DELETE CASCADE,
      CONSTRAINT fk_room_member_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS room_sheets (
      id SERIAL PRIMARY KEY,
      room_id INTEGER NOT NULL,
      sheet_id INTEGER NOT NULL,
      assigned_by_user_id VARCHAR(128) NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT uq_room_sheet UNIQUE (room_id, sheet_id),
      CONSTRAINT fk_room_sheet_room FOREIGN KEY (room_id) REFERENCES study_rooms(id) ON DELETE CASCADE,
      CONSTRAINT fk_room_sheet_sheet FOREIGN KEY (sheet_id) REFERENCES answer_sheets(id) ON DELETE CASCADE,
      CONSTRAINT fk_room_sheet_assigner FOREIGN KEY (assigned_by_user_id) REFERENCES users(id) ON DELETE CASCADE
    );
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS idx_study_rooms_invite_token
    ON study_rooms (invite_token);
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS idx_room_members_user_id
    ON room_members (user_id);
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS idx_room_sheets_room_id
    ON room_sheets (room_id, created_at DESC);
  `;

  await sql`
    INSERT INTO schema_migrations (version)
    VALUES (${SCHEMA_VERSION})
    ON CONFLICT DO NOTHING
  `;
}

async function ensureTables() {
  if (!ensureTablesPromise) {
    ensureTablesPromise = setupTables().catch((error) => {
      ensureTablesPromise = null;
      throw error;
    });
  }

  return ensureTablesPromise;
}

// 1. 유저 로그인 시 데이터베이스 프로필 가입/갱신 동기화
export async function syncUserSession(userId: string, email: string | null) {
  await ensureTables();
  const sql = getDb();

  await sql`
    INSERT INTO users (id, email)
    VALUES (${userId}, ${email})
    ON CONFLICT (id) DO UPDATE
    SET email = EXCLUDED.email
  `;
}

export async function extractAnswersWithVision(data: {
  fileName: string;
  mimeType: string;
  dataUrl: string;
}) {
  const apiKey = process.env.CHIPP_API_KEY;
  const model = process.env.CHIPP_MODEL ?? "radiant-spinning-dragon-dpgp";
  if (!apiKey) {
    throw new Error("CHIPP_API_KEY 환경 변수가 없습니다.");
  }

  const prompt = [
    "이미지 또는 PDF에 있는 빠른정답/정답표에서 문항 번호와 답만 추출해.",
    "문제 해설, 질문 본문, 보기 글자는 무시해.",
    "동그라미 숫자 ①②③④⑤는 1~5로 변환해.",
    "문항 번호가 1번부터 시작하지 않을 수 있고, 표가 여러 열일 수 있어. 보이는 번호 그대로 사용해.",
    "답이 객관식이면 kind는 choice, 숫자/분수/기호 답이면 short로 둬.",
    "반드시 JSON 객체만 답해. 다른 설명 금지.",
    '형식: {"title":"문서 제목 또는 빠른정답","pageLabel":"과목/범위","answers":[{"number":1,"answer":"5","kind":"choice"}],"warnings":[]}',
  ].join("\n");
  const requestContent = [
    prompt,
    "",
    `파일명: ${data.fileName}`,
    `MIME: ${data.mimeType}`,
    "아래 첨부 데이터 URL 이미지를 직접 판독해서 JSON만 반환해.",
    data.dataUrl,
  ].join("\n");

  const response = await fetch("https://build.chipp.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      messages: [
        {
          role: "user",
          content: requestContent,
        },
      ],
    }),
  });

  if (!response.ok) {
    const errorText = await response.text();
    if (response.status === 401 && errorText.includes("paid plan")) {
      throw new Error("CHIPP_PAID_PLAN_REQUIRED::Chipp 유료 플랜이 아니라 로컬 OCR로 전환합니다.");
    }
    throw new Error(`AI 스캔 실패: ${response.status} ${errorText.slice(0, 300)}`);
  }

  const result = await response.json();
  const content = String(result.choices?.[0]?.message?.content ?? "");
  if (!content.trim()) {
    throw new Error("AI가 빈 응답을 반환했습니다.");
  }

  let parsed: {
    title?: string;
    pageLabel?: string;
    answers?: VisionExtractedAnswer[];
    warnings?: string[];
  };

  try {
    parsed = JSON.parse(pickJsonObject(content));
  } catch (error) {
    console.error(content, error);
    throw new Error("AI 응답을 JSON으로 해석하지 못했습니다.");
  }

  const answers = normalizeVisionAnswers(parsed.answers ?? []);
  if (answers.length === 0) {
    throw new Error("추출된 정답 번호가 없습니다. 더 선명한 이미지로 다시 시도해 주세요.");
  }

  const inferredColumns = answers.length >= 80 ? 5 : answers.length >= 40 ? 4 : answers.length >= 20 ? 2 : 1;
  const perColumn = Math.max(1, Math.ceil(answers.length / inferredColumns));
  const answersWithColumns = answers.map((item, index) => ({
    ...item,
    column: Math.floor(index / perColumn) + 1,
  }));

  return {
    title: parsed.title?.trim() || "AI 빠답 스캔",
    pageLabel: parsed.pageLabel?.trim() || `${answersWithColumns[0].number}-${answersWithColumns[answersWithColumns.length - 1].number}`,
    columns: inferredColumns,
    answers: answersWithColumns,
    warnings: [
      "AI 이미지/PDF 스캔으로 추출했습니다. 저장 전 번호와 답을 확인해 주세요.",
      ...(parsed.warnings ?? []),
    ],
    ocrText: content,
  };
}

// 2. 새로운 정답지 등록
export async function saveAnswerSheet(data: {
  title: string;
  pageLabel: string;
  columns: number;
  answers: StoredAnswer[];
  warnings: string[];
  ocrText?: string;
  purpose?: SheetPurpose;
  mockSubject?: MockSubject;
  defaultScorePoints?: Record<number, number>;
  userId: string;
}) {
  await ensureTables();
  const sql = getDb();

  // 방어 코드: users에 유저가 없을 경우 가입 선행
  await sql`
    INSERT INTO users (id, email)
    VALUES (${data.userId}, null)
    ON CONFLICT (id) DO NOTHING
  `;

  const result = await sql`
    INSERT INTO answer_sheets (title, page_label, columns, answers, warnings, ocr_text, purpose, mock_subject, default_score_points, user_id)
    VALUES (
      ${data.title}, 
      ${data.pageLabel}, 
      ${data.columns}, 
      ${JSON.stringify(data.answers)}, 
      ${JSON.stringify(data.warnings)}, 
      ${data.ocrText || null}, 
      ${data.purpose ?? "workbook"},
      ${data.mockSubject ?? null},
      ${data.defaultScorePoints ? JSON.stringify(data.defaultScorePoints) : null},
      ${data.userId}
    )
    RETURNING id, title, page_label as "pageLabel", columns, answers, warnings, ocr_text as "ocrText", purpose, mock_subject as "mockSubject", default_score_points as "defaultScorePoints", user_id as "userId", created_at as "createdAt"
  `;

  return result[0];
}

// 3. 소유한 정답지 리스트 수집
export async function getUserSheets(userId: string) {
  await ensureTables();
  const sql = getDb();

  const rows = await sql`
    SELECT
      s.id,
      s.title,
      s.page_label as "pageLabel",
      s.columns,
      s.answers,
      s.warnings,
      s.ocr_text as "ocrText",
      CASE
        WHEN s.warnings::text LIKE '%모의고사%' THEN 'mock'
        WHEN s.warnings::text LIKE '%시험지%' THEN 'exam'
        WHEN s.warnings::text LIKE '%문제집%' THEN 'workbook'
        ELSE COALESCE(s.purpose, 'workbook')
      END as "purpose",
      s.mock_subject as "mockSubject",
      s.default_score_points as "defaultScorePoints",
      COALESCE(s.is_shared, false) as "isShared",
      s.share_token as "shareToken",
      COALESCE(s.share_blocked, false) as "shareBlocked",
      COALESCE(s.imported_from_share, false) as "importedFromShare",
      s.shared_at as "sharedAt",
      s.user_id as "userId",
      s.created_at as "createdAt",
      p.user_answers as "userAnswers",
      COALESCE(p.is_graded, false) as "isGraded",
      p.updated_at as "progressUpdatedAt"
    FROM answer_sheets s
    LEFT JOIN user_progress p
      ON p.sheet_id = s.id AND p.user_id = ${userId}
    WHERE s.user_id = ${userId}
    ORDER BY COALESCE(p.updated_at, s.created_at) DESC
  `;

  return rows;
}

export async function getAccessibleSheet(userId: string, sheetId: number) {
  await ensureTables();
  const sql = getDb();

  const rows = await sql`
    SELECT
      s.id,
      s.title,
      s.page_label as "pageLabel",
      s.columns,
      s.answers,
      s.warnings,
      s.ocr_text as "ocrText",
      CASE
        WHEN s.warnings::text LIKE '%모의고사%' THEN 'mock'
        WHEN s.warnings::text LIKE '%시험지%' THEN 'exam'
        WHEN s.warnings::text LIKE '%문제집%' THEN 'workbook'
        ELSE COALESCE(s.purpose, 'workbook')
      END as "purpose",
      s.mock_subject as "mockSubject",
      s.default_score_points as "defaultScorePoints",
      COALESCE(s.is_shared, false) as "isShared",
      s.share_token as "shareToken",
      COALESCE(s.share_blocked, false) as "shareBlocked",
      COALESCE(s.imported_from_share, false) as "importedFromShare",
      s.shared_at as "sharedAt",
      s.user_id as "userId",
      s.created_at as "createdAt",
      p.user_answers as "userAnswers",
      COALESCE(p.is_graded, false) as "isGraded",
      p.updated_at as "progressUpdatedAt"
    FROM answer_sheets s
    LEFT JOIN user_progress p
      ON p.sheet_id = s.id AND p.user_id = ${userId}
    WHERE s.id = ${sheetId}
      AND (
        s.user_id = ${userId}
        OR EXISTS (
          SELECT 1
          FROM room_sheets rs
          JOIN room_members rm ON rm.room_id = rs.room_id
          WHERE rs.sheet_id = s.id AND rm.user_id = ${userId}
        )
      )
    LIMIT 1
  `;

  return rows[0] ?? null;
}

// 4. 정답지 완전 삭제 (Cascade 관계 설정으로 user_progress의 종속 행들도 자동 파괴됩니다)
export async function deleteAnswerSheet(sheetId: number, userId: string) {
  await ensureTables();
  const sql = getDb();

  const ownedSheet = await sql`
    SELECT id
    FROM answer_sheets
    WHERE id = ${sheetId} AND user_id = ${userId}
    LIMIT 1
  `;

  if (ownedSheet.length === 0) {
    throw new Error("삭제할 정답지를 찾지 못했거나 삭제 권한이 없습니다.");
  }

  await sql`
    DELETE FROM user_progress
    WHERE sheet_id = ${sheetId}
  `;

  const result = await sql`
    DELETE FROM answer_sheets
    WHERE id = ${sheetId} AND user_id = ${userId}
    RETURNING id
  `;

  if (result.length === 0) {
    throw new Error("삭제할 정답지를 찾지 못했거나 삭제 권한이 없습니다.");
  }

  return { success: true };
}

// 5. 기존 정답지 수정
export async function updateAnswerSheet(
  sheetId: number,
  data: {
    title: string;
    pageLabel: string;
    columns: number;
    answers: StoredAnswer[];
    warnings: string[];
    ocrText?: string;
    purpose?: SheetPurpose;
    mockSubject?: MockSubject;
    defaultScorePoints?: Record<number, number> | null;
    userId: string;
  }
) {
  await ensureTables();
  const sql = getDb();

  const result = await sql`
    UPDATE answer_sheets
    SET
      title = ${data.title},
      page_label = ${data.pageLabel},
      columns = ${data.columns},
      answers = ${JSON.stringify(data.answers)},
      warnings = ${JSON.stringify(data.warnings)},
      ocr_text = ${data.ocrText || null},
      purpose = ${data.purpose ?? "workbook"},
      mock_subject = ${data.mockSubject ?? null},
      default_score_points = ${data.defaultScorePoints ? JSON.stringify(data.defaultScorePoints) : null}
    WHERE id = ${sheetId} AND user_id = ${data.userId}
    RETURNING id, title, page_label as "pageLabel", columns, answers, warnings, ocr_text as "ocrText", purpose, mock_subject as "mockSubject", default_score_points as "defaultScorePoints", user_id as "userId", created_at as "createdAt"
  `;

  if (result.length === 0) {
    throw new Error("수정할 정답지를 찾지 못했거나 수정 권한이 없습니다.");
  }

  await sql`
    DELETE FROM user_progress
    WHERE sheet_id = ${sheetId} AND user_id = ${data.userId}
  `;

  return result[0];
}

// 6. 마킹 진행 상황 세이브 (user_progress 전용 테이블 업서트)
export async function saveUserProgress(
  userId: string,
  sheetId: number,
  userAnswers: Record<number, string>,
  isGraded: boolean,
  scorePoints?: Record<number, number>
) {
  await ensureTables();
  const sql = getDb();
  const progressId = `${userId}_${sheetId}`;

  // 방어 코드: users에 유저가 없을 경우 가입 선행
  await sql`
    INSERT INTO users (id, email)
    VALUES (${userId}, null)
    ON CONFLICT (id) DO NOTHING
  `;

  await sql`
    INSERT INTO user_progress (id, user_id, sheet_id, user_answers, score_points, is_graded, updated_at)
    VALUES (
      ${progressId}, 
      ${userId}, 
      ${sheetId}, 
      ${JSON.stringify(userAnswers)}, 
      ${scorePoints ? JSON.stringify(scorePoints) : null},
      ${isGraded}, 
      CURRENT_TIMESTAMP
    )
    ON CONFLICT (id) 
    DO UPDATE SET 
      user_answers = EXCLUDED.user_answers,
      score_points = COALESCE(EXCLUDED.score_points, user_progress.score_points),
      is_graded = EXCLUDED.is_graded,
      updated_at = CURRENT_TIMESTAMP
  `;

  return { success: true };
}

// 7. 마킹 진행 상황 로드 (user_progress 전용 테이블 조회)
export async function getUserProgress(userId: string, sheetId: number) {
  await ensureTables();
  const sql = getDb();
  const progressId = `${userId}_${sheetId}`;

  const rows = await sql`
    SELECT user_answers as "userAnswers", score_points as "scorePoints", is_graded as "isGraded"
    FROM user_progress
    WHERE id = ${progressId}
  `;

  return rows[0] || null;
}

export async function shareAnswerSheet(sheetId: number, userId: string) {
  await ensureTables();
  const sql = getDb();
  const token = createShareToken();

  const result = await sql`
    UPDATE answer_sheets
    SET
      is_shared = TRUE,
      share_token = COALESCE(share_token, ${token}),
      shared_at = COALESCE(shared_at, CURRENT_TIMESTAMP)
    WHERE id = ${sheetId}
      AND user_id = ${userId}
      AND COALESCE(share_blocked, false) = false
      AND COALESCE(imported_from_share, false) = false
    RETURNING id, title, share_token as "shareToken"
  `;

  if (result.length === 0) {
    throw new Error("공유할 정답지를 찾지 못했거나, 공유에서 가져온 정답지라 다시 공유할 수 없습니다.");
  }

  return result[0];
}

export async function unshareAnswerSheet(sheetId: number, userId: string) {
  await ensureTables();
  const sql = getDb();

  const result = await sql`
    UPDATE answer_sheets
    SET is_shared = FALSE
    WHERE id = ${sheetId} AND user_id = ${userId}
    RETURNING id
  `;

  if (result.length === 0) {
    throw new Error("공유 해제할 정답지를 찾지 못했거나 권한이 없습니다.");
  }

  return { success: true };
}

export async function getSharedSheets(query = "", ownerUserId?: string | null) {
  await ensureTables();
  const sql = getDb();
  const keyword = `%${query.trim()}%`;
  const ownerFilter = ownerUserId ?? null;

  const rows = await sql`
    SELECT
      s.id,
      s.title,
      s.page_label as "pageLabel",
      s.answers,
      s.purpose,
      s.mock_subject as "mockSubject",
      s.share_token as "shareToken",
      s.shared_at as "sharedAt",
      u.email as "ownerEmail",
      COUNT(r.id)::int as "reportCount"
    FROM answer_sheets s
    LEFT JOIN users u ON u.id = s.user_id
    LEFT JOIN shared_sheet_reports r ON r.sheet_id = s.id AND r.status = 'pending'
    WHERE COALESCE(s.is_shared, false) = true
      AND COALESCE(s.share_blocked, false) = false
      AND s.share_token IS NOT NULL
      AND (${ownerFilter}::text IS NULL OR s.user_id = ${ownerFilter})
      AND (${query.trim()} = '' OR s.title ILIKE ${keyword} OR s.page_label ILIKE ${keyword})
    GROUP BY s.id, u.email
    ORDER BY s.shared_at DESC NULLS LAST, s.created_at DESC
    LIMIT 60
  `;

  return rows;
}

export async function getSharedSheetByToken(token: string) {
  await ensureTables();
  const sql = getDb();

  const rows = await sql`
    SELECT
      s.id,
      s.title,
      s.page_label as "pageLabel",
      s.columns,
      s.answers,
      s.warnings,
      s.purpose,
      s.mock_subject as "mockSubject",
      s.default_score_points as "defaultScorePoints",
      s.share_token as "shareToken",
      s.shared_at as "sharedAt",
      u.email as "ownerEmail"
    FROM answer_sheets s
    LEFT JOIN users u ON u.id = s.user_id
    WHERE s.share_token = ${token}
      AND COALESCE(s.is_shared, false) = true
      AND COALESCE(s.share_blocked, false) = false
    LIMIT 1
  `;

  return rows[0] ?? null;
}

export async function cloneSharedSheet(token: string, userId: string) {
  await ensureTables();
  const sql = getDb();

  await sql`
    INSERT INTO users (id, email)
    VALUES (${userId}, null)
    ON CONFLICT (id) DO NOTHING
  `;

  const result = await sql`
    INSERT INTO answer_sheets (
      title,
      page_label,
      columns,
      answers,
      warnings,
      ocr_text,
      purpose,
      mock_subject,
      default_score_points,
      imported_from_share,
      user_id
    )
    SELECT
      CONCAT('[공유] ', title),
      page_label,
      columns,
      answers,
      warnings,
      NULL,
      purpose,
      mock_subject,
      default_score_points,
      TRUE,
      ${userId}
    FROM answer_sheets
    WHERE share_token = ${token}
      AND COALESCE(is_shared, false) = true
      AND COALESCE(share_blocked, false) = false
    RETURNING id
  `;

  if (result.length === 0) {
    throw new Error("가져올 수 있는 공유 정답지가 없습니다.");
  }

  return result[0];
}

export async function reportSharedSheet(token: string, reporterUserId: string | null, reason: string) {
  await ensureTables();
  const sql = getDb();
  const cleanReason = reason.trim();
  if (cleanReason.length < 4) {
    throw new Error("신고 사유를 조금 더 구체적으로 입력해 주세요.");
  }

  const sheets = await sql`
    SELECT id
    FROM answer_sheets
    WHERE share_token = ${token}
      AND COALESCE(is_shared, false) = true
    LIMIT 1
  `;

  if (sheets.length === 0) {
    throw new Error("신고할 공유 정답지를 찾지 못했습니다.");
  }

  await sql`
    INSERT INTO shared_sheet_reports (sheet_id, reporter_user_id, reason)
    VALUES (${sheets[0].id}, ${reporterUserId}, ${cleanReason})
  `;

  return { success: true };
}

export async function getAdminStatus(adminEmail: string | null) {
  await ensureTables();
  return { isAdmin: await isAdminEmail(adminEmail) };
}

export async function getAdminSummary(adminEmail: string | null) {
  await assertAdminEmail(adminEmail);
  const sql = getDb();

  const [pendingReports, sharedSheets, blockedSheets, admins] = await Promise.all([
    sql`
      SELECT COUNT(*)::int as count
      FROM shared_sheet_reports
      WHERE status = 'pending'
    `,
    sql`
      SELECT COUNT(*)::int as count
      FROM answer_sheets
      WHERE COALESCE(is_shared, false) = true
        AND COALESCE(share_blocked, false) = false
    `,
    sql`
      SELECT COUNT(*)::int as count
      FROM answer_sheets
      WHERE COALESCE(share_blocked, false) = true
    `,
    sql`
      SELECT id, email, created_at as "createdAt"
      FROM admins
      ORDER BY created_at DESC, id DESC
    `,
  ]);

  return {
    pendingReports: Number(pendingReports[0]?.count ?? 0),
    sharedSheets: Number(sharedSheets[0]?.count ?? 0),
    blockedSheets: Number(blockedSheets[0]?.count ?? 0),
    admins,
  };
}

export async function addAdminEmail(adminEmail: string | null, targetEmail: string) {
  await assertAdminEmail(adminEmail);
  const cleanEmail = targetEmail.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error("올바른 이메일을 입력해 주세요.");
  }

  const sql = getDb();
  const result = await sql`
    INSERT INTO admins (email)
    VALUES (${cleanEmail})
    ON CONFLICT DO NOTHING
    RETURNING id, email, created_at as "createdAt"
  `;

  return { success: true, admin: result[0] ?? null };
}

export async function removeAdminEmail(adminEmail: string | null, targetEmail: string) {
  await assertAdminEmail(adminEmail);
  const cleanEmail = targetEmail.trim().toLowerCase();
  if (adminEmail?.trim().toLowerCase() === cleanEmail) {
    throw new Error("현재 로그인한 관리자 본인은 직접 제거할 수 없습니다.");
  }

  const sql = getDb();
  await sql`
    DELETE FROM admins
    WHERE LOWER(email) = LOWER(${cleanEmail})
  `;

  return { success: true };
}

export async function getPendingSharedReports(adminEmail: string | null) {
  await assertAdminEmail(adminEmail);
  const sql = getDb();

  return sql`
    SELECT
      r.id,
      r.reason,
      r.reporter_user_id as "reporterUserId",
      r.created_at as "createdAt",
      s.id as "sheetId",
      s.title,
      s.page_label as "pageLabel",
      s.share_token as "shareToken",
      u.email as "ownerEmail"
    FROM shared_sheet_reports r
    JOIN answer_sheets s ON s.id = r.sheet_id
    LEFT JOIN users u ON u.id = s.user_id
    WHERE r.status = 'pending'
    ORDER BY r.created_at DESC
  `;
}

export async function blockSharedSheet(adminEmail: string | null, sheetId: number, reportId?: number) {
  await assertAdminEmail(adminEmail);
  const sql = getDb();

  await sql`
    UPDATE answer_sheets
    SET is_shared = FALSE, share_blocked = TRUE
    WHERE id = ${sheetId}
  `;

  if (reportId) {
    await sql`
      UPDATE shared_sheet_reports
      SET status = 'blocked', reviewed_at = CURRENT_TIMESTAMP
      WHERE id = ${reportId}
    `;
  }

  return { success: true };
}

export async function dismissSharedReport(adminEmail: string | null, reportId: number) {
  await assertAdminEmail(adminEmail);
  const sql = getDb();

  await sql`
    UPDATE shared_sheet_reports
    SET status = 'dismissed', reviewed_at = CURRENT_TIMESTAMP
    WHERE id = ${reportId}
  `;

  return { success: true };
}

async function assertRoomRole(roomId: number, userId: string, allowedRoles: string[]) {
  const sql = getDb();
  const rows = await sql`
    SELECT role
    FROM room_members
    WHERE room_id = ${roomId} AND user_id = ${userId}
    LIMIT 1
  `;

  const role = rows[0]?.role as string | undefined;
  if (!role || !allowedRoles.includes(role)) {
    throw new Error("방 권한이 없습니다.");
  }

  return role;
}

export async function createStudyRoom(userId: string, email: string | null, name: string) {
  await ensureTables();
  const sql = getDb();
  const cleanName = name.trim();
  if (cleanName.length < 2) {
    throw new Error("방 이름을 2글자 이상 입력해 주세요.");
  }

  await sql`
    INSERT INTO users (id, email)
    VALUES (${userId}, ${email})
    ON CONFLICT (id) DO UPDATE
    SET email = COALESCE(EXCLUDED.email, users.email)
  `;

  const result = await sql`
    INSERT INTO study_rooms (name, invite_token, owner_user_id)
    VALUES (${cleanName}, ${createInviteToken()}, ${userId})
    RETURNING id, name, invite_token as "inviteToken", owner_user_id as "ownerUserId", created_at as "createdAt"
  `;

  await sql`
    INSERT INTO room_members (room_id, user_id, role)
    VALUES (${result[0].id}, ${userId}, 'owner')
    ON CONFLICT (room_id, user_id) DO UPDATE
    SET role = 'owner'
  `;

  return result[0];
}

export async function getUserRooms(userId: string) {
  await ensureTables();
  const sql = getDb();

  return sql`
    SELECT
      r.id,
      r.name,
      r.invite_token as "inviteToken",
      r.owner_user_id as "ownerUserId",
      r.created_at as "createdAt",
      rm.role,
      COUNT(DISTINCT m.user_id)::int as "memberCount",
      COUNT(DISTINCT rs.id)::int as "sheetCount"
    FROM study_rooms r
    JOIN room_members rm ON rm.room_id = r.id AND rm.user_id = ${userId}
    LEFT JOIN room_members m ON m.room_id = r.id
    LEFT JOIN room_sheets rs ON rs.room_id = r.id
    GROUP BY r.id, rm.role
    ORDER BY r.created_at DESC
  `;
}

export async function joinRoomByToken(token: string, userId: string, email: string | null) {
  await ensureTables();
  const sql = getDb();
  const cleanToken = token.trim();

  await sql`
    INSERT INTO users (id, email)
    VALUES (${userId}, ${email})
    ON CONFLICT (id) DO UPDATE
    SET email = COALESCE(EXCLUDED.email, users.email)
  `;

  const rooms = await sql`
    SELECT id, name
    FROM study_rooms
    WHERE invite_token = ${cleanToken}
    LIMIT 1
  `;

  if (rooms.length === 0) {
    throw new Error("초대 링크가 유효하지 않습니다.");
  }

  await sql`
    INSERT INTO room_members (room_id, user_id, role)
    VALUES (${rooms[0].id}, ${userId}, 'member')
    ON CONFLICT (room_id, user_id) DO NOTHING
  `;

  return rooms[0];
}

export async function getRoomDetail(roomId: number, userId: string) {
  await ensureTables();
  const sql = getDb();
  await assertRoomRole(roomId, userId, ["owner", "admin", "member"]);

  const [roomRows, memberRows, sheetRows, progressRows] = await Promise.all([
    sql`
      SELECT
        r.id,
        r.name,
        r.invite_token as "inviteToken",
        r.owner_user_id as "ownerUserId",
        r.created_at as "createdAt",
        rm.role as "myRole"
      FROM study_rooms r
      JOIN room_members rm ON rm.room_id = r.id AND rm.user_id = ${userId}
      WHERE r.id = ${roomId}
      LIMIT 1
    `,
    sql`
      SELECT
        rm.user_id as "userId",
        rm.role,
        rm.joined_at as "joinedAt",
        u.email
      FROM room_members rm
      LEFT JOIN users u ON u.id = rm.user_id
      WHERE rm.room_id = ${roomId}
      ORDER BY
        CASE rm.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END,
        rm.joined_at ASC
    `,
    sql`
      SELECT
        rs.id as "roomSheetId",
        rs.created_at as "assignedAt",
        s.id,
        s.title,
        s.page_label as "pageLabel",
        s.answers,
        s.purpose,
        s.mock_subject as "mockSubject",
        u.email as "ownerEmail"
      FROM room_sheets rs
      JOIN answer_sheets s ON s.id = rs.sheet_id
      LEFT JOIN users u ON u.id = s.user_id
      WHERE rs.room_id = ${roomId}
      ORDER BY rs.created_at DESC
    `,
    sql`
      SELECT
        p.user_id as "userId",
        p.sheet_id as "sheetId",
        p.user_answers as "userAnswers"
      FROM user_progress p
      JOIN room_members rm ON rm.user_id = p.user_id AND rm.room_id = ${roomId}
      JOIN room_sheets rs ON rs.sheet_id = p.sheet_id AND rs.room_id = ${roomId}
    `,
  ]);

  const totalQuestions = sheetRows.reduce((sum, sheet) => {
    const answers = Array.isArray(sheet.answers) ? sheet.answers : [];
    return sum + answers.length;
  }, 0);

  const progressByUser = new Map<string, number>();
  progressRows.forEach((row) => {
    const userAnswers = (row.userAnswers ?? {}) as Record<string, string>;
    const answeredCount = Object.values(userAnswers).filter((value) => String(value ?? "").trim() !== "").length;
    progressByUser.set(String(row.userId), (progressByUser.get(String(row.userId)) ?? 0) + answeredCount);
  });

  const members = memberRows.map((member) => {
    const answered = progressByUser.get(String(member.userId)) ?? 0;
    const progressPercent = totalQuestions > 0 ? Math.round((answered / totalQuestions) * 100) : 0;
    return { ...member, answeredCount: answered, totalCount: totalQuestions, progressPercent };
  });

  return {
    room: roomRows[0],
    members,
    sheets: sheetRows.map((sheet) => ({
      ...sheet,
      answerCount: Array.isArray(sheet.answers) ? sheet.answers.length : 0,
    })),
  };
}

export async function addRoomSheet(roomId: number, sheetId: number, userId: string) {
  await ensureTables();
  const sql = getDb();
  await assertRoomRole(roomId, userId, ["owner", "admin", "member"]);

  const ownedSheets = await sql`
    SELECT id
    FROM answer_sheets
    WHERE id = ${sheetId} AND user_id = ${userId}
    LIMIT 1
  `;

  if (ownedSheets.length === 0) {
    throw new Error("내 정답지만 방 공통 문제로 추가할 수 있습니다.");
  }

  await sql`
    INSERT INTO room_sheets (room_id, sheet_id, assigned_by_user_id)
    VALUES (${roomId}, ${sheetId}, ${userId})
    ON CONFLICT (room_id, sheet_id) DO NOTHING
  `;

  return { success: true };
}

export async function setRoomMemberRole(roomId: number, targetUserId: string, role: "admin" | "member", userId: string) {
  await ensureTables();
  const sql = getDb();
  await assertRoomRole(roomId, userId, ["owner"]);

  const result = await sql`
    UPDATE room_members
    SET role = ${role}
    WHERE room_id = ${roomId}
      AND user_id = ${targetUserId}
      AND role <> 'owner'
    RETURNING user_id as "userId", role
  `;

  if (result.length === 0) {
    throw new Error("역할을 변경할 멤버를 찾지 못했거나 방장은 변경할 수 없습니다.");
  }

  return result[0];
}

export async function updateStudyRoom(roomId: number, userId: string, name: string) {
  await ensureTables();
  const sql = getDb();
  await assertRoomRole(roomId, userId, ["owner"]);

  const cleanName = name.trim();
  if (cleanName.length < 2) {
    throw new Error("방 이름을 2글자 이상 입력해 주세요.");
  }

  const result = await sql`
    UPDATE study_rooms
    SET name = ${cleanName}
    WHERE id = ${roomId}
    RETURNING id, name
  `;

  if (result.length === 0) {
    throw new Error("수정할 방을 찾지 못했습니다.");
  }

  return result[0];
}

export async function removeRoomMember(roomId: number, targetUserId: string, userId: string) {
  await ensureTables();
  const sql = getDb();
  await assertRoomRole(roomId, userId, ["owner"]);

  if (targetUserId === userId) {
    throw new Error("방장은 본인을 내보낼 수 없습니다.");
  }

  const result = await sql`
    DELETE FROM room_members
    WHERE room_id = ${roomId}
      AND user_id = ${targetUserId}
      AND role <> 'owner'
    RETURNING user_id as "userId"
  `;

  if (result.length === 0) {
    throw new Error("내보낼 멤버를 찾지 못했거나 방장은 내보낼 수 없습니다.");
  }

  return { success: true };
}

export async function removeRoomSheet(roomId: number, roomSheetId: number, userId: string) {
  await ensureTables();
  const sql = getDb();
  await assertRoomRole(roomId, userId, ["owner", "admin", "member"]);

  const result = await sql`
    DELETE FROM room_sheets
    WHERE id = ${roomSheetId} AND room_id = ${roomId}
    RETURNING id
  `;

  if (result.length === 0) {
    throw new Error("삭제할 공통 문제를 찾지 못했습니다.");
  }

  return { success: true };
}

export async function deleteStudyRoom(roomId: number, userId: string) {
  await ensureTables();
  const sql = getDb();
  await assertRoomRole(roomId, userId, ["owner"]);

  const result = await sql`
    DELETE FROM study_rooms
    WHERE id = ${roomId} AND owner_user_id = ${userId}
    RETURNING id
  `;

  if (result.length === 0) {
    throw new Error("삭제할 방을 찾지 못했거나 방장 권한이 없습니다.");
  }

  return { success: true };
}
