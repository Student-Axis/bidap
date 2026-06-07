구축된 Neon PostgreSQL 데이터베이스의 3개 테이블 스키마 구조, 컬럼 상세 정의 및 테이블 간의 관계(연결 메커니즘)를 정리한 문서입니다.

---

# 📝 비답 (bidap) 데이터베이스 설계서

본 서비스는 클라우드 서버리스 PostgreSQL인 **Neon DB**를 기반으로 하며, 데이터 모델링의 일관성과 정규화를 위해 **`users`**, **`answer_sheets`**, **`user_progress`** 3개의 테이블로 분할 설계되었습니다.

---

## 1. 테이블 관계 다이어그램 (ERD)

```text
  [users] (사용자 프로필)
     │
     ├─(1:N)─> [answer_sheets] (원본 정답지)
     │                │
     │              (1:N)
     │                │
     └─(1:N)─> [user_progress] (OMR 마킹 진척도) <───┘
```

---

## 2. 테이블별 상세 구조 (Schema)

### ① `users` 테이블 (사용자 테이블)
가입한 사용자의 식별 프로필 정보를 보관하는 가장 최상위 테이블입니다.

#### SQL DDL
```sql
CREATE TABLE IF NOT EXISTS users (
  id VARCHAR(128) PRIMARY KEY,
  email VARCHAR(255),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
```

#### 컬럼 상세 설명
| 컬럼명 | 데이터 타입 | 제약 조건 | 설명 / 비즈니스 역할 |
| :--- | :--- | :--- | :--- |
| **`id`** | `VARCHAR(128)` | `PRIMARY KEY` | Firebase Auth에서 발행한 고유 식별자(UID)입니다. 고유한 사용자를 대변하는 핵심 키입니다. |
| **`email`** | `VARCHAR(255)` | `NULL` 허용 | 로그인에 사용된 이메일 정보입니다. 익명(비회원) 가입자인 경우 `null` 값을 가집니다. |
| **`created_at`** | `TIMESTAMP` | `DEFAULT` 지정 | 사용자가 서비스에 처음 세션을 생성(가입)한 시각을 기록합니다. |

---

### ② `answer_sheets` 테이블 (정답지 템플릿 테이블)
사용자가 OCR 스캔 또는 수동 직접 기입을 통해 개설한 오리지널 정답 키(Answer Key) 정보를 보관합니다.

#### SQL DDL
```sql
CREATE TABLE IF NOT EXISTS answer_sheets (
  id SERIAL PRIMARY KEY,
  title VARCHAR(255) NOT NULL,
  page_label VARCHAR(50),
  columns INTEGER,
  answers JSONB NOT NULL,
  warnings JSONB,
  ocr_text TEXT,
  user_id VARCHAR(128) NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_sheet_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
```

#### 컬럼 상세 설명
| 컬럼명 | 데이터 타입 | 제약 조건 | 설명 / 비즈니스 역할 |
| :--- | :--- | :--- | :--- |
| **`id`** | `SERIAL` (정수형) | `PRIMARY KEY` | 데이터베이스에서 순차적으로 자동 증가하며 부여하는 정답지의 고유 인덱스 번호입니다. |
| **`title`** | `VARCHAR(255)` | `NOT NULL` | 사용자가 지정한 정답지 제목입니다. (예: "수능 수학B형") |
| **`page_label`** | `VARCHAR(50)` | `NULL` 허용 | 정답지의 가독 문항 범위를 보관합니다. (예: "1-20") |
| **`columns`** | `INTEGER` | `NULL` 허용 | OMR 카드 렌더링 시 단 분할 개수를 결정합니다. (1단, 2단, 3단) |
| **`answers`** | `JSONB` | `NOT NULL` | 문항 정보 배열(문항번호, 원본 정답, 유형 분류)이 압축된 구조화된 JSON 데이터입니다. |
| **`warnings`** | `JSONB` | `NULL` 허용 | 이미지 판독 시 발생한 에러 피드백이나 경고 항목 목록을 JSON 배열로 보관합니다. |
| **`ocr_text`** | `TEXT` | `NULL` 허용 | 판독 신뢰도 향상을 위해 OCR 엔진이 인식한 가공되지 않은 순수 원본 텍스트 전체를 보관합니다. |
| **`user_id`** | `VARCHAR(128)` | `NOT NULL` / `FK` | 이 정답지 양식을 제작한 소유자의 유저 고유 UID입니다. |
| **`created_at`** | `TIMESTAMP` | `DEFAULT` 지정 | 정답지가 데이터베이스에 등록된 물리 시각을 기록합니다. |

---

### ③ `user_progress` 테이블 (OMR 마킹 진척도 테이블)
개별 사용자가 각 시험지(정답지) OMR에 직접 체크한 답안 마킹 상태와 채점 완료 여부 등을 기록하는 진척도 보관 테이블입니다.

#### SQL DDL
```sql
CREATE TABLE IF NOT EXISTS user_progress (
  id VARCHAR(255) PRIMARY KEY,
  user_id VARCHAR(128) NOT NULL,
  sheet_id INTEGER NOT NULL,
  user_answers JSONB NOT NULL,
  is_graded BOOLEAN DEFAULT FALSE,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_progress_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_progress_sheet FOREIGN KEY (sheet_id) REFERENCES answer_sheets(id) ON DELETE CASCADE
);
```

#### 컬럼 상세 설명
| 컬럼명 | 데이터 타입 | 제약 조건 | 설명 / 비즈니스 역할 |
| :--- | :--- | :--- | :--- |
| **`id`** | `VARCHAR(255)` | `PRIMARY KEY` | 중복 저장을 차단하기 위해 `[유저UID]_[정답지ID]` 조합으로 생성된 합성 고유 식별 키입니다. |
| **`user_id`** | `VARCHAR(128)` | `NOT NULL` / `FK` | OMR 카드를 마킹하여 기록 중인 주체 사용자의 UID입니다. |
| **`sheet_id`** | `INTEGER` | `NOT NULL` / `FK` | 마킹의 대상이 되는 원본 정답지(`answer_sheets.id`) 일련번호입니다. |
| **`user_answers`** | `JSONB` | `NOT NULL` | 유저가 마킹한 문제 번호별 선택 답안 데이터입니다. (예: `{"1": "3", "2": "5"}`) |
| **`is_graded`** | `BOOLEAN` | `DEFAULT FALSE` | 자가 채점(O/X 활성화) 결과가 스크린에 반영되어 노출 중인지 여부를 저장합니다. |
| **`updated_at`** | `TIMESTAMP` | `DEFAULT` 지정 | 사용자가 OMR 답안을 변경하거나 채점을 눌러 상태를 갱신한 최종 시각입니다. |

---

## 3. 테이블 간의 상세 연결 메커니즘

### 1) 참조 무결성 및 CASCADE 관계
*   **`users(id) ➡️ answer_sheets(user_id)`**
    *   사용자가 삭제되면, 해당 사용자가 생성한 원본 정답지 템플릿 데이터도 `ON DELETE CASCADE` 옵션에 의해 동반 자동 삭제됩니다.
*   **`users(id) ➡️ user_progress(user_id)`**
    *   사용자가 삭제되면, 해당 사용자가 OMR 카드에 작성해 두었던 개인 학습 이력도 동반 삭제되어 데이터베이스 정합성을 유지합니다.
*   **`answer_sheets(id) ➡️ user_progress(sheet_id)`**
    *   어떤 정답지 양식이 삭제되는 경우, 해당 시험지에 마킹해 두었던 모든 유저들의 개별 채점 진척 기록도 같이 일괄 소멸합니다.

### 2) 성능 향상 및 충돌 방지 구조 (합성 PK와 UPSERT)
*   **중복 제거**: `user_progress` 테이블의 기본키(`id`)는 **`[user_id]_[sheet_id]`** 형태로 직접 가공하여 주입됩니다. 한 명의 유저가 동일한 정답지 양식에 대해서 가질 수 있는 마킹 카드는 오직 1개로 제한되도록 보장합니다.
*   **UPSERT (ON CONFLICT)**: 사용자가 OMR 정답을 클릭하여 바꿀 때마다 DB 내부에서는 새로운 레코드를 생성할 필요 없이 `ON CONFLICT (id) DO UPDATE` 구문이 동작하여 기존 행의 마킹 배열 데이터(`user_answers`)만 빠르게 덮어씌웁니다. 이로 인해 불필요한 테이블 행 낭비를 효율적으로 줄입니다.