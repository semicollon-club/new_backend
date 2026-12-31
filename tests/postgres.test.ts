import { randomBytes } from "node:crypto";
import pg from "pg";
import request from "supertest";
import { expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { loadMigrations, migrate } from "../src/db/migrations.js";
import { openPostgresStore } from "../src/db/postgres.js";
import { alice, FRONT_ORIGIN } from "./helpers.js";
import { testDatabase } from "./testDatabase.js";

it.skipIf(!testDatabase)("PostgreSQL 환경 격리, 업그레이드, 실제 앱 계정의 인증·지원서·준비 상태", async () => {
  const admin = new pg.Client({ connectionString: testDatabase });
  const prefix = "ci_" + randomBytes(8).toString("hex");
  const role = prefix + "_api";
  const password = randomBytes(24).toString("hex");
  const name = prefix + "_dev";
  const other = prefix + "_production";
  const url = new URL(testDatabase!);
  url.pathname = "/" + name;
  const owner = new pg.Client({ connectionString: url.href });
  await admin.connect();
  try {
    await admin.query(`create role ${role} login password '${password}'`);
    for (const db of [name, other]) {
      await admin.query(`create database ${db}`);
      await admin.query(`revoke connect on database ${db} from public`);
    }
    await admin.query(`grant connect on database ${name} to ${role}`);
    await owner.connect();

    // PR에서는 병합 대상의 스키마에 기존 회원이 있는 상태에서 업그레이드한다.
    const current = loadMigrations("db/migrations");
    const base = process.env.BASE_MIGRATIONS;
    await migrate(owner, base ? loadMigrations(base) : current);
    await owner.query(`insert into web.users(id, username, display_name, password_hash)
      values (gen_random_uuid(), 'existing', 'Existing', 'fixture')`);
    await migrate(owner, current);
    expect((await owner.query("select username from web.users")).rows).toEqual([{ username: "existing" }]);
    await owner.query(`grant usage on schema web to ${role}`);
    await owner.query(`grant select, insert, update, delete on all tables in schema web to ${role}`);

    url.username = role;
    url.password = password;
    url.pathname = "/" + other;
    const forbidden = new pg.Client({ connectionString: url.href });
    await expect(forbidden.connect()).rejects.toMatchObject({ code: "42501" });
    await forbidden.end();

    url.pathname = "/" + name;
    const store = await openPostgresStore(url.href);
    try {
      const stats = await store.databaseStats();
      // admin and owner remain connected alongside the restricted API role.
      expect(stats.connections).toBeGreaterThanOrEqual(3);
      expect(stats.limit).toBeGreaterThanOrEqual(stats.connections);
      const operators: string[] = [];
      const app = createApp({ store, config: {
        webOrigins: [FRONT_ORIGIN], production: false, cookieSameSite: "lax",
        deployEnv: "dev", applicationCohort: "CI", applicationsOpen: true, opsAdminIds: operators,
      } });
      const agent = request.agent(app);
      await agent.get("/ready").expect(200, { ok: true, env: "dev" });
      await agent.post("/auth/register").set("Origin", "https://www.semicollon.com").send(alice).expect(403);
      await agent.post("/auth/register").set("Origin", FRONT_ORIGIN).send(alice).expect(201);
      await agent.post("/auth/register").send(alice).expect(409);
      await agent.post("/auth/login").send(alice).expect(200);
      const { user } = (await agent.get("/auth/me")).body;
      expect(user.username).toBe(alice.username);

      // 배열, jsonb, 순서 바꾸기는 pg-mem 과 동작이 다를 수 있어 실제 DB 로도 확인한다.
      const slugs = async () => (await agent.get("/activities").expect(200)).body.activities.map((a: { slug: string }) => a.slug);
      expect(await slugs()).toContain("gpu-inference"); // 프론트 코드에서 옮긴 글
      await agent.get("/manage/activities").expect(403);
      operators.push(user.id);
      const post = {
        slug: "ci-post", status: "published", type: "study", title: "CI", topic: "Test", author: "CI", artwork: "mark",
        summary: "it's a test", notes: "한 줄\n\n- 목록", tags: ['쉼표, "따옴표"', "{}"], aliases: [], destination: null,
        resources: [{ label: "it's", url: "/schedule" }], related: ["asahi"], featured: true,
      };
      const { id } = (await agent.post("/manage/activities").set("Origin", FRONT_ORIGIN).send(post).expect(201)).body.activity;
      await agent.post("/manage/activities").send(post).expect(409);
      const edited = { ...post, destination: { label: "Open", url: "https://example.org/?a=1&b='2'" }, resources: [] };
      await agent.put(`/manage/activities/${id}`).send({ ...edited, version: 1 }).expect(200);
      const { activities } = (await agent.get("/manage/activities").expect(200)).body;
      expect(activities[0]).toMatchObject({ ...edited, id, version: 2, updatedBy: alice.displayName });
      const reversed = activities.toReversed() as { id: string; slug: string }[];
      await agent.put("/manage/order").send({ ids: reversed.map((a) => a.id) }).expect(200);
      expect(await slugs()).toEqual(reversed.map((a) => a.slug));
      await agent.delete(`/manage/activities/${id}?version=2`).expect(409);
      await agent.put(`/manage/activities/${id}`).send({ ...edited, status: "draft", version: 2 }).expect(200);
      await agent.delete(`/manage/activities/${id}?version=3`).expect(200);
      await agent.post("/manage/editors").send({ username: alice.username }).expect(201);
      expect((await agent.get("/manage/editors").expect(200)).body.editors).toEqual([user]);
      await agent.delete(`/manage/editors/${user.id}`).expect(200);

      await agent.post("/auth/logout").expect(200);
      await agent.get("/auth/me").expect(200, { user: null });
      await agent.post("/applications").set("Origin", FRONT_ORIGIN).send({
        name: "테스트", studentId: "20260001", major: "컴퓨터공학과", contact: "ci@example.org",
        motivation: "프로젝트에 참여하고 싶어요.", agreePrivacy: true,
      }).expect(201);
      expect((await owner.query("select cohort, status from web.applications")).rows)
        .toEqual([{ cohort: "CI", status: "pending" }]);
      await owner.query(`revoke select on web.applications from ${role}`);
      await agent.get("/ready").expect(503);
      await agent.get("/health").expect(200);
    } finally {
      await store.close();
    }
  } finally {
    await owner.end();
    try {
      for (const db of [name, other]) await admin.query(`drop database if exists ${db}`);
      await admin.query(`drop role if exists ${role}`);
    } finally {
      await admin.end();
    }
  }
}, 30_000);
