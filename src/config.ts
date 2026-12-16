// 환경변수를 한곳에서 읽어 타입이 있는 설정 객체로 만든다.
// 다른 모듈은 process.env 를 직접 읽지 않고 이 설정을 주입받는다 (테스트에서 바꾸기 쉽게).

export interface Config {
  port: number;
  /** 쿠키 포함 요청을 허용할 프론트 origin 목록 */
  webOrigins: string[];
  /** SQLite 파일 경로. ":memory:" 면 메모리 DB */
  databasePath: string;
  /** true 면 세션 쿠키에 Secure 를 붙인다 (HTTPS 전용) */
  production: boolean;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const port = Number(env.PORT ?? 8788);
  if (!Number.isInteger(port) || port <= 0) {
    throw new Error(`PORT 값이 올바르지 않습니다: ${env.PORT}`);
  }
  return {
    port,
    webOrigins: (env.WEB_ORIGINS ?? "http://localhost:5173")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    databasePath: env.DATABASE_PATH ?? "./data/app.db",
    production: env.NODE_ENV === "production",
  };
}
