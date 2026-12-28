# my_back — 세미콜론 홈페이지 백엔드

`homepage`(React 프론트)의 로그인·회원 기능을 받쳐 주는 API 서버.
Node + TypeScript + Express, DB 는 **Supabase Postgres**(프로젝트 `semicollon-dev-niro`)의 기존 `web` 스키마를 쓴다.

## 빠른 시작

```bash
npm install
cp .env.example .env      # Windows PowerShell: Copy-Item .env.example .env
# .env 의 DATABASE_URL 에 Supabase 접속 문자열(web_api role)을 넣는다
npm run dev               # http://localhost:8788/health → {"ok":true}
```

프론트(`homepage/.env.local`)에 `VITE_API_URL=http://localhost:8788` 을 두고 `npm run dev` 하면
로그인 화면이 이 서버와 연결된다.

> 시작할 때 `web.users`·`web.sessions` 접근을 확인하고, 실패하면 이유를 출력하고 바로 종료한다.
> Node 22 이상 필요 (현재 개발 환경은 Node 24).

## 스크립트

| 명령 | 설명 |
| --- | --- |
| `npm run dev` | 개발 서버 (파일 저장 시 자동 재시작) |
| `npm test` | 테스트 (pg-mem 메모리 Postgres 사용 — Supabase 에 접속하지 않음) |
| `npm run typecheck` | 타입 검사 |
| `npm run build` | `dist/` 로 빌드 |
| `npm start` | 빌드 결과 실행 (운영) |

## 환경변수 (`.env`)

| 이름 | 기본값 | 설명 |
| --- | --- | --- |
| `PORT` | `8788` | 서버 포트 |
| `WEB_ORIGINS` | `http://localhost:5173` | 쿠키 포함 요청을 허용할 프론트 origin (콤마 구분) |
| `DATABASE_URL` | (필수) | Supabase 접속 문자열. 사용자는 `web_api.<프로젝트ref>`, Session pooler(5432), `?uselibpqcompat=true&sslmode=require` |
| `NODE_ENV` | — | `production` 이면 세션 쿠키에 `Secure` (HTTPS 전용) |
| `COOKIE_SAMESITE` | `lax` | 프론트와 백엔드가 **다른 사이트**면 `none` (예: semicollon.com ↔ `*.up.railway.app`). `Secure`·`Partitioned` 자동 |
| `APPLICATION_COHORT` | `1기` | 지금 모집 중인 기수. 지원서의 `cohort` 로 저장된다. 다음 모집 때 바꾼다 |
| `APPLICATIONS_OPEN` | `true` | 마감 시 `false`로 변경하고 API를 재시작한다. 기존 설치는 계속 접수한다. |

## API

모든 응답은 JSON. 실패하면 `{ "error": "한국어 메시지" }` — 프론트가 이 문구를 그대로 보여 준다.
`user` 는 `{ id, username, displayName }`.

| 메서드 · 경로 | 요청 본문 | 성공 | 실패 |
| --- | --- | --- | --- |
| `GET /health` | — | `200 {ok:true}` (배포된 서버는 `commit` 도) | — |
| `POST /auth/register` | `{username, password, displayName}` | `201 {user}` (세션은 만들지 않음) | `400` 입력 오류, `409` 아이디 중복 |
| `POST /auth/login` | `{username, password}` | `200 {user}` + `sid` 쿠키 | `400`, `401` |
| `POST /auth/logout` | — | `200 {ok:true}` + 쿠키 삭제 | — |
| `GET /auth/me` | — (쿠키) | `200 {user}` 또는 `200 {user:null}` | — |
| `GET /applications/status` | — | `200 {open, cohort}` | — |
| `POST /applications` | `{name, studentId, major, contact, motivation, agreePrivacy}` | `201 {ok:true}` | `400` 입력 오류, `409` 접수 마감, `429` 너무 잦은 제출 |

입력 규칙: 아이디 `^[a-z0-9_]{3,20}# my_back — 세미콜론 홈페이지 백엔드

`homepage`(React 프론트)의 로그인·회원 기능을 받쳐 주는 API 서버.
Node + TypeScript + Express, DB 는 **Supabase Postgres**(프로젝트 `semicollon-dev-niro`)의 기존 `web` 스키마를 쓴다.

## 빠른 시작

```bash
npm install
cp .env.example .env      # Windows PowerShell: Copy-Item .env.example .env
# .env 의 DATABASE_URL 에 Supabase 접속 문자열(web_api role)을 넣는다
npm run dev               # http://localhost:8788/health → {"ok":true}
```

프론트(`homepage/.env.local`)에 `VITE_API_URL=http://localhost:8788` 을 두고 `npm run dev` 하면
로그인 화면이 이 서버와 연결된다.

> 시작할 때 `web.users`·`web.sessions` 접근을 확인하고, 실패하면 이유를 출력하고 바로 종료한다.
> Node 22 이상 필요 (현재 개발 환경은 Node 24).

## 스크립트

| 명령 | 설명 |
| --- | --- |
| `npm run dev` | 개발 서버 (파일 저장 시 자동 재시작) |
| `npm test` | 테스트 (pg-mem 메모리 Postgres 사용 — Supabase 에 접속하지 않음) |
| `npm run typecheck` | 타입 검사 |
| `npm run build` | `dist/` 로 빌드 |
| `npm start` | 빌드 결과 실행 (운영) |

## 환경변수 (`.env`)

| 이름 | 기본값 | 설명 |
| --- | --- | --- |
| `PORT` | `8788` | 서버 포트 |
| `WEB_ORIGINS` | `http://localhost:5173` | 쿠키 포함 요청을 허용할 프론트 origin (콤마 구분) |
| `DATABASE_URL` | (필수) | Supabase 접속 문자열. 사용자는 `web_api.<프로젝트ref>`, Session pooler(5432), `?uselibpqcompat=true&sslmode=require` |
| `NODE_ENV` | — | `production` 이면 세션 쿠키에 `Secure` (HTTPS 전용) |
| `COOKIE_SAMESITE` | `lax` | 프론트와 백엔드가 **다른 사이트**면 `none` (예: semicollon.com ↔ `*.up.railway.app`). `Secure`·`Partitioned` 자동 |
| `APPLICATION_COHORT` | `1기` | 지금 모집 중인 기수. 지원서의 `cohort` 로 저장된다. 다음 모집 때 바꾼다 |

## API

모든 응답은 JSON. 실패하면 `{ "error": "한국어 메시지" }` — 프론트가 이 문구를 그대로 보여 준다.
`user` 는 `{ id, username, displayName }`.

| 메서드 · 경로 | 요청 본문 | 성공 | 실패 |
| --- | --- | --- | --- |
| `GET /health` | — | `200 {ok:true}` (배포된 서버는 `commit` 도) | — |
| `POST /auth/register` | `{username, password, displayName}` | `201 {user}` (세션은 만들지 않음) | `400` 입력 오류, `409` 아이디 중복 |
| `POST /auth/login` | `{username, password}` | `200 {user}` + `sid` 쿠키 | `400`, `401` |
| `POST /auth/logout` | — | `200 {ok:true}` + 쿠키 삭제 | — |
(로그인 시 대소문자 무시), 비밀번호 8~200자, 이름 1~50자(앞뒤 공백 제거).

지원서 (`web.applications`, 로그인 불필요):
- 이름·전공 1~50자, 학번 숫자 6~12자리, 자기소개 1~2000자, 연락처는 휴대폰 번호 또는 이메일 (휴대폰은 `010-1234-5678` 꼴로 저장).
- `agreePrivacy: true` (개인정보 수집·이용 동의) 가 없으면 거절한다.
- 기수는 `APPLICATION_COHORT`, 상태는 DB 기본값 `pending`.
- 같은 IP 에서 10분에 5번까지 (메모리 기반 — 서버 1대 기준).
- 접수된 지원서 조회·심사 API 는 아직 없다 (운영진 권한이 먼저 필요). 지금은 Supabase 대시보드에서 본다.

## 구조

```
src/
├─ index.ts        # 진입점: .env 로드, DB 열기, listen, 만료 세션 정리(1시간마다)
├─ app.ts          # Express 앱 조립 (CORS·JSON·쿠키·라우터·404·오류 처리)
├─ config.ts       # 환경변수 → Config
├─ http/cors.ts    # 허용목록 기반 CORS (credentials 허용)
├─ http/originGuard.ts # 허용 안 된 출처의 POST 등 차단 (CSRF 방어)
├─ http/rateLimit.ts   # IP 별 요청 횟수 제한 (메모리)
├─ applications/
│  └─ router.ts    # POST /applications 지원서 제출 + zod 입력 검증
├─ auth/
│  ├─ router.ts    # /auth/* 엔드포인트 + zod 입력 검증
│  ├─ service.ts   # 가입·로그인·세션 로직 (bcrypt, 세션 토큰)
│  └─ session.ts   # 세션 쿠키 옵션, requireUser 미들웨어
└─ db/
   ├─ store.ts     # 저장소 인터페이스 (DB 와 무관)
   ├─ postgres.ts  # Supabase Postgres 구현 (web.users, web.sessions, web.applications)
   └─ schema.sql   # 참고용 기존 스키마 — DB 에 적용하지 않음, 테스트가 사용
tests/             # vitest + supertest
```

## 보안 설계 메모

- 비밀번호는 bcrypt(10 rounds) 해시로만 저장.
- 세션: 32바이트 랜덤 토큰을 `httpOnly` 쿠키로 주고, DB 에는 **sha256 해시만** 저장. 유효기간 14일.
  SameSite 는 `COOKIE_SAMESITE` 로 정한다 (`lax` 기본, 다른 사이트 프론트면 `none` + `Secure` + `Partitioned`).
- CSRF: 데이터를 바꾸는 요청(POST 등)은 `Origin` 헤더가 `WEB_ORIGINS` 에 있을 때만 받는다 (`src/http/originGuard.ts`).
- 로그인 실패 시 아이디 존재 여부와 관계없이 같은 문구 + 같은 bcrypt 비용 (아이디 추측 방지).
- CORS 는 `WEB_ORIGINS` 허용목록에 있는 origin 만 응답 헤더로 돌려준다 (`*` 사용 안 함).
- 예상 못 한 오류는 상세를 숨기고 서버 로그에만 남긴다.

## 확장하는 법

- **새 기능**: `src/<기능>/router.ts` 를 만들고 `app.ts` 에서 `app.use("/<경로>", ...)` 로 연결.
  로그인이 필요하면 `requireUser(auth)` 미들웨어를 건다 (`res.locals.user` 에 사용자).
- **DB 와 권한**: 이 서버는 테이블을 만들거나 바꾸지 않는다 (`web_api` role 은 DML 만 가능).
  현재 `web_api` 권한: `users` select/insert/update, `sessions` select/insert/update/delete, `applications` select/insert/update.
  새 테이블이 필요하면 Supabase 에 마이그레이션으로 만들고(`web_api` 에 grant + RLS 정책 포함), `src/db/schema.sql` 도 맞춰 고친다.

## 아직 없는 것 (다음 후보)

- 로그인 시도 횟수 제한 (`src/http/rateLimit.ts` 를 `/auth/login` 에도 걸면 된다)
- 운영진 권한(role)과 지원서 조회·심사 API, 공지·게시판

## 배포 (동아리 서버)

- 서버: 리눅스 `gpu-server`, 폴더 `/srv/semicolon-backend/current`. systemd 의 `semicolon-backend` 가 부팅 시 실행하고, 죽으면 5초 뒤 다시 켠다.
- 요청 경로: `https://semicollon.com/api/*` → Vercel rewrite(프론트 저장소 `vercel.json`) → Tailscale Funnel `https://gpu-server.tail17099d.ts.net` → `localhost:8788`
- 프론트와 같은 도메인으로 보이므로 Safari 에서도 로그인이 유지된다. 이때 `COOKIE_SAMESITE=lax` 를 쓴다.
- 변수(서버의 `/etc/semicolon-backend.env`): `DATABASE_URL`, `NODE_ENV=production`, `WEB_ORIGINS=https://semicollon.com`, `COOKIE_SAMESITE=lax`, `APPLICATION_COHORT`, `APPLICATIONS_OPEN`
- 업데이트: `production` 브랜치에 병합하면 테스트를 통과한 커밋을 서버가 자동으로 받아 배포한다. `main` 은 배포되지 않는다. 설치와 문제 해결은 [docs/DEPLOY.md](docs/DEPLOY.md)
- 로그: `journalctl -u semicolon-backend`
