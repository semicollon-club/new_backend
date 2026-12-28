import { test } from "node:test";
import assert from "node:assert/strict";
import { checkRelease } from "../scripts/deploy/check-release.mjs";

const sha = "a".repeat(40);
const good = { ok: true, env: "production", commit: sha };
const url = "https://www.semicollon.com/api";

test("health와 ready 모두 동일한 운영 릴리스여야 한다", async (t) => {
  const calls = t.mock.method(globalThis, "fetch", async () => Response.json(good));
  await checkRelease(url, "production", sha);
  assert.deepEqual(calls.mock.calls.map(({ arguments: [u] }) => u), [url + "/health", url + "/ready"]);
});

for (const [name, response] of Object.entries({
  redirect: new Response(null, { status: 308 }),
  spa: new Response(sha),
  stale: Response.json({ ...good, commit: sha + "0" }),
  wrongEnv: Response.json({ ...good, env: "dev" }),
  failed: Response.json({ ...good, ok: false }),
  unavailable: Response.json(good, { status: 503 }),
})) {
  test(`ready 응답 거부: ${name}`, async (t) => {
    t.mock.method(globalThis, "fetch", async (u) => u.endsWith("/health") ? Response.json(good) : response);
    await assert.rejects(checkRelease(url, "production", sha));
  });
}
