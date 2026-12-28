import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { rateLimit } from "../src/http/rateLimit.js";
import { FRONT_ORIGIN, makeStoreWithDb } from "./helpers.js";

const valid = {
  name: "홍길동",
  studentId: "20260001",
  major: "컴퓨터공학과",
  contact: "01012345678",
  motivation: "함께 프로젝트를 만들어 보고 싶어요.",
  agreePrivacy: true,
};

function setup(applicationsOpen = true) {
  const { store, mem } = makeStoreWithDb();
  const app = createApp({
    store,
    config: { webOrigins: [FRONT_ORIGIN], production: false, cookieSameSite: "lax", applicationCohort: "1기", applicationsOpen },
  });
  const rows = () =>
    mem.public.many("select cohort, name, student_id, major, contact, motivation, status from web.applications");
  return { app, rows };
}

describe("모집 상태", () => {
  it("기존 설치는 접수 가능하며 잘못된 설정은 즉시 거부한다", () => {
    const env = { DATABASE_URL: "postgres://example.invalid" };
    expect(loadConfig(env).applicationsOpen).toBe(true);
    expect(loadConfig({ ...env, APPLICATIONS_OPEN: "false" }).applicationsOpen).toBe(false);
    expect(() => loadConfig({ ...env, APPLICATIONS_OPEN: "no" })).toThrow("APPLICATIONS_OPEN");
  });

  it.each([true, false])("공개 상태와 기수만 반환한다 (%s)", async (open) => {
    const { app } = setup(open);
    const res = await request(app).get("/applications/status").expect(200);
    expect(res.body).toEqual({ open, cohort: "1기" });
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  it("마감 후 직접 제출해도 저장되지 않는다", async () => {
    const { app, rows } = setup(false);
    await request(app).post("/applications").send(valid).expect(409);
    expect(rows()).toHaveLength(0);
  });
});

describe("POST /applications", () => {
  it("저장하고 201 + {ok:true}. 기수·상태·연락처 하이픈이 채워진다", async () => {
    const { app, rows } = setup();
    const res = await request(app).post("/applications").set("Origin", FRONT_ORIGIN).send(valid);
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ ok: true });
    expect(rows()).toEqual([
      {
        cohort: "1기",
        name: "홍길동",
        student_id: "20260001",
        major: "컴퓨터공학과",
        contact: "010-1234-5678",
        motivation: "함께 프로젝트를 만들어 보고 싶어요.",
        status: "pending",
      },
    ]);
  });

  it("이메일 연락처도 받는다, 앞뒤 공백은 지운다", async () => {
    const { app, rows } = setup();
    const res = await request(app)
      .post("/applications")
      .send({ ...valid, name: "  홍길동 ", contact: " hong@example.com " });
    expect(res.status).toBe(201);
    expect(rows()[0]).toMatchObject({ name: "홍길동", contact: "hong@example.com" });
  });

  it.each([
    [{ ...valid, name: " " }, "이름을 입력해 주세요."],
    [{ ...valid, studentId: "2026-01" }, "학번은 숫자 6~12자리로 입력해 주세요."],
    [{ ...valid, major: "" }, "전공(학과)을 입력해 주세요."],
    [{ ...valid, contact: "12345" }, "연락처는 휴대폰 번호(010-1234-5678) 또는 이메일로 입력해 주세요."],
    [{ ...valid, motivation: "" }, "자기소개를 입력해 주세요."],
    [{ ...valid, motivation: "가".repeat(2001) }, "자기소개는 2000자까지 쓸 수 있어요."],
    [{ ...valid, agreePrivacy: false }, "개인정보 수집·이용에 동의해 주세요."],
    [(({ agreePrivacy: _a, ...rest }) => rest)(valid), "개인정보 수집·이용에 동의해 주세요."],
  ])("입력이 잘못되면 400 + 한국어 문구, 저장하지 않는다 (%#)", async (body, message) => {
    const { app, rows } = setup();
    const res = await request(app).post("/applications").send(body);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe(message);
    expect(rows()).toHaveLength(0);
  });

  it("로그인 없이 제출할 수 있다 (쿠키 불필요)", async () => {
    const { app } = setup();
    expect((await request(app).post("/applications").send(valid)).status).toBe(201);
  });

  it("허용되지 않은 사이트에서 온 제출은 403", async () => {
    const { app, rows } = setup();
    const res = await request(app).post("/applications").set("Origin", "https://evil.example").send(valid);
    expect(res.status).toBe(403);
    expect(rows()).toHaveLength(0);
  });

  it("같은 IP 에서 10분에 5번을 넘기면 429", async () => {
    const { app, rows } = setup();
    for (let i = 0; i < 5; i++) {
      expect((await request(app).post("/applications").send(valid)).status).toBe(201);
    }
    const res = await request(app).post("/applications").send(valid);
    expect(res.status).toBe(429);
    expect(res.body.error).toBe("지원서를 너무 자주 보냈어요. 잠시 후 다시 시도해 주세요.");
    expect(res.headers["retry-after"]).toBeDefined();
    expect(rows()).toHaveLength(5);
  });

  it("Vercel 을 거쳐 온 방문자는 서로 다른 IP 로 따로 센다", async () => {
    const { app } = setup();
    const submit = (ip: string) =>
      request(app).post("/applications").set("X-Vercel-Forwarded-For", ip).send(valid);
    for (let i = 0; i < 5; i++) expect((await submit("203.0.113.1")).status).toBe(201);
    expect((await submit("203.0.113.1")).status).toBe(429);
    expect((await submit("203.0.113.2")).status).toBe(201);
  });

  it("방문자 IP 헤더를 매번 바꿔도 접속 서버당 10분에 100번까지만 받는다", async () => {
    const { app } = setup();
    const submit = (i: number) =>
      request(app).post("/applications").set("X-Vercel-Forwarded-For", `198.51.100.${i}`).send({});
    for (let i = 0; i < 100; i++) expect((await submit(i)).status).toBe(400);
    expect((await submit(100)).status).toBe(429);
  });
});

describe("rateLimit", () => {
  it("창이 지나면 다시 허용한다", async () => {
    let t = 0;
    const app = express();
    app.post("/", rateLimit({ windowMs: 1000, max: 1, message: "잠시만요", now: () => t }), (_req, res) => {
      res.json({ ok: true });
    });
    expect((await request(app).post("/")).status).toBe(200);
    expect((await request(app).post("/")).status).toBe(429);
    t = 1001;
    expect((await request(app).post("/")).status).toBe(200);
  });
});
