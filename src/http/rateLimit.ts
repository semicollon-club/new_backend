import type { RequestHandler } from "express";

/**
 * 아주 단순한 메모리 기반 요청 횟수 제한 (IP 별 고정 창).
 * 서버 1대 기준이다 — 여러 대로 늘리면 Redis 같은 공용 저장소로 옮겨야 한다.
 * app.set("trust proxy", 1) 덕분에 Railway 프록시 뒤에서도 req.ip 가 실제 사용자 IP 다.
 */
export function rateLimit(opts: {
  /** 창 길이 (ms) */
  windowMs: number;
  /** 창 안에서 허용하는 요청 수 */
  max: number;
  message: string;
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
    const key = req.ip ?? "unknown";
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
