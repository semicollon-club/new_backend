import { readFileSync } from "node:fs";
import { newDb } from "pg-mem";
import request from "supertest";
import { createApp } from "../src/app.js";
import { createPostgresStore, type Queryable } from "../src/db/postgres.js";

export const FRONT_ORIGIN = "http://localhost:5173";

const schemaSql = readFileSync(new URL("../db/schema.sql", import.meta.url), "utf8");

/** 실제 DB 와 같은 모양의 메모리 Postgres(pg-mem)로 저장소를 만든다. 테스트마다 새것. */
export function makeStore() {
  return makeStoreWithDb().store;
}

/** 저장소와 함께, 테스트에서 테이블을 직접 들여다볼 수 있는 pg-mem DB 도 돌려준다. */
export function makeStoreWithDb() {
  const mem = newDb();
  mem.public.none(schemaSql);
  const { Pool } = mem.adapters.createPg();
  return { store: createPostgresStore(new Pool() as unknown as Queryable), mem };
}

/** 테스트마다 비어 있는 DB 로 앱을 새로 만든다. */
export function makeApp(overrides: {
  production?: boolean; cookieSameSite?: "lax" | "none"; deployEnv?: string; commit?: string;
  opsAdminIds?: string[]; asahiOpsToken?: string;
} = {}) {
  const store = makeStore();
  const app = createApp({
    store,
    config: {
      webOrigins: [FRONT_ORIGIN],
      production: false,
      cookieSameSite: "lax",
      applicationCohort: "1기",
      applicationsOpen: true,
      ...overrides,
    },
  });
  return { app, store, agent: request.agent(app) };
}

export const alice = { username: "alice_01", password: "password123", displayName: "앨리스" };
