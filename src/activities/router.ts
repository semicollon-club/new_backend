import { Router } from "express";
import type { Store } from "../db/store.js";

/** 홈페이지의 Work 와 Asahi 가 읽는 공개 글 목록. 로그인 없이 볼 수 있고 초안은 나오지 않는다. */
export function createActivitiesRouter(store: Store): Router {
  const router = Router();

  router.get("/", async (_req, res) => {
    const activities = await store.listPublishedActivities();
    // 방문자는 항상 새 목록을 받는다. 이 서버가 꺼져 있으면 Vercel 이 마지막으로 받은 목록을 일주일까지 대신 보낸다.
    res.set({
      "Cache-Control": "public, max-age=0, must-revalidate",
      "Vercel-CDN-Cache-Control": "max-age=1, stale-if-error=604800",
    });
    res.json({ activities });
  });

  return router;
}
