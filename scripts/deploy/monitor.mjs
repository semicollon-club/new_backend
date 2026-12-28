import { execFileSync } from "node:child_process";
import { readFileSync, renameSync, statfsSync, statSync, writeFileSync } from "node:fs";
import { cpus, uptime } from "node:os";
import { setTimeout as pause } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { notify } from "./notify.mjs";

const file = "/var/lib/semicolon-monitor/status.json";
const markers = "/var/lib/semicolon-backup-status/";
const percent = (used, total) => Math.min(100, Math.max(0, Math.round(1000 * used / total) / 10));
function check(...args) {
  try {
    execFileSync("systemctl", args, { stdio: "ignore", timeout: 1500 });
    return true;
  } catch { return false; }
}
function timer(unit) {
  return check("is-enabled", unit) && check("is-active", unit);
}
function modified(marker) {
  try { return Math.floor(statSync(markers + marker).mtimeMs) || null; } catch { return null; }
}
function backupStatus() {
  let copy;
  try { copy = readFileSync(markers + "copy", "utf8").trim(); } catch { /* no run yet */ }
  return {
    verifiedAt: modified("verified"), copiedAt: modified("copied"),
    copy: ["ok", "failed", "disabled"].includes(copy) ? copy : "unknown",
    scheduled: timer("semicolon-backup.timer"), failed: check("is-failed", "semicolon-backup.service"),
  };
}

export async function probe(origin, env, send = fetch) {
  async function get(path) {
    try {
      const response = await send(origin + path, {
        redirect: "error", signal: AbortSignal.timeout(4000), cache: "no-store",
      });
      if (!response.ok) return null;
      const data = await response.json();
      return data.ok === true && data.env === env && /^[0-9a-f]{40}$/.test(data.commit) ? data.commit : null;
    } catch { return null; }
  }
  const start = performance.now();
  const [sha, db] = await Promise.all([get("/health"), get("/ready")]);
  const ready = !!sha && db === sha;
  return { env, sha, alive: !!sha, ready, ms: ready ? Math.round(performance.now() - start) : null };
}

async function service(env, port) {
  const result = await probe("http://127.0.0.1:" + port, env);
  const deploy = "semicolon-deploy@" + env;
  return {
    ...result,
    autoDeploy: timer(deploy + ".timer") && !check("is-failed", deploy + ".service"),
    boot: check("is-enabled", "semicolon-backend@" + env + ".service"),
  };
}

function ticks() {
  return cpus().reduce(({ idle, total }, { times }) => ({
    idle: idle + times.idle, total: total + Object.values(times).reduce((a, b) => a + b, 0),
  }), { idle: 0, total: 0 });
}
async function sample() {
  const first = ticks();
  await pause(400);
  const last = ticks();
  const delta = last.total - first.total;
  const mem = readFileSync("/proc/meminfo", "utf8");
  const total = Number(/MemTotal:\s+(\d+)/.exec(mem)?.[1]);
  const available = Number(/MemAvailable:\s+(\d+)/.exec(mem)?.[1]);
  const disks = ["/", "/var/lib/postgresql", "/var/backups"].map(path => {
    const { blocks, bavail } = statfsSync(path);
    return percent(blocks - bavail, blocks);
  });
  return {
    at: Date.now(), cpu: delta > 0 ? percent(delta - last.idle + first.idle, delta) : null,
    memory: percent(total - available, total), disk: Math.max(...disks),
  };
}

export function alarms({ at, memory, disk, services, backup, series }) {
  const alerts = [];
  if (series.length >= 3 && series.slice(-3).every(s => s.cpu >= 90)) alerts.push("cpu_high");
  if (memory >= 90) alerts.push("memory_high");
  if (disk >= 90) alerts.push("disk_high");
  const old = when => !when || when > at + 30_000 || at - when > 26 * 3600_000;
  if (!backup.scheduled) alerts.push("backup_timer");
  if (backup.failed) alerts.push("backup_failed");
  if (!backup.verifiedAt) alerts.push("backup_unknown");
  else if (old(backup.verifiedAt)) alerts.push("backup_overdue");
  if (backup.copy !== "ok") alerts.push("copy_" + backup.copy);
  else if (old(backup.copiedAt) || backup.copiedAt < backup.verifiedAt) alerts.push("copy_overdue");
  for (const s of services) {
    if (!s.alive) alerts.push(s.env + "_offline");
    else if (!s.ready) alerts.push(s.env + "_readiness");
    else if (s.ms > 1500) alerts.push(s.env + "_slow");
    if (!s.autoDeploy) alerts.push(s.env + "_deploy");
    if (!s.boot) alerts.push(s.env + "_boot");
  }
  return alerts;
}

export function advance(previous, point, services, backup, up) {
  const series = [...(previous.series ?? []).filter(s => s.at < point.at && point.at - s.at < 3600_000), point].slice(-60);
  const events = [...(previous.events ?? [])];
  for (const s of services) {
    if (s.ready && events.find(e => e.env === s.env)?.sha !== s.sha)
      events.unshift({ at: point.at, env: s.env, sha: s.sha });
  }
  const state = { ...point, uptime: up, series, events: events.slice(0, 30), services, backup };
  return { ...state, alerts: alarms(state), delivered: previous.delivered ?? [], releases: previous.releases ?? {} };
}

function write(state) {
  writeFileSync(file + ".tmp", JSON.stringify(state) + "\n", { mode: 0o644 });
  renameSync(file + ".tmp", file);
}

export async function announce(state, send = notify) {
  const messages = [];
  if (state.alerts.join() !== state.delivered.join())
    messages.push(state.alerts.length ? "Alerts · " + state.alerts.join(", ") : "All host alerts resolved");
  const releases = { ...state.releases };
  for (const { env, ready, sha } of state.services) {
    if (ready && releases[env] !== sha) {
      if (releases[env]) messages.push(env + " · backend ready · " + sha.slice(0, 8));
      releases[env] = sha;
    }
  }
  if (messages.length) {
    const message = "Semicolon · " + messages.join("\n");
    console.log(message);
    if (!await send(message)) return;
  }
  state.delivered = state.alerts;
  state.releases = releases;
}

async function main() {
  let previous = {};
  try { previous = JSON.parse(readFileSync(file, "utf8")); } catch { /* first run */ }
  const [point, dev, production] = await Promise.all([sample(), service("dev", 8789), service("production", 8788)]);
  const state = advance(previous, point, [dev, production], backupStatus(), Math.floor(uptime()));
  write(state);
  if (process.env.OPS_DISCORD_WEBHOOK) {
    await announce(state);
    write(state);
  } else if (state.alerts.join() !== (previous.alerts ?? []).join()) {
    console.log("Host alerts · " + (state.alerts.join(", ") || "resolved"));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
