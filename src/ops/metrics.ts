import type { RequestHandler } from "express";
import type { Store } from "../db/store.js";

// Five minute buckets. Never store paths, query strings, identities or request bodies.
export function traffic(now = Date.now) {
  const bins = new Map<number, { requests: number; errors: number; ms: number }>();
  const minute = () => Math.floor(now() / 60_000);
  function trim() {
    for (const key of bins.keys()) if (key <= minute() - 5) bins.delete(key);
  }
  const record: RequestHandler = (req, res, next) => {
    if (!/^\/(?:health|ready|version|ops|metrics)(?:\/|$)/.test(req.path)) {
      const start = now();
      res.once("finish", () => {
        trim();
        const key = minute();
        const bin = bins.get(key) ?? { requests: 0, errors: 0, ms: 0 };
        bin.requests++;
        if (res.statusCode >= 500) bin.errors++;
        bin.ms += Math.max(0, now() - start);
        bins.set(key, bin);
      });
    }
    next();
  };
  function snapshot() {
    trim();
    let requests = 0, errors = 0, ms = 0;
    for (const bin of bins.values()) {
      requests += bin.requests;
      errors += bin.errors;
      ms += bin.ms;
    }
    return {
      requests, errors, meanMs: requests ? Math.round(ms / requests) : null,
      errorPercent: requests ? Math.round(errors * 1000 / requests) / 10 : null,
    };
  }
  return { record, snapshot };
}

export async function database(store: Store) {
  const start = performance.now();
  try {
    const stats = await store.databaseStats();
    return { ...stats, ms: Math.round(performance.now() - start) };
  } catch {
    return null;
  }
}
