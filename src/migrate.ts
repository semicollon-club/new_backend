import { existsSync, readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import pg from "pg";
import { ApprovalNeeded, loadMigrations, migrate, pendingMigrations, type Migration } from "./db/migrations.js";

// DB 구조 변경을 적용하는 명령 (규칙: docs/DATABASE.md)
//   node dist/migrate.js                    남은 변경을 모두 적용한다 (로컬: npm run db:migrate)
//   node dist/migrate.js --pending          적용하지 않고 남은 변경의 이름만 출력한다
//   node dist/migrate.js --approved <파일>  데이터가 사라질 수 있는 변경은 파일에 체크섬이 있을 때만 적용한다 (운영)
//                                           승인이 필요하면 그 이름을 출력하고 종료 코드 3 으로 끝난다

if (existsSync(".env")) process.loadEnvFile(".env");
const { values } = parseArgs({ options: { pending: { type: "boolean" }, approved: { type: "string" } } });
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });

try {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL 이 설정되지 않았습니다 (.env.example 참고)");
  const migrations = loadMigrations("db/migrations");
  await client.connect();
  const approved = values.approved && new Set(readFileSync(values.approved, "utf8").split("\n"));
  const isApproved = ({ checksum }: Migration) => !approved || approved.has(checksum);
  if (values.pending) {
    const pending = await pendingMigrations(client, migrations);
    const waiting = pending.filter((migration) => migration.destructive && !isApproved(migration));
    if (waiting.length > 0) throw new ApprovalNeeded(waiting.map(({ name }) => name));
    for (const { name } of pending) console.log(name);
  } else {
    const done = await migrate(client, migrations, isApproved);
    console.log(done.length > 0 ? `DB 구조 변경 적용: ${done.join(", ")}` : "적용할 DB 구조 변경이 없음");
  }
} catch (e) {
  if (e instanceof ApprovalNeeded) {
    for (const name of e.names) console.log(name);
    process.exitCode = 3;
  } else {
    console.error(`DB 구조 변경 실패 (DB 는 그대로): ${(e as Error).message}`);
    process.exitCode = 1;
  }
} finally {
  await client.end();
}
