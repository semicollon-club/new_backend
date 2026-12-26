import type { Request, RequestHandler } from "express";

/**
 * Vercel 이 알려 주는 방문자 IP. 없으면 req.ip.
 * Funnel 주소로 직접 부르면 이 헤더를 꾸며낼 수 있다. 그래서 인증·권한에는 쓰지 말고,
 * 횟수 제한에 쓸 때도 req.ip 기준의 넉넉한 제한을 함께 건다.
 */
export function visitorIp(req: Request): string {
  return req.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() || req.ip || "unknown";
}

/**
 * 아주 단순한 메모리 기반 요청 횟수 제한 (IP 별 고정 창).
 * 서버 1대 기준이다 — 여러 대로 늘리면 Redis 같은 공용 저장소로 옮겨야 한다.
 * 기본 기준은 req.ip 다. 운영에서는 Vercel(semicollon.com/api) → Tailscale Funnel 을 거치므로
 * req.ip 가 방문자가 아니라 Vercel 서버의 IP 다. 방문자별 제한에는 key: visitorIp 를 쓴다.
 */
export function rateLimit(opts: {
  /** 창 길이 (ms) */
  windowMs: number;
  /** 창 안에서 허용하는 요청 수 */
  max: number;
  message: string;
  /** 무엇을 기준으로 셀지 (기본: req.ip) */
  key?: (req: Request) => string;
  now?: () => number;
}): RequestHandler {
  const now = opts.now ?? Date.now;
  const hits = new Map<string, { count: number; resetAt: number }>();

  return (req, res, next) => {
    const t = now();
    // 맵이 커지지 않게 가끔 만료된 항목을 지운다.
    if (hits.size > 1000) {
      for (const [key, v] of hits) if (v.resetAt <= t) hits.delete(key);
    }
    const key = opts.key?.(req) ?? req.ip ?? "unknown";
    const entry = hits.get(key);
    if (!entry || entry.resetAt <= t) {
      hits.set(key, { count: 1, resetAt: t + opts.windowMs });
      next();
      return;
    }
    if (entry.count >= opts.max) {
      res.setHeader("Retry-After", String(Math.ceil((entry.resetAt - t) / 1000)));
      res.status(429).json({ error: opts.message });
      return;
    }
    entry.count++;
    next();
  };
}
