import cookieParser from "cookie-parser";
import express, { type ErrorRequestHandler } from "express";
import { createActivitiesRouter } from "./activities/router.js";
import { createManageRouter } from "./activities/manage.js";
import { createApplicationsRouter } from "./applications/router.js";
import { createAuthRouter } from "./auth/router.js";
import { createAuthService } from "./auth/service.js";
import type { Config } from "./config.js";
import type { Store } from "./db/store.js";
import { cors } from "./http/cors.js";
import { originGuard } from "./http/originGuard.js";
import { createOperations } from "./ops/router.js";

/**
 * Express 앱 조립. listen 은 하지 않는다 — 실제 서버(index.ts)와 테스트(supertest)가
 * 같은 앱을 쓰도록. 저장소(store)는 밖에서 주입한다.
 */
export function createApp(deps: {
  store: Store;
  config: Pick<Config, "webOrigins" | "production" | "cookieSameSite" | "applicationCohort" | "applicationsOpen" | "deployEnv" | "commit" | "opsAdminIds" | "asahiOpsToken">;
}) {
  const { store, config } = deps;
  const auth = createAuthService(store);

  const app = express();
  app.disable("x-powered-by");
  // 바로 앞의 프록시(Tailscale Funnel)가 알려 주는 접속 IP·프로토콜을 req.ip 등에 반영한다.
  app.set("trust proxy", 1);

  const ops = createOperations(auth, config, store);
  app.use(ops.record);
  app.use(cors(config.webOrigins));
  app.use(originGuard(config.webOrigins));
  app.use(express.json({ limit: "100kb" }));
  app.use(cookieParser());
  app.use("/ops", ops.router);
  app.get("/metrics", ...ops.metrics);

  const version = { env: config.deployEnv, commit: config.commit };
  app.get("/version", (_req, res) => {
    res.set("Cache-Control", "no-store").json(version);
  });
  app.get("/health", (_req, res) => {
    res.set("Cache-Control", "no-store").json({ ok: true, ...version });
  });
  app.get("/ready", async (_req, res) => {
    res.set("Cache-Control", "no-store");
    try {
      await store.checkReady();
      res.json({ ok: true, ...version });
    } catch {
      res.status(503).json({ ok: false, ...version });
    }
  });

  app.use(["/auth", "/applications"], (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  app.use("/auth", createAuthRouter(auth, { production: config.production, sameSite: config.cookieSameSite }));
  app.use("/applications", createApplicationsRouter(store, {
    cohort: config.applicationCohort,
    open: config.applicationsOpen,
  }));
  app.use("/activities", createActivitiesRouter(store));
  app.use("/manage", createManageRouter(auth, store, config.opsAdminIds));

  // 모든 응답은 { error } 형태 — 프론트가 이 문구를 그대로 화면에 보여준다.
  app.use((_req, res) => {
    res.status(404).json({ error: "요청한 주소를 찾을 수 없어요." });
  });

  const onError: ErrorRequestHandler = (err, _req, res, _next) => {
    // express.json() 이 잘못된 JSON 을 만나면 status 400 짜리 오류를 넘긴다.
    const status = (err as { status?: number }).status;
    if (status === 400 || status === 413) {
      res.status(status).json({ error: status === 413 ? "요청이 너무 커요." : "요청 형식이 올바르지 않아요." });
      return;
    }
    console.error("[my_back] 처리하지 못한 오류:", err);
    res.status(500).json({ error: "서버 오류가 발생했어요. 잠시 후 다시 시도해 주세요." });
  };
  app.use(onError);

  return app;
}
