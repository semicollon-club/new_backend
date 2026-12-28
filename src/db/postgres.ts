import pg from "pg";
import {
  type ApplicationRecord,
  DuplicateUsernameError,
  type SessionUser,
  type Store,
  type UserRecord,
} from "./store.js";

// PostgreSQL 구현.
// - 이 서버는 스키마를 만들거나 바꾸지 않고 읽기·쓰기만 한다. 구조 변경은 db/migrations 로 한다 (docs/DATABASE.md).
// - 접속 계정도 web 스키마 테이블의 DML 만 가능하다 (DDL·다른 스키마 불가).
// - 테이블 이름에는 항상 web. 접두사를 붙인다 (search_path 에 의존하지 않는다).

/** pg.Pool 과 pg-mem(테스트)이 함께 만족하는 최소 모양 */
export interface Queryable {
  query(text: string, params?: unknown[]): Promise<{ rows: unknown[]; rowCount: number | null }>;
  end(): Promise<void>;
}

const UNIQUE_VIOLATION = "23505";

export function createPostgresStore(db: Queryable): Store {
  return {
    async databaseStats() {
      // Other roles' backend_type is hidden in pg_stat_activity for the restricted API role.
      const result = await db.query(`select coalesce(sum(numbackends), 0)::int as connections,
        current_setting('max_connections')::int as capacity
        from pg_stat_database`);
      const row = result.rows[0] as { connections: number; capacity: number };
      return { connections: row.connections, limit: row.capacity };
    },

    async checkReady() {
      // 권한과 필수 열을 확인한다. 실제 회원·지원서 데이터는 읽지 않는다.
      await db.query("select id, username, display_name, password_hash from web.users limit 0");
      await db.query("select token_hash, user_id, expires_at from web.sessions limit 0");
      await db.query("select id, cohort, name, student_id, major, contact, motivation, status from web.applications limit 0");
    },

    async insertUser(user: UserRecord) {
      try {
        await db.query(
          "insert into web.users (id, username, display_name, password_hash) values ($1, $2, $3, $4)",
          [user.id, user.username, user.displayName, user.passwordHash],
        );
      } catch (e) {
        // 존재 여부를 미리 조회하지 않고 유니크 제약에 맡긴다 (동시 가입 경쟁 조건 방지).
        if ((e as { code?: string }).code === UNIQUE_VIOLATION) throw new DuplicateUsernameError();
        throw e;
      }
    },

    async findUserByUsername(username) {
      const res = await db.query(
        "select id, username, display_name, password_hash from web.users where username = $1",
        [username],
      );
      const row = res.rows[0] as
        | { id: string; username: string; display_name: string; password_hash: string }
        | undefined;
      return row
        ? { id: row.id, username: row.username, displayName: row.display_name, passwordHash: row.password_hash }
        : null;
    },

    async insertSession({ tokenHash, userId, expiresAt }) {
      await db.query("insert into web.sessions (token_hash, user_id, expires_at) values ($1, $2, $3)", [
        tokenHash,
        userId,
        expiresAt,
      ]);
    },

    async findSessionUser(tokenHash, now): Promise<SessionUser | null> {
      const res = await db.query(
        `select u.id, u.username, u.display_name
           from web.sessions s
           join web.users u on u.id = s.user_id
          where s.token_hash = $1 and s.expires_at > $2`,
        [tokenHash, now],
      );
      const row = res.rows[0] as { id: string; username: string; display_name: string } | undefined;
      return row ? { id: row.id, username: row.username, displayName: row.display_name } : null;
    },

    async deleteSession(tokenHash) {
      await db.query("delete from web.sessions where token_hash = $1", [tokenHash]);
    },

    async deleteExpiredSessions(now) {
      const res = await db.query("delete from web.sessions where expires_at <= $1", [now]);
      return res.rowCount ?? 0;
    },

    async insertApplication(a: ApplicationRecord) {
      await db.query(
        `insert into web.applications (id, cohort, name, student_id, major, contact, motivation)
         values ($1, $2, $3, $4, $5, $6, $7)`,
        [a.id, a.cohort, a.name, a.studentId, a.major, a.contact, a.motivation],
      );
    },

    async close() {
      await db.end();
    },
  };
}

/** 운영용: 접속 문자열로 커넥션 풀을 만들고, 테이블에 접근되는지 확인한 뒤 저장소를 돌려준다. */
export async function openPostgresStore(connectionString: string): Promise<Store> {
  const pool = new pg.Pool({ connectionString, max: 5, connectionTimeoutMillis: 3000, statement_timeout: 5000 });
  const store = createPostgresStore(pool as unknown as Queryable);
  // 유휴 연결이 끊겨도(풀러 재시작 등) 프로세스가 죽지 않게 로그만 남긴다.
  pool.on("error", (err) => console.error("[my_back] DB 유휴 연결 오류:", err.message));
  try {
    await store.checkReady();
  } catch (e) {
    await pool.end();
    throw new Error(`DB 연결 확인 실패: ${(e as Error).message}`);
  }
  return store;
}
