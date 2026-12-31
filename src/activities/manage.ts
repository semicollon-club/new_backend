import { randomUUID } from "node:crypto";
import { type ErrorRequestHandler, type RequestHandler, type Response, Router } from "express";
import { z } from "zod";
import type { AuthService, PublicUser } from "../auth/service.js";
import { requireUser } from "../auth/session.js";
import { DuplicateSlugError, type Store } from "../db/store.js";
import { activityInput } from "./input.js";

const version = z.object({ version: z.coerce.number().int().positive() });
const order = z.object({ ids: z.array(z.uuid()).max(1000) });
const account = z.object({ username: z.string().trim().min(1).max(50) });

const NOT_FOUND = "This post no longer exists.";
const CHANGED =
  "Someone else saved this post while you were editing. Copy what you need, then choose Discard changes to load their version.";

/**
 * Work 글 관리 (/manage/*). 모든 경로에 로그인이, /access 를 뺀 나머지에는 편집 권한이 필요하다. 요청마다 다시 확인한다.
 * - 운영진(OPS_ADMIN_IDS): 글을 관리하고, 편집자를 지정하거나 뺀다.
 * - 편집자(web.editors): 글을 관리한다.
 */
export function createManageRouter(auth: AuthService, store: Store, operators: string[] = []): Router {
  const router = Router();
  const isOperator = (res: Response) => operators.includes((res.locals.user as PublicUser).id);
  const canEdit = async (res: Response) => isOperator(res) || (await store.isEditor(res.locals.user.id));
  // 누가 무엇을 바꿨는지 서버 기록에 남긴다. 지운 글과 뺀 편집자는 DB 에 흔적이 없다.
  const log = (res: Response, action: string) =>
    console.log(`[my_back] ${(res.locals.user as PublicUser).username}: ${action}`);

  const editorOnly: RequestHandler = async (_req, res, next) => {
    if (await canEdit(res)) next();
    else res.status(403).json({ error: "Editor access required." });
  };
  const operatorOnly: RequestHandler = (_req, res, next) => {
    if (isOperator(res)) next();
    else res.status(403).json({ error: "Operator access required." });
  };

  router.use((_req, res, next) => {
    res.set({ "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" });
    next();
  });
  router.use(requireUser(auth));

  // 관리 링크를 보여 줄지 묻는 주소. 권한이 없는 회원도 정상이라 403 대신 200 으로 답한다 (/auth/me 와 같은 이유).
  router.get("/access", async (_req, res) => {
    res.json({ allowed: await canEdit(res) });
  });

  router.use(editorOnly);
  router.param("id", (_req, res, next, id) => {
    if (z.uuid().safeParse(id).success) next();
    else res.status(404).json({ error: NOT_FOUND });
  });

  router.get("/activities", async (_req, res) => {
    res.json({ activities: await store.listActivities(), operator: isOperator(res) });
  });

  router.post("/activities", async (req, res) => {
    const post = readPost(req.body, res);
    if (!post) return;
    const id = randomUUID();
    await store.insertActivity(id, post, res.locals.user.id);
    log(res, `${post.status} new post ${post.slug}`);
    res.status(201).json({ activity: await store.findActivity(id) });
  });

  router.put("/activities/:id", async (req, res) => {
    const post = readPost(req.body, res);
    if (!post) return;
    const { id } = req.params;
    const base = version.safeParse(req.body);
    const current = await store.findActivity(id);
    if (!current) {
      res.status(404).json({ error: NOT_FOUND });
      return;
    }
    if (current.version !== base.data?.version) {
      res.status(409).json({ error: CHANGED });
      return;
    }
    // 밖에 공유된 링크가 끊기지 않게 한다.
    if (current.status === "published" && current.slug !== post.slug) {
      res.status(400).json({ error: "Unpublish the post before changing its address.", field: "slug" });
      return;
    }
    // version 을 다시 비교하므로, 위에서 확인한 뒤에 다른 저장이 끼어들어도 덮어쓰지 않는다.
    if (!(await store.updateActivity(id, current.version, post, res.locals.user.id))) {
      res.status(409).json({ error: CHANGED });
      return;
    }
    log(res, `saved ${post.slug} (${current.status} -> ${post.status})`);
    res.json({ activity: await store.findActivity(id) });
  });

  router.delete("/activities/:id", async (req, res) => {
    const { id } = req.params;
    const base = version.safeParse(req.query);
    const current = await store.findActivity(id);
    if (!current) {
      res.status(404).json({ error: NOT_FOUND });
      return;
    }
    if (current.status === "published") {
      res.status(409).json({ error: "Unpublish the post before deleting it." });
      return;
    }
    if (!base.success || !(await store.deleteDraft(id, base.data.version))) {
      res.status(409).json({ error: CHANGED });
      return;
    }
    log(res, `deleted ${current.slug}`);
    res.json({ ok: true });
  });

  router.put("/order", async (req, res) => {
    const parsed = order.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid order." });
      return;
    }
    await store.orderActivities(parsed.data.ids);
    res.json({ ok: true });
  });

  router.use("/editors", operatorOnly);

  router.get("/editors", async (_req, res) => {
    res.json({ editors: await store.listEditors() });
  });

  router.post("/editors", async (req, res) => {
    const parsed = account.safeParse(req.body);
    const user = parsed.success ? await store.findUserByUsername(parsed.data.username.toLowerCase()) : null;
    if (!user) {
      res.status(404).json({ error: "No account has that username." });
      return;
    }
    await store.addEditor(user.id, res.locals.user.id);
    log(res, `added editor ${user.username}`);
    res.status(201).json({ ok: true });
  });

  router.delete("/editors/:id", async (req, res) => {
    await store.removeEditor(req.params.id);
    log(res, `removed editor ${req.params.id}`);
    res.json({ ok: true });
  });

  const onError: ErrorRequestHandler = (err, _req, res, next) => {
    if (err instanceof DuplicateSlugError) res.status(409).json({ error: "Another post already uses this address.", field: "slug" });
    else next(err);
  };
  router.use(onError);

  return router;
}

/** 요청 본문을 검사한다. 잘못됐으면 첫 오류와 그 칸의 이름을 400 으로 답하고 null 을 돌려준다. */
function readPost(body: unknown, res: Response) {
  const parsed = activityInput.safeParse(body);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  res.status(400).json({ error: issue?.message ?? "Check the form.", field: issue?.path.join(".") });
  return null;
}
