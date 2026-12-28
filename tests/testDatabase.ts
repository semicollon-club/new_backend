// 실제 서비스의 DATABASE_URL은 절대로 사용하지 않는다.
export const testDatabase = process.env.TEST_DATABASE_URL;
if (testDatabase) {
  const url = new URL(testDatabase);
  if (!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) || url.pathname !== "/postgres" || url.search || url.hash) {
    throw new Error("TEST_DATABASE_URL에는 로컬 임시 PostgreSQL의 /postgres만 지정하세요.");
  }
}
