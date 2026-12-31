import { Router } from "express";
import { z } from "zod";
import { tooMany } from "../http/rateLimit.js";
import { DEVICE_COOKIE, DEVICE_TTL_MS } from "./device.js";
import { createLoginLimit, TooManyFailures } from "./loginLimit.js";
import { AuthError, type AuthService } from "./service.js";
import { type CookiePolicy, readSessionToken, SESSION_COOKIE, sessionCookieOptions } from "./session.js";

// 검증 규칙은 프론트 로그인 화면(LoginPage.tsx)의 안내 문구와 맞춘다.
const registerSchema = z.object({
  username: z
    .string({ error: "아이디를 입력해 주세요." })
    .regex(/^[a-z0-9_]{3,20}$/, "아이디는 영소문자·숫자·_ 3~20자로 만들어 주세요."),
  password: z
    .string({ error: "비밀번호를 입력해 주세요." })
    .min(8, "비밀번호는 8자 이상이어야 해요.")
    .max(200, "비밀번호가 너무 길어요."),
  displayName: z
    .string({ error: "이름을 입력해 주세요." })
    .trim()
    .min(1, "이름을 입력해 주세요.")
    .max(50, "이름은 50자까지 쓸 수 있어요."),
});

const loginSchema = z.object({
  username: z.string().min(1).max(50),
  password: z.string().min(1).max(200),
});

export function createAuthRouter(auth: AuthService, cookiePolicy: CookiePolicy): Router {
  const router = Router();
  const loginLimit = createLoginLimit(auth);

  // 가입은 세션을 만들지 않는다 — 프론트가 성공 직후 /auth/login 을 따로 부른다.
  router.post("/register", async (req, res, next) => {
    try {
      const parsed = registerSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? "입력을 확인해 주세요." });
        return;
      }
      const user = await auth.register(parsed.data);
      res.status(201).json({ user });
    } catch (e) {
      if (e instanceof AuthError && e.code === "USERNAME_TAKEN") {
        res.status(409).json({ error: e.message });
        return;
      }
      next(e);
    }
  });

  router.post("/login", async (req, res, next) => {
    try {
      const parsed = loginSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: "아이디와 비밀번호를 입력해 주세요." });
        return;
      }
      const { user, token, expiresAt, device } = await loginLimit(req, parsed.data.username, () => auth.login(parsed.data));
      res.cookie(SESSION_COOKIE, token, sessionCookieOptions(cookiePolicy, expiresAt));
      res.cookie(DEVICE_COOKIE, device, sessionCookieOptions(cookiePolicy, new Date(Date.now() + DEVICE_TTL_MS)));
      res.json({ user });
    } catch (e) {
      if (e instanceof TooManyFailures) {
        tooMany(res, e.waitMs, "로그인을 여러 번 실패했어요. 15분쯤 뒤에 다시 시도해 주세요.");
        return;
      }
      if (e instanceof AuthError && e.code === "INVALID_CREDENTIALS") {
        res.status(401).json({ error: e.message });
        return;
      }
      next(e);
    }
  });

  router.post("/logout", async (req, res, next) => {
    try {
      const token = readSessionToken(req);
      if (token) await auth.logout(token);
      res.clearCookie(SESSION_COOKIE, sessionCookieOptions(cookiePolicy));
      res.json({ ok: true });
    } catch (e) {
      next(e);
    }
  });

  // "지금 누구야?"는 비로그인도 정상 상태라 401 대신 200 + user:null 로 답한다.
  // (401 이면 페이지를 열 때마다 브라우저 콘솔에 빨간 오류가 찍힌다)
  router.get("/me", async (req, res, next) => {
    try {
      const token = readSessionToken(req);
      const user = token ? await auth.getSessionUser(token) : null;
      res.json({ user });
    } catch (e) {
      next(e);
    }
  });

  return router;
}
