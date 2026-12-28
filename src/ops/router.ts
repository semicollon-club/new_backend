import { timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { requireUser } from "../auth/session.js";
import type { AuthService } from "../auth/service.js";
import type { Config } from "../config.js";
import type { Store } from "../db/store.js";
import { rateLimit } from "../http/rateLimit.js";
import { checkPull, frontendStatus, releaseReport } from "./github.js";
import { database, traffic } from "./metrics.js";

const percent = z.number().min(0).max(100);
const sample = z.object({ at: z.number(), cpu: percent.nullable(), memory: percent, disk: percent });
const environment = z.enum(["dev", "production"]);
const hash = z.string().regex(/^[a-f0-9]{40}$/);
const snapshot = sample.extend({
  uptime: z.number(),
  services: z.array(z.object({
    env: environment, sha: hash.nullable(), alive: z.boolean(), ready: z.boolean(),
    ms: z.number().nullable(), autoDeploy: z.boolean(), boot: z.boolean(),
  })).length(2),
  backup: z.object({
    verifiedAt: z.number().nullable(), copiedAt: z.number().nullable(),
    copy: z.enum(["ok", "disabled", "failed", "unknown"]), scheduled: z.boolean(), failed: z.boolean(),
  }),
  alerts: z.array(z.string().regex(/^[a-z_]+$/)).max(32),
  series: z.array(sample).max(60),
  events: z.array(z.object({ at: z.number(), env: environment, sha: hash })).max(30),
});

export async function monitor(read = () => readFile("/var/lib/semicolon-monitor/status.json", "utf8")) {
  try {
    const data = snapshot.parse(JSON.parse(await read()));
    const age = Date.now() - data.at;
    return { ...data, stale: age > 180_000 || age < -30_000 };
  } catch {
    return null;
  }
}

type Options = Pick<Config, "opsAdminIds" | "asahiOpsToken" | "deployEnv" | "commit">;

function authorized(header: string | undefined, token: string | undefined) {
  if (!header || !token) return false;
  const input = Buffer.from(header);
  const expected = Buffer.from("Bearer " + token);
  return input.length === expected.length && timingSafeEqual(input, expected);
}

async function answer(command: string, config: Options, store: Store) {
  if (command === "/deploy status" || command === "/health") {
    const state = await monitor();
    const lines = [`API · ${config.deployEnv ?? "local"} · ${config.commit?.slice(0, 8) ?? "local"}`];
    if (command === "/health") {
      const db = await database(store);
      lines.push(db ? `PostgreSQL · ${db.ms} ms · ${db.connections}/${db.limit} connections` : "PostgreSQL · unavailable");
    }
    if (!state || state.stale) lines.push("Host monitor · " + (state ? "stale" : "no data"));
    else {
      for (const s of state.services) lines.push(
        `${s.env} · ${s.sha?.slice(0, 8) ?? "—"} · ${s.ready ? "ready" : s.alive ? "DB unavailable" : "offline"} · timer ${s.autoDeploy ? "on" : "check"}`);
      if (command === "/health") lines.push("Alerts · " + (state.alerts.join(", ") || "none"));
    }
    if (command === "/deploy status") lines.push(...await frontendStatus());
    return lines.join("\n");
  }
  if (command === "/release") {
    return (await releaseReport()).map(({ repo, pending }) => {
      if (!pending) return repo.toUpperCase() + " · GitHub unavailable";
      return [`${repo.toUpperCase()} · ${pending.count} commits ahead`, ...pending.titles, pending.url].join("\n");
    }).join("\n\n");
  }
  const match = /^\/ci (?:([fb]e) )?([1-9][0-9]{0,7})$/.exec(command);
  if (!match) return null;
  const repo = match[1] === "be" ? "be" : "fe";
  const check = await checkPull(repo, Number(match[2]));
  return [`${repo.toUpperCase()} #${match[2]} · ${check.state}`, check.step && "Failed step · " + check.step, check.url]
    .filter(Boolean).join("\n");
}

export function createOperations(auth: AuthService, config: Options, store: Store) {
  const router = Router();
  const counters = traffic();
  const noStore: RequestHandler = (_req, res, next) => {
    res.set({ "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" });
    next();
  };
  const session = requireUser(auth);
  const admin: RequestHandler = (_req, res, next) => {
    if (!config.opsAdminIds?.includes(res.locals.user.id)) {
      res.status(403).json({ error: "Operator access required." });
      return;
    }
    next();
  };
  const metrics: RequestHandler = async (_req, res) => {
    res.json({
      env: config.deployEnv ?? "local", commit: config.commit ?? null,
      traffic: counters.snapshot(), database: await database(store), host: await monitor(),
    });
  };
  const limit = rateLimit({ windowMs: 60_000, max: 30, message: "Please wait before requesting more reports." });
  const command: RequestHandler = async (req, res) => {
    const q = req.query.q;
    if (typeof q !== "string" || q.length > 60) {
      res.status(400).json({ error: "Invalid command." });
      return;
    }
    try {
      const text = await answer(q.trim(), config, store);
      if (!text) res.status(400).json({ error: "Use /health, /deploy status, /ci [fe|be] N or /release." });
      else res.json({ text });
    } catch {
      res.status(502).json({ error: "Check the PR number or retry when GitHub is available." });
    }
  };
  router.use(noStore);
  // A bot credential can only request these read-only summaries. It is never a web session.
  router.get("/asahi", (req, res, next) => {
    if (!authorized(req.get("Authorization"), config.asahiOpsToken)) {
      res.status(401).json({ error: "Unauthorized." });
      return;
    }
    next();
  }, limit, command);
  router.use(session, admin);
  router.get("/access", (_req, res) => { res.json({ allowed: true }); });
  router.get("/releases", async (_req, res) => { res.json({ reports: await releaseReport() }); });
  router.get("/command", limit, command);
  return { router, metrics: [noStore, session, admin, metrics] as const, record: counters.record };
}
