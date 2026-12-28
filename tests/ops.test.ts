import request from "supertest";
import { afterEach, expect, it, vi } from "vitest";
import { loadConfig } from "../src/config.js";
import { monitor } from "../src/ops/router.js";
import { alice, makeApp } from "./helpers.js";

afterEach(() => vi.unstubAllGlobals());
const token = "a".repeat(48);
const sha = "1".repeat(40);

it("starts closed and rejects malformed identities", () => {
  const env = { DATABASE_URL: "postgres://localhost/club" };
  expect(loadConfig(env).opsAdminIds).toEqual([]);
  expect(() => loadConfig({ ...env, OPS_ADMIN_IDS: "operator" })).toThrow(/OPS_ADMIN/);
  expect(() => loadConfig({ ...env, ASAHI_OPS_TOKEN: "short" })).toThrow(/ASAHI/);
});

it("only an allowlisted session can read the dashboard, with no request details", async () => {
  const ids: string[] = [];
  const { agent, store } = makeApp({ opsAdminIds: ids, asahiOpsToken: token });
  for (const path of ["/metrics", "/ops/access", "/ops/releases", "/ops/command?q=/health"])
    await agent.get(path).set("Authorization", "Bearer " + token).expect(401).expect("Cache-Control", /no-store/);
  const { body } = await agent.post("/auth/register").send(alice).expect(201);
  await agent.post("/auth/login").send({ username: alice.username, password: alice.password }).expect(200);
  await agent.get("/metrics").expect(403);
  ids.push(body.user.id);
  await agent.get("/ops/access").expect(200, { allowed: true });
  await agent.get("/ops/asahi?q=/health").expect(401);
  vi.spyOn(store, "databaseStats").mockResolvedValue({ connections: 2, limit: 100 });
  await agent.get("/health").expect(200);
  const result = await agent.get("/metrics").expect(200);
  expect(result.body).toMatchObject({ database: { connections: 2 }, traffic: { requests: 2, errors: 0 } });
  expect(result.text).not.toContain(alice.username);
  await agent.get("/ops/command").query({ q: "/health" }).expect(200);
  ids.length = 0;
  await agent.get("/ops/command").query({ q: "/health" }).expect(403);
});

it("Asahi is opt-in and can only run read-only queries", async () => {
  const { app } = makeApp({ asahiOpsToken: token });
  const query = (q: string) => request(app).get("/ops/asahi").set("Authorization", "Bearer " + token).query({ q });
  await request(makeApp().app).get("/ops/asahi?q=/health").set("Authorization", "Bearer " + token).expect(401);
  await request(app).get("/ops/asahi?q=/health").set("Authorization", "Bearer " + "b".repeat(48)).expect(401);
  const send = vi.fn(async (url: string) => {
    if (url.endsWith("/pulls/57")) return Response.json({ head: { sha } });
    if (url.includes("check-runs")) return Response.json({ check_runs: [
      { name: "test", app: { slug: "other" }, conclusion: "success" },
      { name: "test", app: { slug: "github-actions" }, conclusion: "failure", id: 3 },
    ] });
    if (url.endsWith("/jobs/3")) return Response.json({ steps: [{ conclusion: "failure", name: "Tests" }] });
    if (url.includes("compare")) return Response.json({ ahead_by: 1, commits: [{ commit: { message: "A change\nbody" } }] });
    return new Response("", { status: 404 });
  });
  vi.stubGlobal("fetch", send);
  for (const q of ["/deploy", "/ci -1", "/ci 1/path", "/health\n/release", "https://example.org"])
    await query(q).expect(400);
  await query("/health").expect(200);
  expect(send).not.toHaveBeenCalled();
  expect((await query("/deploy status").expect(200)).body.text).toContain("FE production · GitHub unavailable");
  expect((await query("/ci be 57").expect(200)).body.text).toContain("Failed step · Tests");
  const release = await query("/release").expect(200);
  expect(release.body.text).toContain("A change");
  expect(release.body.text).not.toContain("body");
  await query("/ci 999").expect(502);
  expect(send.mock.calls.every(([url]) => url.startsWith("https://api.github.com/repos/semicollon-club/"))).toBe(true);
});

it("invalid or old host samples are never reported as live", async () => {
  expect(await monitor(async () => "{}")).toBeNull();
  const service = { alive: true, ready: true, boot: true, autoDeploy: true, sha, ms: 4 };
  const data = await monitor(async () => JSON.stringify({
    at: 0, cpu: null, memory: 20, disk: 50, uptime: 100, series: [], alerts: [], events: [], secret: "hidden",
    services: [{ ...service, env: "dev" }, { ...service, env: "production" }],
    backup: { verifiedAt: null, copiedAt: null, copy: "unknown", scheduled: true, failed: false },
  }));
  expect(data?.stale).toBe(true);
  expect(data).not.toHaveProperty("secret");
});
