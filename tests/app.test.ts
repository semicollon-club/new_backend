import request from "supertest";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { FRONT_ORIGIN, makeApp } from "./helpers.js";

describe("공통", () => {
  it("GET /health", async () => {
    const { app } = makeApp();
    const res = await request(app).get("/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
  });

  it("배포된 서버의 GET /health 는 환경 이름과 커밋도 보여 준다", async () => {
    const { deployEnv, commit } = loadConfig({ DATABASE_URL: "postgresql://x", DEPLOY_ENV: "dev", COMMIT_SHA: "abc123" });
    const { app } = makeApp({ deployEnv, commit });
    const res = await request(app).get("/health");
    expect(res.body).toEqual({ ok: true, env: "dev", commit: "abc123" });
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  it("없는 주소는 404 + { error }", async () => {
    const { app } = makeApp();
    const res = await request(app).get("/nope");
    expect(res.status).toBe(404);
    expect(typeof res.body.error).toBe("string");
  });

  it("DB 실패 시 ready만 503이고 연결 정보는 노출되지 않는다", async () => {
    const version = { env: "dev", commit: "abc" };
    const { app, store } = makeApp({ deployEnv: "dev", commit: "abc" });
    await request(app).get("/version").expect("Cache-Control", "no-store").expect(200, version);
    await request(app).get("/ready").expect(200, { ok: true, ...version });
    store.checkReady = async () => { throw new Error("private database URL"); };
    await request(app).get("/ready").expect("Cache-Control", "no-store").expect(503, { ok: false, ...version });
    await request(app).get("/health").expect(200, { ok: true, ...version });
  });

  it("깨진 JSON 은 400 + { error }", async () => {
    const { app } = makeApp();
    const res = await request(app)
      .post("/auth/login")
      .set("Content-Type", "application/json")
      .send("{not json");
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("요청 형식이 올바르지 않아요.");
  });
});

describe("CORS", () => {
  it("허용된 origin 에는 origin 을 그대로 돌려주고 credentials 를 허용한다", async () => {
    const { app } = makeApp();
    const res = await request(app).get("/auth/me").set("Origin", FRONT_ORIGIN);
    expect(res.headers["access-control-allow-origin"]).toBe(FRONT_ORIGIN);
    expect(res.headers["access-control-allow-credentials"]).toBe("true");
    expect(res.headers["vary"]).toMatch(/Origin/);
  });

  it("허용되지 않은 origin 에는 CORS 헤더를 붙이지 않는다", async () => {
    const { app } = makeApp();
    const res = await request(app).get("/auth/me").set("Origin", "https://evil.example");
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("프리플라이트(OPTIONS)는 204 와 Content-Type 헤더 허용", async () => {
    const { app } = makeApp();
    const res = await request(app)
      .options("/auth/login")
      .set("Origin", FRONT_ORIGIN)
      .set("Access-Control-Request-Method", "POST")
      .set("Access-Control-Request-Headers", "content-type");
    expect(res.status).toBe(204);
    expect(res.headers["access-control-allow-origin"]).toBe(FRONT_ORIGIN);
    expect(res.headers["access-control-allow-headers"]).toMatch(/Content-Type/);
  });
});
