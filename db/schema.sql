-- DB 의 현재 모습. 모든 테이블을 한눈에 보는 파일이고, 테스트(pg-mem)가 같은 모양의 가짜 DB 를 만들 때도 쓴다.
-- 실제 DB 에는 이 파일이 아니라 db/migrations 의 파일이 순서대로 적용된다.
-- 구조를 바꾸면 두 곳을 함께 고친다. 결과가 서로 다르면 CI 가 실패한다. 방법: docs/DATABASE.md

create schema web;

create table web.users (
  id            uuid primary key,          -- 앱에서 만드는 UUIDv4
  username      text not null unique,
  display_name  text not null,
  password_hash text not null,             -- bcrypt
  created_at    timestamptz not null default now()
);

create table web.sessions (
  token_hash text primary key,             -- 세션 토큰의 sha256. 원문은 쿠키에만 있다
  user_id    uuid not null references web.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

create index sessions_user_id_idx on web.sessions (user_id);
create index sessions_expires_at_idx on web.sessions (expires_at);

-- 부원 모집 지원서. 로그인 계정(web.users)과 무관 — 지원 단계에선 아직 회원가입 전이다.
create table web.applications (
  id         uuid primary key,
  cohort     text not null,                -- 모집 기수. 예: '1기'
  name       text not null,
  student_id text not null,                -- 학번
  major      text not null,                -- 전공
  contact    text not null,                -- 전화번호 또는 이메일
  motivation text not null,                -- 자기소개 / 지원 동기
  status     text not null default 'pending'
    check (status in ('pending', 'interview', 'accepted', 'rejected')),
  created_at timestamptz not null default now()
);

create index applications_cohort_idx on web.applications (cohort);
create index applications_status_idx on web.applications (status);

-- Work 에 싣는 글
create table web.activities (
  id          uuid primary key,               -- 앱에서 만드는 UUIDv4
  slug        text not null unique,           -- 글 주소 /activities/<slug>. 공개 중에는 바꿀 수 없다
  status      text not null default 'draft'
    check (status in ('draft', 'published')),
  type        text not null
    check (type in ('project', 'research', 'study')),
  title       text not null,
  topic       text not null,
  author      text not null,
  artwork     text not null,                  -- 그림 이름. 프론트 저장소의 src/components/Artwork.tsx
  summary     text not null,
  notes       text not null,                  -- 본문
  tags        text[] not null default '{}',
  aliases     text[] not null default '{}',   -- 화면에 보이지 않는 검색어
  destination jsonb,                          -- 제목을 누르면 열리는 곳 {label, url}. 없으면 본문을 연다
  resources   jsonb not null default '[]',    -- 그 밖의 링크 [{label, url}]
  related     text[] not null default '{}',   -- 관련 글의 slug
  featured    boolean not null default false, -- 홈에도 보여 준다
  position    integer not null,               -- 목록 순서. 작은 값이 먼저
  version     integer not null default 1,     -- 저장할 때마다 1 늘어난다. 동시 수정 충돌을 찾는 데 쓴다
  updated_by  uuid references web.users(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- 글을 쓸 수 있는 회원. 운영진(OPS_ADMIN_IDS)은 여기 없어도 쓸 수 있다.
create table web.editors (
  user_id    uuid primary key references web.users(id) on delete cascade,
  granted_by uuid references web.users(id) on delete set null,
  granted_at timestamptz not null default now()
);
