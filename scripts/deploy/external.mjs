import { appendFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { probe } from "./monitor.mjs";
import { notify } from "./notify.mjs";

export async function outside(env, send = fetch) {
  const url = env === "dev" ? "https://dev.semicollon.com" : "https://www.semicollon.com";
  const site = send(url + "/activities", { signal: AbortSignal.timeout(5000), redirect: "error" })
    .then(async r => r.ok && (await r.text()).includes('id="root"')).catch(() => false);
  const status = await probe(url + "/api", env, send);
  const issues = [];
  if (!await site) issues.push("site");
  if (!status.alive) issues.push("API or environment");
  else if (!status.ready) issues.push("readiness or version mismatch");
  return { ok: !issues.length, line: env + " · " + (issues.join(", ") || "OK · " + status.sha.slice(0, 8)) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const results = await Promise.all(["dev", "production"].map(async env => {
    const first = await outside(env);
    if (first.ok) return first;
    await delay(15_000);
    return outside(env);
  }));
  const report = results.map(r => r.line).join("\n");
  console.log(report);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report + "\n");
  const failed = results.some(r => !r.ok);
  if (failed) process.exitCode = 1;
  if (failed || process.env.PREVIOUS === "failure") {
    await notify("Semicolon · " + (failed ? "External check failed" : "External checks recovered") + "\n" + report);
  }
}
