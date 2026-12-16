import type { CookieOptions, Request, RequestHandler } from "express";
import type { AuthService, PublicUser } from "./service.js";

/** 세션 쿠키 이름 */
export const SESSION_COOKIE = "sid";

export interface CookiePolicy {
  production: boolean;
  sameSite: "lax" | "none";
}

export function sessionCookieOptions(policy: CookiePolicy, expiresAt?: Date): CookieOptions {
  const crossSite = policy.sameSite === "none";
  return {
    httpOnly: true, // JS 에서 읽을 수 없음 → XSS 로 토큰을 훔칠 수 없다
    // 운영(HTTPS)에서만 전송. SameSite=None 은 브라우저가 Secure 없이는 거부하므로 항상 붙인다.
    secure: policy.production || crossSite,
    // - lax: 프론트와 같은 사이트(semicollon.com ↔ api.semicollon.com)일 때. CSRF 에도 유리하다.
    // - none: 프론트(semicollon.com)와 다른 사이트(*.up.railway.app)일 때. 이때 CSRF 는
    //   app.ts 의 Origin 검사가 막는다.
    sameSite: policy.sameSite,
    // 다른 사이트 쿠키는 "이 프론트 안에서만 쓰는 쿠키"로 분리 저장(CHIPS)되게 한다.
    // 서드파티 쿠키를 막는 브라우저 설정에서도 동작할 가능성을 높인다.
    ...(crossSite ? { partitioned: true } : {}),
    path: "/",
    ...(expiresAt ? { expires: expiresAt } : {}),
  };
}

export function readSessionToken(req: Request): string | undefined {
  const token = (req.cookies as Record<string, unknown> | undefined)?.[SESSION_COOKIE];
  return typeof token === "string" && token.length > 0 ? token : undefined;
}

/**
 * 로그인이 필요한 라우터에 거는 미들웨어. 비로그인이면 401,
 * 로그인 상태면 res.locals.user 에 사용자를 담는다. (앞으로 게시판 등에서 사용)
 */
export function requireUser(auth: AuthService): RequestHandler {
  return async (req, res, next) => {
    try {
      const token = readSessionToken(req);
      const user: PublicUser | null = token ? await auth.getSessionUser(token) : null;
      if (!user) {
        res.status(401).json({ error: "로그인이 필요해요." });
        return;
      }
      res.locals.user = user;
      next();
    } catch (e) {
      next(e);
    }
  };
}
