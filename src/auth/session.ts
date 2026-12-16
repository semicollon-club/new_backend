import type { CookieOptions, Request, RequestHandler } from "express";
import type { AuthService, PublicUser } from "./service.js";

/** 세션 쿠키 이름 */
export const SESSION_COOKIE = "sid";

export function sessionCookieOptions(production: boolean, expiresAt?: Date): CookieOptions {
  return {
    httpOnly: true, // JS 에서 읽을 수 없음 → XSS 로 토큰을 훔칠 수 없다
    secure: production, // 운영(HTTPS)에서만 전송
    // semicollon.com ↔ api.semicollon.com 은 같은 사이트라 Lax 로 충분하다.
    // Lax 는 다른 사이트에서 시작된 POST 에 쿠키를 싣지 않아 CSRF 방어에도 유리하다.
    sameSite: "lax",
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
