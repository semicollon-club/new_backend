import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";

export async function checkRelease(base, env, sha, paths = ["health", "ready"]) {
  if (!["production", "dev"].includes(env) || !/^[a-f0-9]{40}$/.test(sha)) throw new Error("Invalid target");
  const signal = AbortSignal.timeout(6000);
  for (const path of paths) {
    const response = await fetch(`${base}/${path}`, { signal, redirect: "manual", cache: "no-store" });
    if (response.status !== 200) throw new Error(`${path}: HTTP ${response.status}`);
    if (!/^application\/json\b/i.test(response.headers.get("content-type"))) throw new Error(`${path}: expected JSON`);
    const data = await response.json().catch(() => null);
    if (data?.ok !== true) throw new Error(`${path}: not ready`);
    if (data.env !== env) throw new Error(`${path}: wrong environment`);
    if (data.commit !== sha) throw new Error(`${path}: waiting for commit ${sha.slice(0, 8)}`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , env, sha, localPort, mode] = process.argv;
  const host = env === "production" ? "www.semicollon.com" : "dev.semicollon.com";
  const base = localPort ? `http://127.0.0.1:${Number(localPort)}` : `https://${host}/api`;
  const deadline = Date.now() + (localPort ? 30_000 : 600_000);
  const delay = localPort ? 1000 : 10_000;
  while (true) {
    try {
      await checkRelease(base, env, sha, mode === "rollback" ? ["health"] : undefined);
      console.log(`${base}: ${env} ${sha} OK`);
      break;
    } catch (error) {
      console.error(`${base}: ${error.message}`);
      if (Date.now() + delay >= deadline) {
        console.error("Check migration approvals, systemd logs and proxy routing (docs/DEPLOY.md).");
        process.exitCode = 1;
        break;
      }
      await sleep(delay);
    }
  }
}
