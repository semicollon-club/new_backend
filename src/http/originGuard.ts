import type { RequestHandler } from "express";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * CSRF 방어: 데이터를 바꾸는 요청(POST·PUT·PATCH·DELETE)은 허용목록의 origin 에서 온 것만 받는다.
 *
 * 세션 쿠키가 SameSite=None 이면 다른 사이트에서 몰래 보낸 폼 요청에도 쿠키가 실린다.
 * 브라우저는 이런 요청에 Origin 헤더를 반드시 붙이므로, Origin 이 허용목록에 없으면 거절한다.
 * Origin 이 없는 요청(curl, 서버 간 호출)은 브라우저 쿠키를 탈취해 쓸 수 없으니 통과시킨다.
 */
export function originGuard(allowedOrigins: string[]): RequestHandler {
  const allowed = new Set(allowedOrigins);
  return (req, res, next) => {
    const origin = req.headers.origin;
    if (SAFE_METHODS.has(req.method) || !origin || allowed.has(origin)) {
      next();
      return;
    }
    res.status(403).json({ error: "허용되지 않은 출처의 요청이에요." });
  };
}
