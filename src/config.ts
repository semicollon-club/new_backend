// 환경변수를 한곳에서 읽어 타입이 있는 설정 객체로 만든다.
// 다른 모듈은 process.env 를 직접 읽지 않고 이 설정을 주입받는다 (테스트에서 바꾸기 쉽게).

export interface Config {
  port: number;
  /** 쿠키 포함 요청을 허용할 프론트 origin 목록 */
  webOrigins: string[];
  /** Supabase Postgres 접속 문자열 (web_api role) */
  databaseUrl: string;
  /** true 면 세션 쿠키에 Secure 를 붙인다 (HTTPS 전용) */
  production: boolean;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const port = Number(env.PORT ?? 8788);
  if (!Number.isInteger(port) || port <= 0) {
    throw new Error(`PORT 값이 올바르지 않습니다: ${env.PORT}`);
  }
  const databaseUrl = env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    throw new Error("DATABASE_URL 이 설정되지 않았습니다. .env 에 Supabase 접속 문자열을 넣어 주세요 (.env.example 참고).");
  }
  return {
    port,
    webOrigins: (env.WEB_ORIGINS ?? "http://localhost:5173")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    databaseUrl,
    production: env.NODE_ENV === "production",
  };
}
