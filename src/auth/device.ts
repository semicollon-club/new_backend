import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { UserRecord } from "../db/store.js";

/**
 * 이 계정으로 로그인한 적이 있는 브라우저를 알아보는 쿠키. 로그인 실패를 따로 세는 데만 쓰고, 이것으로 로그인할 수는 없다.
 * 이 구분이 없으면 남이 일부러 여러 번 틀려서 계정 주인까지 로그인하지 못하게 만들 수 있다. 그래서 로그아웃해도 지우지 않는다.
 *
 * 값은 "임의 이름.서명" 이고, 그 계정의 비밀번호 해시로 서명한다. 따로 보관할 비밀값이나 테이블이 없고,
 * 비밀번호가 바뀌면 예전 쿠키는 저절로 무효가 된다.
 */
export const DEVICE_COOKIE = "device";
export const DEVICE_TTL_MS = 365 * 24 * 60 * 60 * 1000; // 1년

type Owner = Pick<UserRecord, "id" | "passwordHash">;

const sign = (user: Owner, name: string) =>
  createHmac("sha256", user.passwordHash).update(`device:${user.id}:${name}`).digest("base64url");

export function createDevice(user: Owner): string {
  const name = randomBytes(16).toString("base64url");
  return `${name}.${sign(user, name)}`;
}

/** 이 계정에 만들어 준 쿠키가 맞으면 브라우저 이름을 돌려준다 */
export function verifyDevice(user: Owner, cookie: string): string | null {
  const [name = "", signature = ""] = cookie.split(".");
  const given = Buffer.from(signature);
  const expected = Buffer.from(sign(user, name));
  return given.length === expected.length && timingSafeEqual(given, expected) ? name : null;
}
