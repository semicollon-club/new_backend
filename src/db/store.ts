// 저장소 인터페이스. 서비스 코드는 이 인터페이스만 알고, 실제 DB 는 모른다.
// 지금은 SQLite 구현(sqlite.ts)만 있지만, 배포할 때 Postgres 구현을 같은 모양으로
// 하나 더 만들고 index.ts 에서 갈아 끼우면 된다. 그래서 메서드는 모두 async 다.

export interface UserRecord {
  id: string;
  username: string;
  displayName: string;
  passwordHash: string;
}

export interface SessionUser {
  id: string;
  username: string;
  displayName: string;
}

/** 아이디 중복(유니크 제약 위반). 저장소 구현이 DB별 오류를 이 오류로 바꿔 던진다. */
export class DuplicateUsernameError extends Error {
  constructor() {
    super("duplicate username");
  }
}

export interface Store {
  /** 아이디가 이미 있으면 DuplicateUsernameError */
  insertUser(user: UserRecord): Promise<void>;
  findUserByUsername(username: string): Promise<UserRecord | null>;

  insertSession(session: { tokenHash: string; userId: string; expiresAt: Date }): Promise<void>;
  /** 만료되지 않은 세션의 사용자. 없거나 만료면 null */
  findSessionUser(tokenHash: string, now: Date): Promise<SessionUser | null>;
  deleteSession(tokenHash: string): Promise<void>;
  /** 만료된 세션을 지우고 지운 개수를 돌려준다 */
  deleteExpiredSessions(now: Date): Promise<number>;

  close(): Promise<void>;
}
