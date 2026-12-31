# DB 구조 바꾸기

테이블을 추가·수정·삭제하는 방법이다. 동아리원 누구나 PR 로 제안할 수 있고, 병합하면 서버가 자동으로 적용한다.

- `db/schema.sql`: DB 의 현재 모습. 어떤 테이블이 있는지 볼 때 읽는다.
- `db/migrations/`: 지금까지의 변경. 서버는 이 파일들을 번호 순서로, 아직 적용하지 않은 것만 적용한다.

## 순서

1. `db/migrations` 에 다음 번호로 파일을 추가한다. 예: `0003_add_notices.sql`

   ```sql
   -- 공지사항
   create table web.notices (
     id         uuid primary key,
     title      text not null,
     body       text not null,
     created_at timestamptz not null default now()
   );
   ```

2. `db/schema.sql` 도 적용한 뒤의 모습으로 고친다. 두 곳의 결과가 다르면 CI 가 실패한다.
3. 로컬 DB 에 적용해 본다: `npm run db:migrate`
4. 그 테이블을 쓰는 코드와 함께 `main` 으로 PR 을 올린다. GitHub 이 실제 PostgreSQL 에 적용해 검사한다.
5. 병합하면 개발 DB 에 적용된다. https://dev.semicollon.com 에서 확인한다.
6. `production` 에 병합하면 서버가 운영 DB 를 백업한 뒤 적용한다.

## 규칙

- 테이블은 `web` 스키마에 만든다. 백엔드 계정의 읽기·쓰기 권한은 자동으로 붙는다.
- **이미 병합한 파일은 고치지 않는다.** 잘못된 것도 새 파일을 추가해 고친다.
- `begin`·`commit` 은 쓰지 않는다. 남은 변경은 한 번에 적용되고, 하나라도 실패하면 모두 취소된다.
- 다른 PR 과 번호가 겹치면 테스트가 실패한다. 나중에 병합하는 쪽이 번호를 바꾼다.

## 지우거나 형식을 바꿀 때

지운 데이터는 되돌릴 수 없으므로 두 번에 나눠 배포한다.

1. 먼저 코드에서 그 테이블이나 열을 쓰지 않게 고쳐 `production` 까지 배포한다.
2. 그다음 PR 에서 지운다.

`drop table`, `drop column`, `truncate`, `delete`, 열 형식 변경이 들어 있으면 운영 DB 에 바로 적용되지 않고 배포가 멈춘다. 서버 관리자가 서버에서 `sudo semicolon-approve-migration` 을 실행해 내용을 보고 승인하면 이어서 진행된다. 개발 DB 에는 승인 없이 적용된다.

## 실제 데이터는 올리지 않는다

이 저장소는 공개되어 있다. SQL, 테스트, PR 에는 구조만 넣고 회원이나 지원자의 정보는 넣지 않는다. 개발 DB 에도 운영 데이터를 복사하지 않고 지어낸 값을 쓴다. 운영 데이터는 서버 관리자만 볼 수 있다.

## 로컬에서 실제 PostgreSQL 로 테스트

`npm test` 는 DB 없이도 돌지만, 구조 변경을 실제로 적용하는 시험은 `TEST_DATABASE_URL` 이 있을 때만 돈다. CI 에서는 항상 돈다.

```bash
docker compose up -d
TEST_DATABASE_URL=postgresql://postgres:local@localhost:5432/postgres npm test
```

Windows PowerShell 에서는 `$env:TEST_DATABASE_URL = 'postgresql://postgres:local@localhost:5432/postgres'` 를 먼저 실행한다.
