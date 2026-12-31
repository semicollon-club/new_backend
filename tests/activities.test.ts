import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FRONT_ORIGIN, makeApp } from "./helpers.js";

const post = {
  slug: "music-bot",
  status: "draft",
  type: "project",
  title: "Music Bot",
  topic: "Discord bot",
  author: "Semicolon",
  artwork: "mark",
  summary: "Plays music in a voice channel.",
  notes: "첫 문단, 쉼표와 \"따옴표\".\n\n- it's a list",
  tags: ["Discord", "Node.js"],
  aliases: ["음악 봇"],
  destination: { label: "Open", url: "https://example.org/bot" },
  resources: [{ label: "Calendar", url: "/schedule" }],
  related: ["asahi"],
  featured: false,
};
const published = { ...post, status: "published" };
const missing = "11111111-1111-4111-8111-111111111111";

let log: ReturnType<typeof vi.spyOn>;
beforeEach(() => { log = vi.spyOn(console, "log").mockImplementation(() => {}); });
afterEach(() => vi.restoreAllMocks());

/** 운영진 한 명이 있는 앱. signIn 으로 다른 계정을 더 만든다. */
async function setup() {
  const operators: string[] = [];
  const { app, store } = makeApp({ opsAdminIds: operators });
  async function signIn(username: string) {
    const agent = request.agent(app);
    const account = { username, password: "password123", displayName: username.toUpperCase() };
    const { body } = await agent.post("/auth/register").send(account).expect(201);
    await agent.post("/auth/login").send(account).expect(200);
    return { agent, id: body.user.id as string };
  }
  const operator = await signIn("operator");
  operators.push(operator.id);
  const add = async (body: object) => (await operator.agent.post("/manage/activities").send(body).expect(201)).body.activity.id as string;
  const publicSlugs = async () =>
    (await request(app).get("/activities").expect(200)).body.activities.map((a: { slug: string }) => a.slug);
  return { app, store, operators, signIn, operator: operator.agent, add, publicSlugs };
}

describe("GET /activities", () => {
  it("로그인 없이 공개한 글만 보이고, 초안과 관리용 정보는 나오지 않는다", async () => {
    const { app, add } = await setup();
    await add({ ...post, slug: "secret-plan" });
    await add({ ...published, slug: "asahi", related: ["secret-plan", "music-bot", "deleted"] });
    await add({ ...published, related: [] });
    const res = await request(app).get("/activities").expect(200);
    const { status: _status, ...content } = published;
    expect(res.body).toEqual({ activities: [
      { ...content, related: [] },
      { ...content, slug: "asahi", related: ["music-bot"] },
    ] });
  });

  it("브라우저는 매번 다시 확인하고, 서버 장애 때만 Vercel 이 이전 목록을 보낸다", async () => {
    const { app } = await setup();
    const res = await request(app).get("/activities").expect(200, { activities: [] });
    expect(res.headers["cache-control"]).toBe("public, max-age=0, must-revalidate");
    expect(res.headers["vercel-cdn-cache-control"]).toMatch(/max-age=1, stale-if-error=\d+/);
    expect(res.headers["set-cookie"]).toBeUndefined();
  });
});

describe("편집 권한", () => {
  const routes = [
    ["get", "/manage/activities"], ["post", "/manage/activities"],
    ["put", `/manage/activities/${missing}`], ["delete", `/manage/activities/${missing}`], ["put", "/manage/order"],
    ["get", "/manage/editors"], ["post", "/manage/editors"], ["delete", `/manage/editors/${missing}`],
  ] as const;

  it("비로그인은 401, 가입만 한 회원은 403 이고 아무것도 저장되지 않는다", async () => {
    const { app, signIn, publicSlugs } = await setup();
    const member = await signIn("member");
    for (const [method, path] of routes) {
      const guest = await request(app)[method](path).send(published);
      expect([guest.status, guest.headers["cache-control"]], path).toEqual([401, "private, no-store"]);
      expect((await member.agent[method](path).send(published)).status, path).toBe(403);
    }
    await request(app).get("/manage/access").expect(401);
    await member.agent.get("/manage/access").expect(200, { allowed: false });
    expect(await publicSlugs()).toEqual([]);
  });

  it("운영진이 지정한 편집자는 글을 쓰지만 다른 편집자를 지정할 수 없고, 빼면 바로 막힌다", async () => {
    const { signIn, operator, publicSlugs } = await setup();
    const member = await signIn("member");
    await operator.post("/manage/editors").send({ username: "nobody" }).expect(404);
    await operator.post("/manage/editors").send({ username: " Member " }).expect(201);
    await operator.post("/manage/editors").send({ username: "member" }).expect(201);
    const { body } = await operator.get("/manage/editors").expect(200);
    expect(body.editors).toEqual([{ id: member.id, username: "member", displayName: "MEMBER" }]);

    await member.agent.get("/manage/access").expect(200, { allowed: true });
    await member.agent.post("/manage/activities").send(published).expect(201);
    expect(await publicSlugs()).toEqual(["music-bot"]);
    const list = await member.agent.get("/manage/activities").expect(200);
    expect(list.body).toMatchObject({ operator: false, activities: [{ slug: "music-bot", updatedBy: "MEMBER" }] });
    await member.agent.get("/manage/editors").expect(403);
    await member.agent.post("/manage/editors").send({ username: "member" }).expect(403);

    await operator.delete(`/manage/editors/${member.id}`).expect(200);
    await member.agent.get("/manage/activities").expect(403);
    expect(log.mock.calls.flat()).toEqual([
      "[my_back] operator: added editor member",
      "[my_back] operator: added editor member",
      "[my_back] member: published new post music-bot",
      `[my_back] operator: removed editor ${member.id}`,
    ]);
  });

  it("운영진 목록에서 빠지면 로그인한 상태여도 막힌다", async () => {
    const { operators, operator } = await setup();
    await operator.get("/manage/access").expect(200, { allowed: true });
    operators.length = 0;
    await operator.get("/manage/access").expect(200, { allowed: false });
    await operator.get("/manage/activities").expect(403);
  });

  it("다른 사이트에서 보낸 요청은 권한이 있어도 거절한다", async () => {
    const { operator, publicSlugs } = await setup();
    await operator.post("/manage/activities").set("Origin", "https://evil.example").send(published).expect(403);
    await operator.post("/manage/activities").set("Origin", FRONT_ORIGIN).send(published).expect(201);
    expect(await publicSlugs()).toEqual(["music-bot"]);
  });
});

describe("글 쓰기", () => {
  it("초안 → 공개 → 수정 → 내림 → 삭제", async () => {
    const { operator, add, publicSlugs } = await setup();
    const id = await add(post);
    const url = `/manage/activities/${id}`;
    const { body } = await operator.get("/manage/activities").expect(200);
    expect(body).toMatchObject({ operator: true, activities: [{ ...post, id, version: 1, updatedBy: "OPERATOR" }] });
    expect(await publicSlugs()).toEqual([]);

    await operator.put(url).send({ ...published, version: 1 }).expect(200);
    expect(await publicSlugs()).toEqual(["music-bot"]);
    expect((await operator.delete(url + "?version=2").expect(409)).body.error).toMatch(/^Unpublish/);
    await operator.put(url).send({ ...published, title: "Music Bot 2", destination: null, version: 2 }).expect(200);
    const [saved] = (await operator.get("/manage/activities")).body.activities;
    expect(saved).toMatchObject({ title: "Music Bot 2", destination: null, version: 3 });

    const unpublished = await operator.put(url).send({ ...post, version: 3 }).expect(200);
    expect(unpublished.body.activity).toMatchObject({ ...post, id, version: 4, updatedBy: "OPERATOR" });
    expect(await publicSlugs()).toEqual([]);
    // 그 사이 다른 사람이 저장한 초안은 지우지 않는다.
    await operator.delete(url).expect(409);
    expect((await operator.delete(url + "?version=3").expect(409)).body.error).toMatch(/^Someone else/);
    await operator.delete(url + "?version=4").expect(200);
    await operator.delete(url + "?version=4").expect(404);
    expect((await operator.get("/manage/activities")).body.activities).toEqual([]);
  });

  it("초안은 제목과 주소만 있어도 저장되고, 공개하려면 나머지가 필요하다", async () => {
    const { operator } = await setup();
    const empty = { ...post, topic: "", author: "", summary: "", notes: " ", destination: null, resources: [] };
    await operator.post("/manage/activities").send(empty).expect(201);
    const res = await operator.post("/manage/activities").send({ ...empty, slug: "other", status: "published" }).expect(400);
    expect(res.body).toEqual({ error: "Add the topic before publishing.", field: "topic" });
  });

  it.each([
    [{ title: " " }, "title"],
    [{ slug: "" }, "slug"],
    [{ slug: "Music Bot" }, "slug"],
    [{ slug: "../ops" }, "slug"],
    [{ type: "news" }, "type"],
    [{ artwork: "<svg>" }, "artwork"],
    [{ summary: "x".repeat(201) }, "summary"],
    [{ notes: undefined }, "notes"],
    [{ tags: Array.from({ length: 13 }, (_, i) => `t${i}`) }, "tags"],
    [{ destination: { label: "", url: "https://example.org" } }, "destination.label"],
    [{ destination: { label: "Open", url: "javascript:alert(1)" } }, "destination.url"],
    [{ destination: { label: "Open", url: "http://example.org" } }, "destination.url"],
    [{ destination: { label: "Open", url: "//evil.example" } }, "destination.url"],
    [{ destination: { label: "Open", url: "https://" } }, "destination.url"],
    [{ resources: [post.resources[0], { label: "x", url: "/\\evil.example" }] }, "resources.1.url"],
  ])("잘못된 입력은 어느 칸인지 알려 주고 저장하지 않는다 (%#)", async (change, field) => {
    const { operator } = await setup();
    const res = await operator.post("/manage/activities").send({ ...post, ...change }).expect(400);
    expect(res.body.field).toBe(field);
    expect(res.body.error).toEqual(expect.any(String));
    expect((await operator.get("/manage/activities")).body.activities).toEqual([]);
  });

  it("정해진 칸만 저장하고, 겹치는 태그와 앞뒤 공백은 정리한다", async () => {
    const { operator, add } = await setup();
    const id = await add({ ...post, title: "  Music Bot ", tags: ["AI", "AI "], id: missing, position: -99, updated_by: missing });
    const [saved] = (await operator.get("/manage/activities")).body.activities;
    expect(saved).toMatchObject({ id, title: "Music Bot", tags: ["AI"], updatedBy: "OPERATOR" });
    expect(saved).not.toHaveProperty("position");
  });

  it("주소는 겹칠 수 없고, 공개한 동안에는 바꿀 수 없다", async () => {
    const { operator, add } = await setup();
    await add(published);
    expect((await operator.post("/manage/activities").send(post).expect(409)).body.field).toBe("slug");
    const id = await add({ ...post, slug: "draft-name" });
    const url = `/manage/activities/${id}`;
    expect((await operator.put(url).send({ ...post, version: 1 }).expect(409)).body.field).toBe("slug");
    await operator.put(url).send({ ...published, slug: "final-name", version: 1 }).expect(200);
    const res = await operator.put(url).send({ ...published, slug: "another-name", version: 2 }).expect(400);
    expect(res.body.field).toBe("slug");
  });

  it("두 사람이 같은 글을 고치면 나중 저장을 거절하고, 먼저 저장한 내용을 지킨다", async () => {
    const { operator, store, add } = await setup();
    const id = await add(post);
    const url = `/manage/activities/${id}`;
    await operator.put(url).send({ ...post, title: "First", version: 1 }).expect(200);
    await operator.put(url).send({ ...post, title: "Second", version: 1 }).expect(409);
    await operator.put(url).send({ ...post, title: "No version" }).expect(409);
    // 확인과 저장 사이에 다른 저장이 끼어든 경우
    const latest = (await store.findActivity(id))!;
    vi.spyOn(store, "findActivity").mockResolvedValueOnce({ ...latest, version: 1 });
    await operator.put(url).send({ ...post, title: "Race", version: 1 }).expect(409);
    expect((await operator.get("/manage/activities")).body.activities[0]).toMatchObject({ title: "First", version: 2 });
  });

  it("새 글은 맨 앞에 놓이고, 순서를 바꾸면 공개 목록에도 반영된다", async () => {
    const { operator, add, publicSlugs } = await setup();
    const ids = [];
    for (const slug of ["a", "b", "c"]) ids.push(await add({ ...published, slug }));
    expect(await publicSlugs()).toEqual(["c", "b", "a"]);
    await operator.put("/manage/order").send({ ids: [ids[1], ids[0], ids[2]] }).expect(200);
    expect(await publicSlugs()).toEqual(["b", "a", "c"]);
    await operator.put("/manage/order").send({ ids: [] }).expect(200);
    await operator.put("/manage/order").send({ ids: ["1; drop table"] }).expect(400);
    await add({ ...published, slug: "d" });
    expect(await publicSlugs()).toEqual(["d", "b", "a", "c"]);
  });

  it("없는 글이나 엉터리 id 는 404", async () => {
    const { operator } = await setup();
    for (const id of [missing, "nope"]) {
      await operator.put(`/manage/activities/${id}`).send({ ...post, version: 1 }).expect(404);
      await operator.delete(`/manage/activities/${id}`).expect(404);
    }
  });
});
