import type { Request, RequestHandler, Response } from "express";

/**
 * Vercel 이 알려 주는 방문자 IP. 없으면 req.ip.
 * Funnel 주소로 직접 부르면 이 헤더를 꾸며낼 수 있다. 그래서 인증·권한에는 쓰지 말고,
 * 횟수 제한에 쓸 때도 req.ip 기준의 넉넉한 제한을 함께 건다.
 */
export function visitorIp(req: Request): string {
  return req.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() || req.ip || "unknown";
}

/** 무엇을(key) 몇 번까지(max) 허용할지 */
export interface Limit {
  key: string;
  max: number;
}

/**
 * key 별로 정해진 시간(고정 창) 동안의 횟수를 메모리에 센다.
 * 서버 1대 기준이다 — 여러 대로 늘리면 Redis 같은 공용 저장소로 옮겨야 한다. 서버를 다시 시작하면 0부터 센다.
 */
export function createCounter(windowMs: number, now: () => number = Date.now, entries = new Map<string, { count: number; resetAt: number }>()) {
  let sweepAt = 0;
  return {
    /** 모든 key 를 한 번씩 세고 0 을 돌려준다. 하나라도 한도에 닿았으면 세지 않고, 풀릴 때까지 남은 시간(ms)을 돌려준다. */
    take(limits: Limit[]): number {
      const t = now();
      // 맵이 커지지 않게 1분에 한 번 만료된 항목을 지운다.
      if (t >= sweepAt) {
        sweepAt = t + 60_000;
        for (const [key, entry] of entries) if (entry.resetAt <= t) entries.delete(key);
      }
      const current = limits.map(({ key, max }) => {
        const entry = entries.get(key);
        return { key, max, entry: entry && entry.resetAt > t ? entry : { count: 0, resetAt: t + windowMs } };
      });
      const wait = Math.max(0, ...current.filter(({ entry, max }) => entry.count >= max).map(({ entry }) => entry.resetAt - t));
      if (wait > 0) return wait;
      for (const { key, entry } of current) {
        entry.count++;
        entries.set(key, entry);
      }
      return 0;
    },

    /** take 로 센 한 번을 되돌린다 */
    giveBack(limits: Limit[]): void {
      for (const { key } of limits) {
        const entry = entries.get(key);
        if (entry && entry.count > 0) entry.count--;
      }
    },
  };
}

/**
 * 요청 횟수 제한 미들웨어. 성공과 실패를 가리지 않고 모두 센다.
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
  const counter = createCounter(opts.windowMs, opts.now);
  return (req, res, next) => {
    const wait = counter.take([{ key: opts.key?.(req) ?? req.ip ?? "unknown", max: opts.max }]);
    if (wait > 0) tooMany(res, wait, opts.message);
    else next();
  };
}

/** 429 와 함께 몇 초 뒤에 다시 시도하면 되는지 알려 준다 */
export function tooMany(res: Response, waitMs: number, message: string): void {
  res.setHeader("Retry-After", String(Math.ceil(waitMs / 1000)));
  res.status(429).json({ error: message });
}
