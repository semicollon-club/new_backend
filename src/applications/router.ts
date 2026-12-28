import { randomUUID } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import type { Store } from "../db/store.js";
import { rateLimit, visitorIp } from "../http/rateLimit.js";

// 연락처: 휴대폰 번호(하이픈 있어도 없어도) 또는 이메일.
const PHONE = /^01[016789]-?\d{3,4}-?\d{4}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// 검증 규칙은 프론트 지원서 폼(components/ApplicationForm.tsx)의 안내와 맞춘다.
export const applicationSchema = z.object({
  name: z
    .string({ error: "이름을 입력해 주세요." })
    .trim()
    .min(1, "이름을 입력해 주세요.")
    .max(50, "이름은 50자까지 쓸 수 있어요."),
  studentId: z
    .string({ error: "학번을 입력해 주세요." })
    .trim()
    .regex(/^\d{6,12}$/, "학번은 숫자 6~12자리로 입력해 주세요."),
  major: z
    .string({ error: "전공(학과)을 입력해 주세요." })
    .trim()
    .min(1, "전공(학과)을 입력해 주세요.")
    .max(50, "전공은 50자까지 쓸 수 있어요."),
  contact: z
    .string({ error: "연락처를 입력해 주세요." })
    .trim()
    .max(100, "연락처가 너무 길어요.")
    .refine((v) => PHONE.test(v) || EMAIL.test(v), "연락처는 휴대폰 번호(010-1234-5678) 또는 이메일로 입력해 주세요."),
  motivation: z
    .string({ error: "자기소개를 입력해 주세요." })
    .trim()
    .min(1, "자기소개를 입력해 주세요.")
    .max(2000, "자기소개는 2000자까지 쓸 수 있어요."),
  // 개인정보 수집·이용 동의는 필수다 (동의 없이 이름·학번·연락처를 저장하지 않는다).
  agreePrivacy: z.literal(true, { error: "개인정보 수집·이용에 동의해 주세요." }),
});

/**
 * 부원 모집 지원서 제출. 로그인과 무관 — 비회원도 제출할 수 있다.
 * 심사·조회 API 는 아직 없다 (운영진 권한이 먼저 필요). 지원서는 서버 관리자가 DB 에서 확인한다.
 */
export function createApplicationsRouter(store: Store, opts: { cohort: string; open: boolean }): Router {
  const router = Router();

  router.get("/status", (_req, res) => {
    res.json({ open: opts.open, cohort: opts.cohort });
  });

  const windowMs = 10 * 60 * 1000;
  const message = "지원서를 너무 자주 보냈어요. 잠시 후 다시 시도해 주세요.";
  // 도배 방지: 같은 방문자는 10분에 5번까지.
  const perVisitor = rateLimit({ windowMs, max: 5, message, key: visitorIp });
  // 방문자 IP 헤더를 바꿔 가며 우회해도, 접속해 온 서버(req.ip) 하나당 10분에 100번을 넘지 못한다.
  const perPeer = rateLimit({ windowMs, max: 100, message });

  router.post("/", perPeer, perVisitor, async (req, res, next) => {
    if (!opts.open) {
      res.status(409).json({ error: "현재 모집 기간이 아닙니다." });
      return;
    }
    try {
      const parsed = applicationSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? "입력을 확인해 주세요." });
        return;
      }
      const { agreePrivacy: _agreed, ...fields } = parsed.data;
      await store.insertApplication({
        id: randomUUID(),
        cohort: opts.cohort,
        ...fields,
        // 연락처는 하이픈을 통일해 저장한다 (01012345678 → 010-1234-5678).
        contact: normalizeContact(fields.contact),
      });
      res.status(201).json({ ok: true });
    } catch (e) {
      next(e);
    }
  });

  return router;
}

function normalizeContact(contact: string): string {
  if (!PHONE.test(contact)) return contact;
  const digits = contact.replace(/-/g, "");
  return digits.length === 11
    ? `${digits.slice(0, 3)}-${digits.slice(3, 7)}-${digits.slice(7)}`
    : `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
}
