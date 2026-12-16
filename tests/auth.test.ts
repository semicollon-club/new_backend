import request from "supertest";
import { describe, expect, it } from "vitest";
import { createAuthService, hashToken, SESSION_TTL_MS } from "../src/auth/service.js";
import { alice, makeApp, makeStore } from "./helpers.js";

function sidCookie(res: request.Response): string | undefined {
  const raw = res.headers["set-cookie"] as unknown as string[] | undefined;
  return raw?.find((c) => c.startsWith("sid="));
}

describe("POST /auth/register", () => {
  it("가입하면 201 + user 를 돌려주고 세션 쿠키는 만들지 않는다", async () => {
    const { app } = makeApp();
    const res = await request(app).post("/auth/register").send(alice);
    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({ username: "alice_01", displayName: "앨리스" });
    expect(res.body.user.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(res.body.user).not.toHaveProperty("passwordHash");
    expect(sidCookie(res)).toBeUndefined();
  });

  it("같은 아이디로 다시 가입하면 409", async () => {
    const { app } = makeApp();
    await request(app).post("/auth/register").send(alice);
    const res = await request(app).post("/auth/register").send({ ...alice, displayName: "다른 사람" });
    expect(res.status).toBe(409);
    expect(res.body.error).toBe("이미 사용 중인 아이디예요.");
  });

  it.each([
    [{ ...alice, username: "AB" }, "아이디는 영소문자·숫자·_ 3~20자로 만들어 주세요."],
    [{ ...alice, username: "Alice" }, "아이디는 영소문자·숫자·_ 3~20자로 만들어 주세요."],
    [{ ...alice, password: "short" }, "비밀번호는 8자 이상이어야 해요."],
    [{ ...alice, displayName: "   " }, "이름을 입력해 주세요."],
    [{ username: "alice_01", password: "password123" }, "이름을 입력해 주세요."],
  ])("입력이 잘못되면 400 과 한국어 오류 문구 (%#)", async (body, message) => {
    const { app } = makeApp();
    const res = await request(app).post("/auth/register").send(body);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe(message);
  });

  it("이름 앞뒤 공백은 지운다", async () => {
    const { app } = makeApp();
    const res = await request(app).post("/auth/register").send({ ...alice, displayName: "  앨리스 " });
    expect(res.body.user.displayName).toBe("앨리스");
  });
});

describe("POST /auth/login", () => {
  it("성공하면 user 와 httpOnly·SameSite=Lax 세션 쿠키를 준다", async () => {
    const { app } = makeApp();
    await request(app).post("/auth/register").send(alice);
    const res = await request(app).post("/auth/login").send({ username: "alice_01", password: "password123" });
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ username: "alice_01", displayName: "앨리스" });
    const cookie = sidCookie(res);
    expect(cookie).toBeDefined();
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Lax/);
    expect(cookie).toMatch(/Expires=/);
    expect(cookie).not.toMatch(/Secure/); // production 이 아니므로
  });

  it("아이디는 대소문자를 구분하지 않는다", async () => {
    const { app } = makeApp();
    await request(app).post("/auth/register").send(alice);
    const res = await request(app).post("/auth/login").send({ username: "ALICE_01", password: "password123" });
    expect(res.status).toBe(200);
  });

  it("비밀번호가 틀리거나 없는 아이디면 같은 401 문구", async () => {
    const { app } = makeApp();
    await request(app).post("/auth/register").send(alice);
    const wrongPw = await request(app).post("/auth/login").send({ username: "alice_01", password: "nope-nope" });
    const noUser = await request(app).post("/auth/login").send({ username: "nobody", password: "password123" });
    expect(wrongPw.status).toBe(401);
    expect(noUser.status).toBe(401);
    expect(wrongPw.body.error).toBe(noUser.body.error);
    expect(sidCookie(wrongPw)).toBeUndefined();
  });

  it("빈 입력이면 400", async () => {
    const { app } = makeApp();
    const res = await request(app).post("/auth/login").send({});
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("아이디와 비밀번호를 입력해 주세요.");
  });
});

describe("GET /auth/me 와 POST /auth/logout", () => {
  it("비로그인이면 200 + user:null", async () => {
    const { app } = makeApp();
    const res = await request(app).get("/auth/me");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ user: null });
  });

  it("로그인 → me 로 복원 → 로그아웃 → me 는 null (프론트 AuthProvider 흐름)", async () => {
    const { agent } = makeApp();
    await agent.post("/auth/register").send(alice).expect(201);
    const login = await agent.post("/auth/login").send({ username: alice.username, password: alice.password });

    const me = await agent.get("/auth/me");
    expect(me.body.user).toEqual(login.body.user);

    const out = await agent.post("/auth/logout");
    expect(out.status).toBe(200);
    expect(out.body).toEqual({ ok: true });
    expect(sidCookie(out)).toMatch(/sid=;/);

    expect((await agent.get("/auth/me")).body).toEqual({ user: null });
  });

  it("로그아웃하면 그 토큰은 쿠키를 다시 보내도 무효다", async () => {
    const { app } = makeApp();
    await request(app).post("/auth/register").send(alice);
    const login = await request(app).post("/auth/login").send(alice);
    const cookie = sidCookie(login)!.split(";")[0]!;
    await request(app).post("/auth/logout").set("Cookie", cookie).expect(200);
    const me = await request(app).get("/auth/me").set("Cookie", cookie);
    expect(me.body).toEqual({ user: null });
  });

  it("엉터리 토큰이면 null", async () => {
    const { app } = makeApp();
    const res = await request(app).get("/auth/me").set("Cookie", "sid=garbage");
    expect(res.body).toEqual({ user: null });
  });

  it("로그인하지 않고 로그아웃해도 200", async () => {
    const { app } = makeApp();
    const res = await request(app).post("/auth/logout");
    expect(res.status).toBe(200);
  });
});

describe("세션 저장·만료", () => {
  it("DB 에는 토큰 원문이 아니라 해시가 들어가고, 만료되면 무효", async () => {
    const store = makeStore();
    let clock = new Date("2026-12-17T00:00:00Z");
    const auth = createAuthService(store, () => clock);
    await auth.register(alice);
    const { token } = await auth.login(alice);

    expect(await store.findSessionUser(token, clock)).toBeNull();
    expect(await store.findSessionUser(hashToken(token), clock)).not.toBeNull();
    expect(await auth.getSessionUser(token)).not.toBeNull();

    clock = new Date(clock.getTime() + SESSION_TTL_MS + 1);
    expect(await auth.getSessionUser(token)).toBeNull();
    expect(await store.deleteExpiredSessions(clock)).toBe(1);
  });
});
