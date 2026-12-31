import { createHash, randomBytes, randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import { DuplicateUsernameError, type Store } from "../db/store.js";
import { createDevice, verifyDevice } from "./device.js";

// 세션 방식: DB 에 세션을 두고, 쿠키에는 의미 없는 랜덤 토큰만 싣는다.
// JWT 와 달리 서버에서 즉시 무효화(로그아웃·강제 만료)할 수 있다.

const BCRYPT_ROUNDS = 10;
export const SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14일

// 없는 아이디로 로그인할 때도 bcrypt 비교를 한 번 해서, 응답 시간으로
// 아이디 존재 여부가 드러나지 않게 한다. (모듈 로드 시 한 번만 만든다)
const DUMMY_HASH = bcrypt.hashSync("dummy-password-for-timing", BCRYPT_ROUNDS);

/** 프론트(src/lib/api.ts)의 ApiUser 와 같은 모양 */
export interface PublicUser {
  id: string;
  username: string;
  displayName: string;
}

export class AuthError extends Error {
  constructor(
    readonly code: "USERNAME_TAKEN" | "INVALID_CREDENTIALS",
    message: string,
  ) {
    super(message);
  }
}

/** 세션 토큰 원문은 쿠키에만, DB 에는 sha256 해시만 저장한다 (DB 가 새도 세션 탈취 불가). */
export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function createAuthService(store: Store, now: () => Date = () => new Date()) {
  return {
    async register(input: { username: string; password: string; displayName: string }): Promise<PublicUser> {
      const user = {
        id: randomUUID(),
        username: input.username.toLowerCase(),
        displayName: input.displayName,
        passwordHash: await bcrypt.hash(input.password, BCRYPT_ROUNDS),
      };
      try {
        await store.insertUser(user);
      } catch (e) {
        if (e instanceof DuplicateUsernameError) {
          throw new AuthError("USERNAME_TAKEN", "이미 사용 중인 아이디예요.");
        }
        throw e;
      }
      return { id: user.id, username: user.username, displayName: user.displayName };
    },

    /** 실패 횟수는 여기서 세지 않는다. 라우터가 loginLimit.ts 를 거쳐 부른다. */
    async login(input: {
      username: string;
      password: string;
    }): Promise<{ user: PublicUser; token: string; expiresAt: Date; device: string }> {
      const user = await store.findUserByUsername(input.username.toLowerCase());
      const ok = await bcrypt.compare(input.password, user?.passwordHash ?? DUMMY_HASH);
      if (!user || !ok) {
        throw new AuthError("INVALID_CREDENTIALS", "아이디 또는 비밀번호가 올바르지 않아요.");
      }
      const token = randomBytes(32).toString("base64url");
      const expiresAt = new Date(now().getTime() + SESSION_TTL_MS);
      await store.insertSession({ tokenHash: hashToken(token), userId: user.id, expiresAt });
      return {
        user: { id: user.id, username: user.username, displayName: user.displayName },
        token,
        expiresAt,
        device: createDevice(user),
      };
    },

    /** 이 계정으로 로그인한 적이 있는 브라우저면 그 이름을, 아니면 null 을 돌려준다 (device.ts) */
    async knownDevice(username: string, cookie: string): Promise<string | null> {
      const user = await store.findUserByUsername(username.toLowerCase());
      return user && verifyDevice(user, cookie);
    },

    async getSessionUser(token: string): Promise<PublicUser | null> {
      return store.findSessionUser(hashToken(token), now());
    },

    async logout(token: string): Promise<void> {
      await store.deleteSession(hashToken(token));
    },
  };
}

export type AuthService = ReturnType<typeof createAuthService>;
