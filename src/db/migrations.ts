import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// DB 구조 변경. db/migrations 의 SQL 파일을 번호 순서로, 아직 적용하지 않은 것만 적용한다.
// 적용한 파일은 deploy.migrations 에 적어 둔다. 규칙과 설명: docs/DATABASE.md

export interface Migration {
  name: string;
  sql: string;
  checksum: string;
  /** 데이터가 사라질 수 있는 변경인지. 운영 DB 에는 관리자가 승인해야 적용된다 */
  destructive: boolean;
}

/** pg.Client 의 필요한 부분 */
export interface Db {
  query(text: string, params?: unknown[]): Promise<{ rows: unknown[] }>;
}

/** 승인이 필요한 변경이 있어 아무것도 적용하지 않았다 */
export class ApprovalNeeded extends Error {
  constructor(readonly names: string[]) {
    super(`관리자 승인이 필요한 변경: ${names.join(", ")}`);
  }
}

/** 주석을 뺀 SQL 에 데이터가 사라질 수 있는 문장이 있는지. 애매하면 true 로 본다. */
export function isDestructive(sql: string): boolean {
  const code = sql.replace(/--.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
  const dropsData =
    /\bdrop\s+(?!constraint\b|default\b|not\s+null\b|expression\b|identity\b|index\b|trigger\b|function\b|view\b|policy\b)/i;
  const changesType = /\balter\s+(column\s+)?\S+\s+(set\s+data\s+)?type\b/i;
  return dropsData.test(code) || changesType.test(code) || /\btruncate\b|\bdelete\s+from\b/i.test(code);
}

/** 폴더의 파일을 번호 순서로 읽고, 이름과 내용이 규칙에 맞는지 확인한다. */
export function loadMigrations(dir: string): Migration[] {
  const numbers = new Set<string>();
  return readdirSync(dir)
    .sort()
    .map((name) => {
      if (!/^\d{4}_[a-z0-9_]+\.sql$/.test(name)) {
        throw new Error(`파일 이름은 0002_설명.sql 모양이어야 합니다 (설명은 영어 소문자·숫자·밑줄): ${name}`);
      }
      const number = name.slice(0, 4);
      if (numbers.has(number)) throw new Error(`번호가 같은 파일이 있습니다: ${number}`);
      numbers.add(number);
      // Windows 에서 받은 파일도 체크섬이 같도록 줄바꿈을 맞춘다
      const sql = readFileSync(join(dir, name), "utf8").replaceAll("\r\n", "\n");
      if (/^\s*(begin(\s+(work|transaction))?\s*;|start\s+transaction\b|commit\b|rollback\b)/im.test(sql)) {
        throw new Error(`begin·commit·rollback 은 쓰지 않습니다. 모든 변경이 한 번에 적용되거나 취소됩니다: ${name}`);
      }
      return { name, sql, checksum: createHash("sha256").update(sql).digest("hex"), destructive: isDestructive(sql) };
    });
}

/** 아직 적용하지 않은 변경. 이미 적용한 파일이 바뀌었거나 순서가 어긋나면 오류를 던진다. */
export async function pendingMigrations(db: Db, migrations: Migration[]): Promise<Migration[]> {
  await db.query("create schema if not exists deploy");
  await db.query(`create table if not exists deploy.migrations (
    name text primary key,
    checksum text not null,
    applied_at timestamptz not null default now()
  )`);
  const { rows } = await db.query("select name, checksum from deploy.migrations");
  const applied = new Map((rows as { name: string; checksum: string }[]).map((row) => [row.name, row.checksum]));
  const last = [...applied.keys()].sort().at(-1) ?? "";
  const names = new Set(migrations.map(({ name }) => name));
  for (const name of applied.keys()) {
    if (!names.has(name)) throw new Error(`이미 적용한 파일이 없습니다: ${name}`);
  }

  for (const { name, checksum } of migrations) {
    if (applied.has(name) && applied.get(name) !== checksum) {
      throw new Error(`이미 적용한 파일이 바뀌었습니다. 되돌려 놓고 새 파일을 추가하세요: ${name}`);
    }
    if (!applied.has(name) && name < last) {
      throw new Error(`이미 적용한 ${last} 보다 번호가 앞섭니다. 번호를 뒤로 바꾸세요: ${name}`);
    }
  }
  return migrations.filter(({ name }) => !applied.has(name));
}

/** 남은 변경을 모두 적용하고 그 이름을 돌려준다. 하나라도 실패하면 전부 취소된다. */
export async function migrate(
  db: Db,
  migrations: Migration[],
  isApproved: (migration: Migration) => boolean = () => true,
): Promise<string[]> {
  await db.query("begin");
  try {
    await db.query("select pg_advisory_xact_lock(8788)"); // 동시에 두 번 실행되지 않게
    const pending = await pendingMigrations(db, migrations);
    const waiting = pending.filter((migration) => migration.destructive && !isApproved(migration));
    if (waiting.length > 0) throw new ApprovalNeeded(waiting.map(({ name }) => name));

    for (const { name, sql, checksum } of pending) {
      try {
        await db.query(sql);
      } catch (e) {
        throw new Error(`${name}: ${(e as Error).message}`);
      }
      await db.query("insert into deploy.migrations (name, checksum) values ($1, $2)", [name, checksum]);
    }
    await db.query("commit");
    return pending.map(({ name }) => name);
  } catch (e) {
    await db.query("rollback");
    throw e;
  }
}
