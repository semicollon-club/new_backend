import { existsSync } from "node:fs";
import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { openPostgresStore } from "./db/postgres.js";

// .env 가 있으면 읽는다 (Node 내장 기능 — dotenv 불필요). 이미 설정된 환경변수가 우선한다.
if (existsSync(".env")) process.loadEnvFile(".env");

let config;
let store;
try {
  config = loadConfig();
  store = await openPostgresStore(config.databaseUrl);
} catch (e) {
  console.error(`[my_back] 시작 실패: ${(e as Error).message}`);
  process.exit(1);
}

const app = createApp({ store, config });
const dbHost = new URL(config.databaseUrl).host;

const server = app.listen(config.port, () => {
  console.log(`[my_back] http://localhost:${config.port} 에서 실행 중 (DB: ${dbHost})`);
  console.log(`[my_back] 허용 origin: ${config.webOrigins.join(", ")}`);
});

// 만료된 세션을 시작할 때와 1시간마다 정리한다.
const cleanup = async () => {
  try {
    const removed = await store.deleteExpiredSessions(new Date());
    if (removed > 0) console.log(`[my_back] 만료 세션 ${removed}개 정리`);
  } catch (e) {
    console.error("[my_back] 세션 정리 실패:", (e as Error).message);
  }
};
void cleanup();
setInterval(cleanup, 60 * 60 * 1000).unref();

// Ctrl+C / 배포 플랫폼의 종료 신호에 DB 연결을 닫고 끝낸다.
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    server.close(() => {
      void store.close().finally(() => process.exit(0));
    });
  });
}
