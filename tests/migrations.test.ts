import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { testDatabase as url } from "./testDatabase.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ApprovalNeeded, isDestructive, loadMigrations, migrate, type Migration } from "../src/db/migrations.js";

const dir = fileURLToPath(new URL("../db/migrations", import.meta.url));
const change = (name: string, sql: string): Migration => ({ name, sql, checksum: sql, destructive: isDestructive(sql) });

describe("db/migrations 파일", () => {
  it("이름, 번호, 내용이 규칙에 맞는다", () => {
    expect(loadMigrations(dir).length).toBeGreaterThan(0);
  });

  it.each([
    "drop table web.a",
    "ALTER TABLE web.a DROP COLUMN b",
    "alter table web.a drop b",
    "alter table web.a alter column b type int",
    "alter table web.a alter b set data type int",
    "truncate web.a",
    "delete from web.a",
  ])("데이터가 사라질 수 있음: %s", (sql) => {
    expect(isDestructive(sql)).toBe(true);
  });

  it.each([
    "create table web.a (b int references web.c(id) on delete cascade)",
    "alter table web.a add column b text",
    "alter table web.a alter column b drop not null",
    "alter table web.a drop constraint a_b_check",
    "drop index web.a_b_idx",
    "create type web.t as enum ('x')",
    "-- drop table web.a",
  ])("데이터가 사라지지 않음: %s", (sql) => {
    expect(isDestructive(sql)).toBe(false);
  });
});

// 실제 PostgreSQL 이 필요한 시험. CI 는 TEST_DATABASE_URL 을 넣어 항상 돌린다. 로컬에서 돌리는 방법: docs/DATABASE.md
describe.skipIf(!url)("실제 PostgreSQL 에 적용", () => {
  const admin = new pg.Client({ connectionString: url });
  const opened: { name: string; client: pg.Client }[] = [];

  /** 시험마다 비어 있는 DB 를 새로 만든다 */
  async function emptyDb(): Promise<pg.Client> {
    const name = `test_${randomBytes(6).toString("hex")}`;
    await admin.query(`create database ${name}`);
    const target = new URL(url as string);
    target.pathname = `/${name}`;
    const client = new pg.Client({ connectionString: target.href });
    await client.connect();
    opened.push({ name, client });
    return client;
  }

  /** web 스키마의 열, 제약, 인덱스 */
  async function structure(db: pg.Client) {
    const { rows } = await db.query(`
      select 'column' as kind, table_name || '.' || column_name as name,
             concat_ws(' ', data_type, is_nullable, column_default) as detail
        from information_schema.columns where table_schema = 'web'
      union all
      select 'constraint', conrelid::regclass || '.' || conname, pg_get_constraintdef(oid)
        from pg_constraint where connamespace = 'web'::regnamespace
      union all
      select 'index', indexname, indexdef from pg_indexes where schemaname = 'web'
      order by 1, 2`);
    return rows;
  }

  beforeAll(() => admin.connect());
  afterAll(async () => {
    for (const { name, client } of opened) {
      await client.end();
      await admin.query(`drop database ${name}`);
    }
    await admin.end();
  });

  it("db/migrations 를 모두 적용한 결과가 db/schema.sql 과 같다", async () => {
    const [migrated, snapshot] = [await emptyDb(), await emptyDb()];
    await migrate(migrated, loadMigrations(dir));
    await snapshot.query(readFileSync(new URL("../db/schema.sql", import.meta.url), "utf8"));
    expect(await structure(migrated)).toEqual(await structure(snapshot));
  });

  it("다시 실행하면 새 변경만 적용한다", async () => {
    const db = await emptyDb();
    const first = change("0001_a.sql", "create table a (id int)");
    expect(await migrate(db, [first])).toEqual(["0001_a.sql"]);
    expect(await migrate(db, [first])).toEqual([]);
    expect(await migrate(db, [first, change("0002_b.sql", "create table b (id int)")])).toEqual(["0002_b.sql"]);
  });

  it("하나라도 실패하면 아무것도 바뀌지 않는다", async () => {
    const db = await emptyDb();
    const changes = [change("0001_a.sql", "create table a (id int)"), change("0002_b.sql", "create table b (id wrong_type)")];
    await expect(migrate(db, changes)).rejects.toThrow("0002_b.sql");
    const { rows } = await db.query("select to_regclass('a') as a, to_regclass('deploy.migrations') as log");
    expect(rows).toEqual([{ a: null, log: null }]);
  });

  it("적용한 파일을 고치거나 앞 번호로 끼워 넣으면 거부한다", async () => {
    const db = await emptyDb();
    await migrate(db, [change("0002_a.sql", "create table a (id int)")]);
    await expect(migrate(db, [])).rejects.toThrow("이미 적용한 파일이 없습니다");
    await expect(migrate(db, [change("0002_a.sql", "create table a (id text)")])).rejects.toThrow("바뀌었습니다");
    await expect(
      migrate(db, [change("0001_z.sql", "create table z (id int)"), change("0002_a.sql", "create table a (id int)")]),
    ).rejects.toThrow("0001_z.sql");
  });

  it("데이터가 사라질 수 있는 변경은 승인해야 적용된다", async () => {
    const db = await emptyDb();
    const changes = [change("0001_a.sql", "create table a (id int)"), change("0002_drop.sql", "drop table a")];
    await expect(migrate(db, changes, () => false)).rejects.toThrow(ApprovalNeeded);
    expect(await migrate(db, changes, ({ name }) => name === "0002_drop.sql")).toEqual(["0001_a.sql", "0002_drop.sql"]);
  });
});
