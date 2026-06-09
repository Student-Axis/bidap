"use server";

import { randomBytes } from "crypto";
import { neon } from "@neondatabase/serverless";

const databaseUrl = process.env.DATABASE_URL;
let ensureTablesPromise: Promise<void> | null = null;
const SCHEMA_VERSION = "2026-06-09-share-admin-v1";

type StoredAnswer = {
  number: number;
  answer: string;
  kind: "choice" | "short";
  confidence: number;
  column: number;
};

type SheetPurpose = "workbook" | "mock" | "exam";
type MockSubject = "korean" | "math" | "english" | "history" | "inquiry";

function createShareToken() {
  return randomBytes(9).toString("base64url");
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
