import pg from "pg";
import {
  type ActivityContent,
  type ApplicationRecord,
  DuplicateSlugError,
  DuplicateUsernameError,
  type ManagedActivity,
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

// web.activities 에서 편집하는 열. ActivityContent 의 이름과 같다.
const CONTENT = [
  "slug", "status", "type", "title", "topic", "author", "artwork", "summary", "notes",
  "tags", "aliases", "destination", "resources", "related", "featured",
] as const;

const SELECT_ACTIVITY = `select a.id, a.version, a.updated_at as "updatedAt", u.display_name as "updatedBy",
    ${CONTENT.map((column) => `a.${column}`).join(", ")}
  from web.activities a
  left join web.users u on u.id = a.updated_by`;

/** CONTENT 순서의 쿼리 값. pg 는 배열을 text[] 로 바꾸므로 jsonb 열은 직접 JSON 으로 만든다. */
function contentValues(content: ActivityContent): unknown[] {
  return CONTENT.map((key) => {
    if (key === "destination") return content.destination && JSON.stringify(content.destination);
    if (key === "resources") return JSON.stringify(content.resources);
    return content[key];
  });
}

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
      await db.query(`select id, position, version, updated_by, updated_at, ${CONTENT.join(", ")} from web.activities limit 0`);
      await db.query("select user_id, granted_by from web.editors limit 0");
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

    async listPublishedActivities() {
      const columns = CONTENT.filter((column) => column !== "status").join(", ");
      const res = await db.query(
        `select ${columns} from web.activities where status = 'published' order by position, created_at desc`,
      );
      const activities = res.rows as Omit<ActivityContent, "status">[];
      // 관련 글로 고른 초안의 주소가 밖으로 나가지 않게 한다.
      const slugs = new Set(activities.map(({ slug }) => slug));
      return activities.map((activity) => ({ ...activity, related: activity.related.filter((slug) => slugs.has(slug)) }));
    },

    async listActivities() {
      const res = await db.query(`${SELECT_ACTIVITY} order by a.position, a.created_at desc`);
      return res.rows as ManagedActivity[];
    },

    async findActivity(id) {
      const res = await db.query(`${SELECT_ACTIVITY} where a.id = $1`, [id]);
      return (res.rows[0] as ManagedActivity | undefined) ?? null;
    },

    async insertActivity(id, content, userId) {
      try {
        await db.query(
          `insert into web.activities (id, updated_by, position, ${CONTENT.join(", ")})
           values ($1, $2, (select coalesce(min(position), 1) - 1 from web.activities),
                   ${CONTENT.map((_, i) => `$${i + 3}`).join(", ")})`,
          [id, userId, ...contentValues(content)],
        );
      } catch (e) {
        if ((e as { code?: string }).code === UNIQUE_VIOLATION) throw new DuplicateSlugError();
        throw e;
      }
    },

    async updateActivity(id, version, content, userId) {
      try {
        const res = await db.query(
          `update web.activities
              set ${CONTENT.map((column, i) => `${column} = $${i + 4}`).join(", ")},
                  version = version + 1, updated_by = $3, updated_at = now()
            where id = $1 and version = $2`,
          [id, version, userId, ...contentValues(content)],
        );
        return res.rowCount === 1;
      } catch (e) {
        if ((e as { code?: string }).code === UNIQUE_VIOLATION) throw new DuplicateSlugError();
        throw e;
      }
    },

    async deleteDraft(id, version) {
      const res = await db.query("delete from web.activities where id = $1 and version = $2 and status = 'draft'", [id, version]);
      return res.rowCount === 1;
    },

    async orderActivities(ids) {
      if (ids.length === 0) return;
      const places = ids.map((_, i) => `when $${i + 1} then ${i + 1}`).join(" ");
      await db.query(
        `update web.activities set position = case id ${places} end where id in (${ids.map((_, i) => `$${i + 1}`).join(", ")})`,
        ids,
      );
    },

    async isEditor(userId) {
      const res = await db.query("select user_id from web.editors where user_id = $1", [userId]);
      return res.rows.length > 0;
    },

    async listEditors() {
      const res = await db.query(
        `select u.id, u.username, u.display_name as "displayName"
           from web.editors e
           join web.users u on u.id = e.user_id
          order by u.username`,
      );
      return res.rows as SessionUser[];
    },

    async addEditor(userId, grantedBy) {
      await db.query("insert into web.editors (user_id, granted_by) values ($1, $2) on conflict (user_id) do nothing", [
        userId,
        grantedBy,
      ]);
    },

    async removeEditor(userId) {
      await db.query("delete from web.editors where user_id = $1", [userId]);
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
