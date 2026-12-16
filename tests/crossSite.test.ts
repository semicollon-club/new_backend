import request from "supertest";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { alice, FRONT_ORIGIN, makeApp } from "./helpers.js";

function sidCookie(res: request.Response): string | undefined {
  const raw = res.headers["set-cookie"] as unknown as string[] | undefined;
  return raw?.find((c) => c.startsWith("sid="));
}

describe("다른 사이트 프론트용 쿠키 (COOKIE_SAMESITE=none)", () => {
  it("로그인 쿠키에 SameSite=None · Secure · Partitioned 가 붙는다", async () => {
    const { app } = makeApp({ cookieSameSite: "none" });
    await request(app).post("/auth/register").send(alice).expect(201);
    const res = await request(app).post("/auth/login").set("Origin", FRONT_ORIGIN).send(alice);
    expect(res.status).toBe(200);
    const cookie = sidCookie(res)!;
    expect(cookie).toMatch(/SameSite=None/);
    expect(cookie).toMatch(/Secure/);
    expect(cookie).toMatch(/Partitioned/);
    expect(cookie).toMatch(/HttpOnly/);
  });

  it("로그아웃도 같은 속성으로 쿠키를 지운다 (속성이 다르면 브라우저가 못 지운다)", async () => {
    const { app } = makeApp({ cookieSameSite: "none" });
    const res = await request(app).post("/auth/logout").set("Origin", FRONT_ORIGIN);
    const cookie = sidCookie(res)!;
    expect(cookie).toMatch(/sid=;/);
    expect(cookie).toMatch(/SameSite=None/);
    expect(cookie).toMatch(/Partitioned/);
  });

  it("기본값(lax)에는 Partitioned 가 붙지 않는다", async () => {
    const { app } = makeApp();
    await request(app).post("/auth/register").send(alice);
    const cookie = sidCookie(await request(app).post("/auth/login").send(alice))!;
    expect(cookie).toMatch(/SameSite=Lax/);
    expect(cookie).not.toMatch(/Partitioned/);
  });
});

describe("Origin 검사 (CSRF 방어)", () => {
  it("허용되지 않은 사이트에서 온 POST 는 403", async () => {
    const { app } = makeApp({ cookieSameSite: "none" });
    for (const path of ["/auth/register", "/auth/login", "/auth/logout"]) {
      const res = await request(app).post(path).set("Origin", "https://evil.example").send(alice);
      expect(res.status, path).toBe(403);
      expect(res.body.error).toBe("허용되지 않은 출처의 요청이에요.");
    }
  });

  it("허용된 프론트의 POST 와 Origin 없는 요청은 통과", async () => {
    const { app } = makeApp({ cookieSameSite: "none" });
    expect((await request(app).post("/auth/register").set("Origin", FRONT_ORIGIN).send(alice)).status).toBe(201);
    expect((await request(app).post("/auth/logout")).status).toBe(200);
  });

  it("GET 은 Origin 과 관계없이 통과 (CORS 가 응답 읽기를 막는다)", async () => {
    const { app } = makeApp();
    const res = await request(app).get("/auth/me").set("Origin", "https://evil.example");
    expect(res.status).toBe(200);
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
  });
});

describe("COOKIE_SAMESITE 설정값", () => {
  const base = { DATABASE_URL: "postgresql://x" };
  it("기본은 lax, none 은 대소문자 무시", () => {
    expect(loadConfig(base).cookieSameSite).toBe("lax");
    expect(loadConfig({ ...base, COOKIE_SAMESITE: "None" }).cookieSameSite).toBe("none");
  });
  it("잘못된 값이면 시작을 막는다", () => {
    expect(() => loadConfig({ ...base, COOKIE_SAMESITE: "strict" })).toThrow(/COOKIE_SAMESITE/);
  });
});
