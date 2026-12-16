import type { RequestHandler } from "express";

// 쿠키를 포함한 교차 출처 요청을 위한 CORS.
// credentials 를 허용할 때는 Access-Control-Allow-Origin 에 "*" 를 쓸 수 없어서,
// 허용 목록에 있는 origin 만 그대로 돌려준다. 목록에 없으면 헤더를 붙이지 않는다
// (브라우저가 응답을 막는다).
export function cors(allowedOrigins: string[]): RequestHandler {
  const allowed = new Set(allowedOrigins);
  return (req, res, next) => {
    const origin = req.headers.origin;
    res.vary("Origin");
    if (origin && allowed.has(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Access-Control-Allow-Credentials", "true");
    }
    if (req.method === "OPTIONS") {
      res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,DELETE");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type");
      res.setHeader("Access-Control-Max-Age", "600");
      res.status(204).end();
      return;
    }
    next();
  };
}
