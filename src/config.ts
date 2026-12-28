// 환경변수를 한곳에서 읽어 타입이 있는 설정 객체로 만든다.
// 다른 모듈은 process.env 를 직접 읽지 않고 이 설정을 주입받는다 (테스트에서 바꾸기 쉽게).

export interface Config {
  port: number;
  /** 쿠키 포함 요청을 허용할 프론트 origin 목록 */
  webOrigins: string[];
  /** PostgreSQL 접속 문자열 */
  databaseUrl: string;
  /** true 면 세션 쿠키에 Secure 를 붙인다 (HTTPS 전용) */
  production: boolean;
  /**
   * 세션 쿠키의 SameSite. 프론트와 백엔드가 같은 사이트(예: semicollon.com ↔ api.semicollon.com)면 "lax",
   * 다른 사이트(예: semicollon.com ↔ *.up.railway.app)면 "none" 이어야 브라우저가 쿠키를 보낸다.
   */
  cookieSameSite: "lax" | "none";
  /** 지금 모집 중인 기수. 지원서에 함께 저장된다 */
  applicationCohort: string;
  applicationsOpen: boolean;
  /** 배포 환경 이름 (production, dev). 서버 설정이 DEPLOY_ENV 로 넣고, /health 에 보여 준다 */
  deployEnv?: string;
  /** 배포된 커밋. 배포 스크립트가 COMMIT_SHA 로 넣고, /health 에 보여 준다 */
  commit?: string;
  opsAdminIds?: string[];
  asahiOpsToken?: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const port = Number(env.PORT ?? 8788);
  if (!Number.isInteger(port) || port <= 0) {
    throw new Error(`PORT 값이 올바르지 않습니다: ${env.PORT}`);
  }
  const databaseUrl = env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    throw new Error("DATABASE_URL 이 설정되지 않았습니다. .env 에 PostgreSQL 접속 문자열을 넣어 주세요 (.env.example 참고).");
  }
  const sameSite = (env.COOKIE_SAMESITE ?? "lax").trim().toLowerCase();
  if (sameSite !== "lax" && sameSite !== "none") {
    throw new Error(`COOKIE_SAMESITE 는 lax 또는 none 이어야 합니다: ${env.COOKIE_SAMESITE}`);
  }
  const open = (env.APPLICATIONS_OPEN ?? "true").trim().toLowerCase();
  if (open !== "true" && open !== "false") {
    throw new Error("APPLICATIONS_OPEN 값은 true 또는 false여야 합니다.");
  }
  const deployEnv = env.DEPLOY_ENV?.trim() || undefined;
  const opsAdminIds = (env.OPS_ADMIN_IDS ?? "").split(",").map(id => id.trim().toLowerCase()).filter(Boolean);
  if (opsAdminIds.some(id => !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id))) {
    throw new Error("OPS_ADMIN_IDS에는 회원 UUID만 지정하세요.");
  }
  const asahiOpsToken = env.ASAHI_OPS_TOKEN?.trim() || undefined;
  if (asahiOpsToken && !/^[a-zA-Z0-9_-]{32,128}$/.test(asahiOpsToken)) {
    throw new Error("ASAHI_OPS_TOKEN은 32~128자리의 임의 base64url 문자열이어야 합니다.");
  }
  const commit = env.COMMIT_SHA?.trim() || undefined;
  const webOrigins = (env.WEB_ORIGINS ?? "http://localhost:5173").split(",").map((s) => s.trim()).filter(Boolean);
  if (deployEnv && deployEnv !== "dev" && deployEnv !== "production") throw new Error("잘못된 DEPLOY_ENV");
  if (env.NODE_ENV === "production") {
    if (!deployEnv || !commit || !/^[a-f0-9]{40}$/.test(commit)) throw new Error("DEPLOY_ENV 또는 COMMIT_SHA 확인 필요");
    const db = new URL(databaseUrl);
    const account = `semicolon_${deployEnv}`;
    if (db.pathname !== `/${account}` || db.username !== account || db.searchParams.has("database") || db.searchParams.has("user")) {
      throw new Error("DATABASE_URL의 계정 또는 DB가 배포 환경과 다릅니다.");
    }
    const production = ["https://semicollon.com", "https://www.semicollon.com"];
    const dev = "https://dev.semicollon.com";
    const allowed = deployEnv === "production" ? production : [dev, "http://localhost:5173", "http://127.0.0.1:5173"];
    if (!webOrigins.length || !webOrigins.every((origin) => allowed.includes(origin)) ||
        (deployEnv === "dev" && !webOrigins.includes(dev))) {
      throw new Error("WEB_ORIGINS가 배포 환경과 다릅니다.");
    }
  }
  return {
    port,
    webOrigins,
    databaseUrl,
    production: env.NODE_ENV === "production",
    cookieSameSite: sameSite,
    applicationCohort: env.APPLICATION_COHORT?.trim() || "1기",
    applicationsOpen: open === "true",
    deployEnv,
    commit,
    opsAdminIds,
    asahiOpsToken,
  };
}
