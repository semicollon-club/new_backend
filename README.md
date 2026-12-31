# my_back — 세미콜론 홈페이지 백엔드

`homepage`(React 프론트)의 로그인·회원 기능을 받쳐 주는 API 서버.
Node + TypeScript + Express + PostgreSQL. 운영과 개발 DB 는 동아리 서버에서 백엔드와 함께 돈다.

## 빠른 시작

```bash
npm install
cp .env.example .env      # Windows PowerShell: Copy-Item .env.example .env
docker compose up -d      # 로컬 DB. Docker 가 없으면 PostgreSQL 16 을 설치하고 .env 의 DATABASE_URL 을 맞춘다
npm run db:migrate        # 테이블 만들기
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
| `npm run db:migrate` | 아직 적용하지 않은 DB 구조 변경을 적용 ([docs/DATABASE.md](docs/DATABASE.md)) |
| `npm test` | 테스트 (pg-mem 메모리 Postgres 사용 — DB 가 없어도 된다) |
| `npm run typecheck` | 타입 검사 |
| `npm run build` | `dist/` 로 빌드 |
| `npm start` | 빌드 결과 실행 (운영) |

## 환경변수 (`.env`)

| 이름 | 기본값 | 설명 |
| --- | --- | --- |
| `PORT` | `8788` | 서버 포트 |
| `WEB_ORIGINS` | `http://localhost:5173` | 쿠키 포함 요청을 허용할 프론트 origin (콤마 구분) |
| `DATABASE_URL` | (필수) | PostgreSQL 접속 문자열 |
| `NODE_ENV` | — | `production` 이면 세션 쿠키에 `Secure` (HTTPS 전용) |
| `COOKIE_SAMESITE` | `lax` | 프론트와 백엔드가 **다른 사이트**면 `none` (예: semicollon.com ↔ `*.up.railway.app`). `Secure`·`Partitioned` 자동 |
| `APPLICATION_COHORT` | `1기` | 지금 모집 중인 기수. 지원서의 `cohort` 로 저장된다. 다음 모집 때 바꾼다 |
| `APPLICATIONS_OPEN` | `true` | 마감 시 `false`로 변경하고 API를 재시작한다. 기존 설치는 계속 접수한다. |
| `OPS_ADMIN_IDS` | (없음) | 운영진의 회원 UUID (콤마 구분). 운영 화면과 Work 글 관리를 쓸 수 있다 ([docs/OPERATIONS.md](docs/OPERATIONS.md)) |

## API

모든 응답은 JSON. 실패하면 `{ "error": "한국어 메시지" }` — 프론트가 이 문구를 그대로 보여 준다.
`user` 는 `{ id, username, displayName }`.

| 메서드 · 경로 | 요청 본문 | 성공 | 실패 |
| --- | --- | --- | --- |
| `GET /health` | — | `200 {ok:true}` (배포된 서버는 `env`, `commit` 도) | — |
| `POST /auth/register` | `{username, password, displayName}` | `201 {user}` (세션은 만들지 않음) | `400` 입력 오류, `409` 아이디 중복 |
| `POST /auth/login` | `{username, password}` | `200 {user}` + `sid`, `device` 쿠키 | `400`, `401`, `429` 실패가 너무 많음 |
| `POST /auth/logout` | — | `200 {ok:true}` + 쿠키 삭제 | — |
| `GET /auth/me` | — (쿠키) | `200 {user}` 또는 `200 {user:null}` | — |
| `GET /applications/status` | — | `200 {open, cohort}` | — |
| `POST /applications` | `{name, studentId, major, contact, motivation, agreePrivacy}` | `201 {ok:true}` | `400` 입력 오류, `409` 접수 마감, `429` 너무 잦은 제출 |
| `GET /activities` | — | `200 {activities}` 공개한 Work 글, 화면에 보이는 순서 | — |
| `GET /manage/access` | — (쿠키) | `200 {allowed}` | `401` |
| `GET /manage/activities` | — (쿠키) | `200 {activities, operator}` 초안 포함 | `401`, `403` 편집 권한 없음 (아래도 같음) |
| `POST /manage/activities` | 글 | `201 {activity}` | `400` 입력 오류 `{error, field}`, `409` 주소 중복 |
| `PUT /manage/activities/:id` | 글 + `version` | `200 {activity}` | `400`, `404`, `409` 주소 중복 또는 다른 사람이 먼저 저장함 |
| `DELETE /manage/activities/:id?version=` | — | `200 {ok:true}` | `404`, `409` 공개 중이거나 다른 사람이 먼저 저장한 글 |
| `PUT /manage/order` | `{ids}` | `200 {ok:true}` | `400` |
| `GET·POST /manage/editors`, `DELETE /manage/editors/:id` | `{username}` | 편집자 목록, 추가, 빼기 | `403` 운영진 아님, `404` 없는 아이디 |

입력 규칙: 아이디 `^[a-z0-9_]{3,20}$` (로그인 시 대소문자 무시), 비밀번호 8~200자, 이름 1~50자(앞뒤 공백 제거).

지원서 (`web.applications`, 로그인 불필요):
- 이름·전공 1~50자, 학번 숫자 6~12자리, 자기소개 1~2000자, 연락처는 휴대폰 번호 또는 이메일 (휴대폰은 `010-1234-5678` 꼴로 저장).
- `agreePrivacy: true` (개인정보 수집·이용 동의) 가 없으면 거절한다.
- 기수는 `APPLICATION_COHORT`, 상태는 DB 기본값 `pending`.
- 같은 IP 에서 10분에 5번까지 (메모리 기반 — 서버 1대 기준).
- 접수된 지원서 조회·심사 API 는 아직 없다. 지금은 서버 관리자가 DB 에서 본다.

Work 글 (`web.activities`):
- 글을 쓸 수 있는 사람은 운영진(`OPS_ADMIN_IDS`)과, 운영진이 지정한 편집자(`web.editors`)다. 가입만으로는 권한이 생기지 않고, 요청마다 다시 확인한다. 편집자는 다른 편집자를 지정할 수 없고 서버 현황이나 지원서도 볼 수 없다.
- 상태는 `draft` 와 `published` 다. 초안은 제목과 주소만 있어도 저장된다. 공개한 글은 주소(`slug`)를 바꾸거나 지울 수 없고, 먼저 초안으로 내려야 한다.
- 저장할 때마다 `version` 이 늘어난다. 읽은 뒤에 다른 사람이 저장했으면 `409` 로 거절해 덮어쓰지 않는다.
- `/manage` 의 오류 문구는 영문인 관리 화면이 그대로 보여 주므로 영어다. 입력 규칙은 `src/activities/input.ts` 에 있다.
- 누가 무엇을 바꿨는지 백엔드 로그에 남는다: `journalctl -u semicolon-backend@production | grep my_back`
- `GET /activities` 는 Vercel 이 마지막 응답을 일주일까지 보관했다가 이 서버가 꺼져 있을 때만 대신 보낸다 (`stale-if-error`). 공개하면 안 되는 내용을 급히 내렸다면 Vercel 의 CDN 캐시도 비운다.

## 구조

```
src/
├─ index.ts        # 진입점: .env 로드, DB 열기, listen, 만료 세션 정리(1시간마다)
├─ app.ts          # Express 앱 조립 (CORS·JSON·쿠키·라우터·404·오류 처리)
├─ config.ts       # 환경변수 → Config
├─ migrate.ts      # DB 구조 변경을 적용하는 명령 (npm run db:migrate)
├─ http/cors.ts    # 허용목록 기반 CORS (credentials 허용)
├─ http/originGuard.ts # 허용 안 된 출처의 POST 등 차단 (CSRF 방어)
├─ http/rateLimit.ts   # IP 별 요청 횟수 제한 (메모리)
├─ activities/
│  ├─ router.ts    # GET /activities 공개 글 목록
│  ├─ manage.ts    # /manage/* 글 관리와 편집자 지정
│  └─ input.ts     # 글 입력 규칙
├─ applications/
│  └─ router.ts    # POST /applications 지원서 제출 + zod 입력 검증
├─ auth/
│  ├─ router.ts    # /auth/* 엔드포인트 + zod 입력 검증
│  ├─ service.ts   # 가입·로그인·세션 로직 (bcrypt, 세션 토큰)
│  ├─ loginLimit.ts # 로그인 실패 횟수 제한
│  ├─ device.ts    # 로그인한 적이 있는 브라우저를 알아보는 쿠키
│  └─ session.ts   # 세션 쿠키 옵션, requireUser 미들웨어
└─ db/
   ├─ store.ts     # 저장소 인터페이스 (DB 와 무관)
   ├─ postgres.ts  # PostgreSQL 구현 (web 스키마의 테이블)
   └─ migrations.ts # DB 구조 변경의 규칙 검사와 적용
db/
├─ schema.sql      # DB 의 현재 모습 (읽기용, 테스트가 사용)
└─ migrations/     # 지금까지의 구조 변경. 서버가 순서대로 적용한다
scripts/deploy/    # 서버 설치, 자동 배포, 백업
tests/             # vitest + supertest
```

## 보안 설계 메모

- 비밀번호는 bcrypt(10 rounds) 해시로만 저장.
- 세션: 32바이트 랜덤 토큰을 `httpOnly` 쿠키로 주고, DB 에는 **sha256 해시만** 저장. 유효기간 14일.
  SameSite 는 `COOKIE_SAMESITE` 로 정한다 (`lax` 기본, 다른 사이트 프론트면 `none` + `Secure` + `Partitioned`).
- CSRF: 데이터를 바꾸는 요청(POST 등)은 `Origin` 헤더가 `WEB_ORIGINS` 에 있을 때만 받는다 (`src/http/originGuard.ts`).
- 로그인 실패 시 아이디 존재 여부와 관계없이 같은 문구 + 같은 bcrypt 비용 (아이디 추측 방지).
- 로그인 실패 횟수 제한 (`src/auth/loginLimit.ts`): 15분에 계정당 10번, 방문자 IP당 50번, 접속 서버당 300번을 넘으면 비밀번호를 확인하지 않고 `429` 로 답한다. 성공은 세지 않는다. 이 계정으로 로그인한 적이 있는 브라우저(`device` 쿠키)는 따로 10번까지 세므로, 남이 일부러 틀려도 주인은 쓰던 브라우저로 로그인할 수 있다. 메모리에 세며 서버 1대 기준이다.
- CORS 는 `WEB_ORIGINS` 허용목록에 있는 origin 만 응답 헤더로 돌려준다 (`*` 사용 안 함).
- 예상 못 한 오류는 상세를 숨기고 서버 로그에만 남긴다.

## 확장하는 법

- **새 기능**: `src/<기능>/router.ts` 를 만들고 `app.ts` 에서 `app.use("/<경로>", ...)` 로 연결.
  로그인이 필요하면 `requireUser(auth)` 미들웨어를 건다 (`res.locals.user` 에 사용자).
- **테이블 추가·변경·삭제**: `db/migrations` 에 SQL 파일을 추가하고 `db/schema.sql` 도 맞춰 고친다. 방법과 규칙은 [docs/DATABASE.md](docs/DATABASE.md).
  백엔드의 DB 계정은 `web` 스키마의 데이터만 읽고 쓸 수 있고, 테이블을 만들거나 지울 수 없다.

## 아직 없는 것 (다음 후보)

- 지원서 조회·심사 API, 공지·게시판
- 부원이 쓰고 운영진이 검토해서 공개하는 절차, 글에 사진 올리기

## 배포 (동아리 서버)

| 환경 | 브랜치 | 주소 | 서버 안 주소 |
| --- | --- | --- | --- |
| 개발 (`dev`) | `main` | `https://dev.semicollon.com` | `localhost:8789` |
| 운영 (`production`) | `production` | `https://semicollon.com` | `localhost:8788` |

- 두 환경은 같은 서버(리눅스 `gpu-server`)에서 돌지만 실행 계정과 DB 가 따로라서 서로의 데이터에 접근할 수 없다.
- 요청 경로: `https://semicollon.com/api/*` → Vercel rewrite(프론트 저장소 `vercel.json`) → Tailscale Funnel → 서버의 백엔드
- 프론트와 같은 도메인으로 보이므로 Safari 에서도 로그인이 유지된다. 이때 `COOKIE_SAMESITE=lax` 를 쓴다.
- 업데이트: 브랜치에 병합하면 테스트를 통과한 커밋을 서버가 자동으로 받아 배포한다. 설치, 환경변수, 백업, 문제 해결은 [docs/DEPLOY.md](docs/DEPLOY.md)
