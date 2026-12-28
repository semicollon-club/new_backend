// 저장소 인터페이스. 서비스 코드는 이 인터페이스만 알고, 실제 DB 는 모른다.
// 구현은 postgres.ts. 테스트도 같은 구현을 pg-mem 위에서 돌린다.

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

/** 부원 모집 지원서 (web.applications). 로그인 계정과 무관 — 비회원도 제출한다. */
export interface ApplicationRecord {
  id: string;
  cohort: string;
  name: string;
  studentId: string;
  major: string;
  contact: string;
  motivation: string;
}

export interface Store {
  checkReady(): Promise<void>;
  databaseStats(): Promise<{ connections: number; limit: number }>;
  /** 아이디가 이미 있으면 DuplicateUsernameError */
  insertUser(user: UserRecord): Promise<void>;
  findUserByUsername(username: string): Promise<UserRecord | null>;

  insertSession(session: { tokenHash: string; userId: string; expiresAt: Date }): Promise<void>;
  /** 만료되지 않은 세션의 사용자. 없거나 만료면 null */
  findSessionUser(tokenHash: string, now: Date): Promise<SessionUser | null>;
  deleteSession(tokenHash: string): Promise<void>;
  /** 만료된 세션을 지우고 지운 개수를 돌려준다 */
  deleteExpiredSessions(now: Date): Promise<number>;

  /** 지원서 저장. status 는 DB 기본값(pending), created_at 은 now() */
  insertApplication(application: ApplicationRecord): Promise<void>;

  close(): Promise<void>;
}
