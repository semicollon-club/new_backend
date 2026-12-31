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

export interface WorkLink {
  label: string;
  url: string;
}

/** Work 에 싣는 글의 내용 (web.activities) */
export interface ActivityContent {
  slug: string;
  status: "draft" | "published";
  type: "project" | "research" | "study";
  title: string;
  topic: string;
  author: string;
  artwork: string;
  summary: string;
  notes: string;
  tags: string[];
  aliases: string[];
  destination: WorkLink | null;
  resources: WorkLink[];
  related: string[];
  featured: boolean;
}

/** 관리 화면에서 보는 글. 초안도 들어 있고, 마지막에 고친 사람과 시각이 붙는다 */
export interface ManagedActivity extends ActivityContent {
  id: string;
  version: number;
  updatedAt: Date;
  updatedBy: string | null;
}

/** 다른 글이 이미 쓰는 주소(유니크 제약 위반) */
export class DuplicateSlugError extends Error {
  constructor() {
    super("duplicate slug");
  }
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

  /** 공개한 글만, 화면에 보이는 순서로 */
  listPublishedActivities(): Promise<Omit<ActivityContent, "status">[]>;
  /** 초안을 포함한 모든 글 */
  listActivities(): Promise<ManagedActivity[]>;
  findActivity(id: string): Promise<ManagedActivity | null>;
  /** 새 글은 목록 맨 앞에 놓인다. 주소가 겹치면 DuplicateSlugError */
  insertActivity(id: string, content: ActivityContent, userId: string): Promise<void>;
  /** 그 사이 다른 사람이 저장해 version 이 달라졌으면 고치지 않고 false. 주소가 겹치면 DuplicateSlugError */
  updateActivity(id: string, version: number, content: ActivityContent, userId: string): Promise<boolean>;
  /** 초안만 지운다. 공개 중이거나, 없거나, 그 사이 version 이 달라졌으면 지우지 않고 false */
  deleteDraft(id: string, version: number): Promise<boolean>;
  /** 받은 id 순서대로 목록 순서를 바꾼다 */
  orderActivities(ids: string[]): Promise<void>;

  /** 글을 쓸 수 있게 지정한 회원인지 (web.editors) */
  isEditor(userId: string): Promise<boolean>;
  listEditors(): Promise<SessionUser[]>;
  addEditor(userId: string, grantedBy: string): Promise<void>;
  removeEditor(userId: string): Promise<void>;

  close(): Promise<void>;
}
