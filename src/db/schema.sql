-- 참고용: Supabase(semicollon-dev-niro)에 이미 만들어져 있는 테이블 중 이 서버가 쓰는 것 (users, sessions, applications).
-- 이 서버는 이 파일을 DB 에 적용하지 않는다. 테스트(pg-mem)가 같은 모양의 가짜 DB 를 만들 때 쓴다.
-- 실제 DB 의 스키마가 바뀌면 이 파일도 맞춰 고칠 것.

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
