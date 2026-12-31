import bcrypt from "bcryptjs";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCounter } from "../src/http/rateLimit.js";
import { alice, makeApp } from "./helpers.js";

const bob = { username: "bob_02", password: "password456", displayName: "밥" };
const MINUTE = 60_000;

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); });
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** alice 와 bob 이 가입되어 있는 앱. login 은 쿠키가 없는 새 브라우저의 시도다. */
async function setup() {
  const { app, store } = makeApp();
  for (const user of [alice, bob]) await request(app).post("/auth/register").send(user).expect(201);
  const login = (username: string, password: string, ip = "203.0.113.1") =>
    request(app).post("/auth/login").set("X-Vercel-Forwarded-For", ip).send({ username, password });
  const failTimes = async (times: number, username: string, ip?: (i: number) => string) => {
    for (let i = 0; i < times; i++) await login(username, "wrong-password", ip?.(i)).expect(401);
  };
  return { app, store, login, failTimes };
}

/** 비밀번호 확인을 빠르게 건너뛴다. 횟수만 보면 되는 시험에 쓴다. */
const alwaysWrong = () => vi.spyOn(bcrypt, "compare").mockImplementation(async () => false);

describe("로그인 실패 횟수 제한", () => {
  it("한 계정을 10번 틀리면 맞는 비밀번호도 확인하지 않고 막고, 15분 뒤에 풀린다", async () => {
    const { login, failTimes } = await setup();
    await failTimes(10, alice.username);
    const compare = vi.spyOn(bcrypt, "compare");
    const blocked = await login(alice.username.toUpperCase(), alice.password).expect(429);
    expect(blocked.body.error).toMatch(/15분쯤 뒤에/);
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);
    expect(blocked.headers["set-cookie"]).toBeUndefined();
    expect(compare).not.toHaveBeenCalled();

    vi.setSystemTime(Date.now() + Number(blocked.headers["retry-after"]) * 1000);
    await login(alice.username, alice.password).expect(200);
  });

  it("IP 를 바꿔 가며 노려도 계정 기준으로 막고, 다른 계정은 그대로 로그인된다", async () => {
    const { login, failTimes } = await setup();
    await failTimes(10, alice.username, (i) => `198.51.100.${i}`);
    await login(alice.username, alice.password, "192.0.2.1").expect(429);
    await login(bob.username, bob.password, "192.0.2.1").expect(200);
  });

  it("없는 아이디도 똑같이 막아서, 막히는지로 아이디가 있는지 알 수 없다", async () => {
    const { login, failTimes } = await setup();
    await failTimes(10, "nobody");
    const missing = await login("nobody", "x").expect(429);
    await failTimes(10, alice.username);
    const existing = await login(alice.username, "x").expect(429);
    expect(missing.body).toEqual(existing.body);
  });

  it("한꺼번에 보내도 10번까지만 확인한다", async () => {
    const { login } = await setup();
    const statuses = (await Promise.all(Array.from({ length: 30 }, () => login(alice.username, "wrong-password")))).map((r) => r.status);
    expect(statuses.filter((s) => s === 401)).toHaveLength(10);
    expect(statuses.filter((s) => s === 429)).toHaveLength(20);
  });

  it("성공은 세지 않아서, 같은 학교 IP 에서 여럿이 로그인해도 막히지 않는다", async () => {
    const { login } = await setup();
    vi.spyOn(bcrypt, "compare").mockImplementation(async () => true);
    for (let i = 0; i < 60; i++) await login(i % 2 ? alice.username : bob.username, "x").expect(200);
  });

  it("비밀번호와 상관없는 서버 오류는 세지 않는다", async () => {
    const { login, store } = await setup();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = vi.spyOn(store, "insertSession").mockRejectedValue(new Error("db down"));
    for (let i = 0; i < 12; i++) await login(alice.username, alice.password).expect(500);
    broken.mockRestore();
    await login(alice.username, alice.password).expect(200);
  });

  it("한 IP 에서 여러 계정을 노리면 50번에 그 IP 를 막는다", async () => {
    const { login, failTimes } = await setup();
    const compare = alwaysWrong();
    for (let i = 0; i < 10; i++) await failTimes(5, `target_${i}`);
    compare.mockRestore();
    await login(bob.username, bob.password).expect(429);
    await login(bob.username, bob.password, "192.0.2.1").expect(200);
  });

  it("방문자 IP 헤더를 매번 꾸며도 접속한 서버 하나에 300번까지다", async () => {
    const { login } = await setup();
    alwaysWrong();
    const attempts = Array.from({ length: 300 }, (_, i) => () => login(`user_${i}`, "x", `198.51.100.${i}`));
    while (attempts.length) for (const res of await Promise.all(attempts.splice(0, 50).map((send) => send()))) expect(res.status).toBe(401);
    await login("another", "x", "192.0.2.1").expect(429);
  });
});

describe("로그인한 적이 있는 브라우저", () => {
  async function knownBrowser() {
    const context = await setup();
    const browser = request.agent(context.app);
    const res = await browser.post("/auth/login").send(alice).expect(200);
    const cookie = (res.headers["set-cookie"] as unknown as string[]).find((c) => c.startsWith("device="))!;
    await browser.post("/auth/logout").expect(200);
    return { ...context, browser, cookie };
  }

  it("남이 계정을 막아도 주인은 쓰던 브라우저로 로그인한다", async () => {
    const { browser, login, failTimes } = await knownBrowser();
    await failTimes(10, alice.username);
    await login(alice.username, alice.password).expect(429);
    await browser.post("/auth/login").send(alice).expect(200);
  });

  it("그 브라우저에서 틀린 것도 따로 10번까지만 받는다", async () => {
    const { browser, login } = await knownBrowser();
    for (let i = 0; i < 10; i++) await browser.post("/auth/login").send({ ...alice, password: "wrong-password" }).expect(401);
    await browser.post("/auth/login").send(alice).expect(429);
    await login(alice.username, alice.password).expect(200); // 다른 브라우저는 막지 않는다
  });

  it("쿠키는 JS 가 읽을 수 없고, 그 계정에만 통하며, 꾸며낼 수 없다", async () => {
    const { app, cookie, failTimes } = await knownBrowser();
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Lax/);
    expect(cookie).not.toContain(alice.username);
    const value = cookie.split(";")[0]!;
    const attempt = (user: typeof alice, sent: string) => request(app).post("/auth/login").set("Cookie", sent).send(user);

    for (const user of [alice, bob]) await failTimes(10, user.username);
    await attempt(bob, value).expect(429);
    for (const forged of ["device=", "device=x", "device=x.y", value.slice(0, -1) + (value.endsWith("A") ? "B" : "A"), value.replace("=", "=x")]) {
      await attempt(alice, forged).expect(429);
    }
    await attempt(alice, value).expect(200);
    // 이 쿠키만으로는 로그인되지 않는다
    expect((await request(app).get("/auth/me").set("Cookie", value)).body).toEqual({ user: null });
  });
});

describe("createCounter", () => {
  it("한도에 닿은 것이 하나라도 있으면 나머지도 세지 않는다", () => {
    const counter = createCounter(1000, () => 0);
    const both = [{ key: "a", max: 1 }, { key: "b", max: 2 }];
    expect(counter.take(both)).toBe(0);
    expect(counter.take(both)).toBe(1000);
    expect(counter.take([{ key: "b", max: 2 }])).toBe(0);
    expect(counter.take([{ key: "b", max: 2 }])).toBe(1000);
    counter.giveBack([{ key: "b", max: 2 }]);
    expect(counter.take([{ key: "b", max: 2 }])).toBe(0);
  });

  it("만료된 항목은 지워서 메모리가 계속 늘지 않는다", () => {
    let t = 0;
    const entries = new Map();
    const counter = createCounter(15 * MINUTE, () => t, entries);
    for (let i = 0; i < 5000; i++) counter.take([{ key: `k${i}`, max: 1 }]);
    expect(entries.size).toBe(5000);
    t = 16 * MINUTE;
    counter.take([{ key: "next", max: 1 }]);
    expect([...entries.keys()]).toEqual(["next"]);
  });
});
