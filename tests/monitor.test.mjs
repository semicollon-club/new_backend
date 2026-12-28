import { test } from "node:test";
import assert from "node:assert/strict";
import { advance, alarms, announce, probe } from "../scripts/deploy/monitor.mjs";
import { outside } from "../scripts/deploy/external.mjs";
import { notify } from "../scripts/deploy/notify.mjs";

const at = Date.now();
const sha = "c".repeat(40);
const point = { at, cpu: 92, memory: 30, disk: 40 };
const service = { env: "dev", ready: true, alive: true, sha, boot: true, autoDeploy: true, ms: 8 };
const backup = { verifiedAt: at - 3000, copiedAt: at - 500, copy: "ok", scheduled: true, failed: false };
const clean = advance({}, point, [service], backup, 500);

test("restore verification and copies are independent signals", () => {
  assert.deepEqual(clean.alerts, []);
  for (const copy of ["failed", "unknown", "disabled"]) {
    assert.deepEqual(alarms({ ...clean, backup: { ...backup, copy } }), ["copy_" + copy]);
  }
  assert.deepEqual(alarms({ ...clean, backup: { ...backup, copiedAt: at - 4000 } }), ["copy_overdue"]);
  const missing = { ...backup, verifiedAt: null, scheduled: false, failed: true };
  assert.deepEqual(alarms({ ...clean, backup: missing }), ["backup_timer", "backup_failed", "backup_unknown"]);
  assert.deepEqual(alarms({ ...clean, at: at + 27 * 3600_000 }), ["backup_overdue", "copy_overdue"]);
});

test("bounded history, alerts and no duplicate deploy after outage", () => {
  let state = clean;
  for (let i = 1; i <= 75; ++i)
    state = advance(state, { ...point, at: at + i * 60_000 }, [service], backup, 500);
  assert.equal(state.series.length, 60);
  assert.equal(state.events.length, 1);
  const down = { ...service, ready: false, alive: false, autoDeploy: false, boot: false };
  assert.deepEqual(alarms({ ...state, memory: 91, disk: 95, services: [down] }),
    ["cpu_high", "memory_high", "disk_high", "dev_offline", "dev_deploy", "dev_boot"]);
  state = advance(state, point, [down], backup, 500);
  state = advance(state, point, [service], backup, 500);
  assert.equal(state.events.length, 1);
  assert.equal(advance(state, point, [{ ...service, sha: "b".repeat(40) }], backup, 500).events.length, 2);
});

test("optional delivery, retry on failure and one recovery", async () => {
  const state = { ...clean, alerts: ["copy_failed"] };
  const messages = [];
  const send = async s => !!messages.push(s);
  await announce(state, async () => false);
  await assert.rejects(announce(state, async () => { throw Error(); }));
  await announce(state, send);
  await announce(state, send);
  state.alerts = [];
  await announce(state, send);
  assert.equal(messages.length, 2);
  assert.match(messages[1], /resolved/);
  assert.equal(await notify("test", ""), false);
  await assert.rejects(notify("test", "https://example.org"));
  await notify("@everyone", "https://discord.com/api/webhooks/1/test", async (_, init) => {
    assert.deepEqual(JSON.parse(init.body).allowed_mentions, { parse: [] });
    assert.equal(init.redirect, "error");
    return { ok: true };
  });
});

test("external probes fail for wrong environment, SPA fallback and mixed commits", async () => {
  const fake = (env, mismatch = false) => async url => url.endsWith("/activities")
    ? new Response('<main id="root">')
    : Response.json({ ok: true, env, commit: mismatch && url.endsWith("/ready") ? "b".repeat(40) : sha });
  assert.equal((await outside("dev", fake("dev"))).ok, true);
  assert.equal((await outside("dev", fake("production"))).ok, false);
  assert.equal((await outside("dev", fake("dev", true))).ok, false);
  assert.equal((await probe("http://localhost", "dev", async () => new Response("html"))).alive, false);
});
