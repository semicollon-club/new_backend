import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { DuplicateUsernameError, type SessionUser, type Store, type UserRecord } from "./store.js";

// Node 내장 SQLite(node:sqlite)를 쓴다 — 별도 설치·네이티브 빌드가 필요 없다.
// 스키마 변경은 아래 MIGRATIONS 배열 끝에 SQL 을 추가하는 방식으로만 한다.
// (이미 적용된 항목은 고치지 말 것. PRAGMA user_version 으로 몇 번째까지 적용됐는지 기록한다)

const MIGRATIONS: string[] = [
  // 1: 회원과 세션
  `
  create table users (
    id            text primary key,          -- UUIDv4 (앱에서 생성)
    username      text not null unique,      -- 영소문자·숫자·_ 3~20자
    display_name  text not null,
    password_hash text not null,             -- bcrypt
    created_at    text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  create table sessions (
    token_hash text primary key,             -- 세션 토큰의 sha256. 원문은 쿠키에만 있다
    user_id    text not null references users(id) on delete cascade,
    created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    expires_at integer not null              -- epoch ms
  );

  create index sessions_user_id_idx on sessions (user_id);
  create index sessions_expires_at_idx on sessions (expires_at);
  `,
];

// SQLITE_CONSTRAINT_UNIQUE / SQLITE_CONSTRAINT_PRIMARYKEY
const UNIQUE_ERRCODES = new Set([2067, 1555]);

function migrate(db: DatabaseSync): void {
  const { user_version: current } = db.prepare("pragma user_version").get() as { user_version: number };
  for (let i = current; i < MIGRATIONS.length; i++) {
    db.exec("begin");
    try {
      db.exec(MIGRATIONS[i]!);
      db.exec(`pragma user_version = ${i + 1}`);
      db.exec("commit");
    } catch (e) {
      db.exec("rollback");
      throw new Error(`마이그레이션 ${i + 1}번 실패: ${(e as Error).message}`);
    }
  }
}

export function openSqliteStore(databasePath: string): Store {
  if (databasePath !== ":memory:") {
    mkdirSync(path.dirname(path.resolve(databasePath)), { recursive: true });
  }
  const db = new DatabaseSync(databasePath);
  db.exec("pragma foreign_keys = on");
  if (databasePath !== ":memory:") db.exec("pragma journal_mode = wal");
  migrate(db);

  const stmts = {
    insertUser: db.prepare(
      "insert into users (id, username, display_name, password_hash) values (?, ?, ?, ?)",
    ),
    findUserByUsername: db.prepare(
      "select id, username, display_name, password_hash from users where username = ?",
    ),
    insertSession: db.prepare("insert into sessions (token_hash, user_id, expires_at) values (?, ?, ?)"),
    findSessionUser: db.prepare(
      `select u.id, u.username, u.display_name
         from sessions s
         join users u on u.id = s.user_id
        where s.token_hash = ? and s.expires_at > ?`,
    ),
    deleteSession: db.prepare("delete from sessions where token_hash = ?"),
    deleteExpiredSessions: db.prepare("delete from sessions where expires_at <= ?"),
  };

  return {
    async insertUser(user: UserRecord) {
      try {
        stmts.insertUser.run(user.id, user.username, user.displayName, user.passwordHash);
      } catch (e) {
        // 존재 여부를 미리 조회하지 않고 유니크 제약에 맡긴다 (동시 가입 경쟁 조건 방지).
        if (UNIQUE_ERRCODES.has((e as { errcode?: number }).errcode ?? -1)) {
          throw new DuplicateUsernameError();
        }
        throw e;
      }
    },

    async findUserByUsername(username) {
      const row = stmts.findUserByUsername.get(username) as
        | { id: string; username: string; display_name: string; password_hash: string }
        | undefined;
      return row
        ? { id: row.id, username: row.username, displayName: row.display_name, passwordHash: row.password_hash }
        : null;
    },

    async insertSession({ tokenHash, userId, expiresAt }) {
      stmts.insertSession.run(tokenHash, userId, expiresAt.getTime());
    },

    async findSessionUser(tokenHash, now): Promise<SessionUser | null> {
      const row = stmts.findSessionUser.get(tokenHash, now.getTime()) as
        | { id: string; username: string; display_name: string }
        | undefined;
      return row ? { id: row.id, username: row.username, displayName: row.display_name } : null;
    },

    async deleteSession(tokenHash) {
      stmts.deleteSession.run(tokenHash);
    },

    async deleteExpiredSessions(now) {
      return Number(stmts.deleteExpiredSessions.run(now.getTime()).changes);
    },

    async close() {
      db.close();
    },
  };
}
