import { expect, it } from "vitest";
import { loadConfig } from "../src/config.js";

const env = {
  NODE_ENV: "production",
  DEPLOY_ENV: "production",
  DATABASE_URL: "postgresql://semicolon_production@localhost/semicolon_production?host=/var/run/postgresql",
  WEB_ORIGINS: "https://semicollon.com,https://www.semicollon.com",
  COMMIT_SHA: "a".repeat(40),
};

it("서버 설치 스크립트와 같은 운영·개발 환경을 허용한다", () => {
  expect(loadConfig(env).production).toBe(true);
  expect(loadConfig({
    ...env,
    DEPLOY_ENV: "dev",
    DATABASE_URL: env.DATABASE_URL.replaceAll("production", "dev"),
    WEB_ORIGINS: "https://dev.semicollon.com,http://localhost:5173",
  }).deployEnv).toBe("dev");
});

it.each([
  { WEB_ORIGINS: "https://dev.semicollon.com" },
  { WEB_ORIGINS: env.WEB_ORIGINS + ",http://localhost:5173" },
  { DEPLOY_ENV: "prod" },
  { DEPLOY_ENV: "dev" },
  { DEPLOY_ENV: "" },
  { COMMIT_SHA: "123" },
  { DATABASE_URL: env.DATABASE_URL.replace("production@", "dev@") },
  { DATABASE_URL: env.DATABASE_URL.replace("production?", "dev?") },
  { DATABASE_URL: env.DATABASE_URL + "&database=semicolon_dev" },
])("섞이거나 잘못된 서버 설정을 거부한다 (%#)", (changes) => {
  expect(() => loadConfig({ ...env, ...changes })).toThrow();
});
