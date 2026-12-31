-- Work 에 싣는 글과, 글을 쓸 수 있는 회원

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

-- 프론트 코드(homepage 의 src/data/activities.ts)에 있던 글
insert into web.activities (
  id, slug, status, type, position, featured,
  title, topic, author, artwork,
  summary,
  notes,
  tags,
  aliases,
  destination,
  resources,
  related
) values
(
  gen_random_uuid(), 'gpu-inference', 'published', 'project', 1, true,
  'GeulPU', 'GPU inference', 'wwoosshh', 'matrix',
  'A local language model engine and debugger written in Geul.',
  'Run a GGUF model on your GPU and record the tokens it produces. Replay the run, branch at a particular token or compare two quantizations to see where their outputs diverge.',
  array['GPU', 'LLM', 'GGUF', 'CUDA', 'Vulkan', 'Geul'],
  array['GeulPUv2', 'GPU Inference Engine', '글피유', '추론 엔진', '인공지능', '언어 모델', '지피유'],
  '{"label":"View GeulPU on GitHub","url":"https://github.com/wwoosshh/GeulPUv2"}',
  '[{"label":"Releases","url":"https://github.com/wwoosshh/GeulPUv2/releases"},{"label":"Original engine and research","url":"https://github.com/wwoosshh/GeulPU"}]',
  array['geul', 'entail']
),
(
  gen_random_uuid(), 'asahi', 'published', 'project', 2, true,
  'Asahi', 'Discord bot', 'Semicolon', 'sun',
  'A Discord assistant for Semicolon.',
  'Members talk to Asahi on Discord. The web edition searches public club information about projects, meetings and applications. It has no access to Discord conversations.',
  array['Discord', 'AI', 'TypeScript'],
  array['아사히', '디스코드', '봇', '챗봇', '질문', 'Q&A'],
  '{"label":"Search club answers","url":"/asahi"}',
  '[{"label":"Asahi on GitHub","url":"https://github.com/semicollon-club/asahi"}]',
  array['semicolon']
),
(
  gen_random_uuid(), 'algorithms', 'published', 'study', 3, true,
  'Sorting Lab', 'Algorithms study', 'Semicolon', 'bars',
  'An interactive comparison of insertion sort and selection sort.',
  'Both methods start with the same sequence. Insertion sort moves a value left until it fits. Selection sort scans the unsorted values for the smallest one and swaps it into place. Try a nearly sorted input and compare the number of comparisons.',
  array['Algorithms', 'Study', 'Sorting'],
  array['Algorithms Study Group', '삽입 정렬', '선택 정렬', '알고리즘', '스터디', '정렬', '문제 풀이', '코딩 테스트'],
  '{"label":"Open Sorting Lab","url":"/activities/algorithms/demo"}',
  '[{"label":"Meeting schedule","url":"/schedule"}]',
  '{}'
),
(
  gen_random_uuid(), 'geul', 'published', 'project', 4, false,
  'Geul', 'Programming language', 'wwoosshh', 'letters',
  'A systems programming language with Korean syntax.',
  'Korean particles identify the roles of function arguments. Geul’s compiler is itself written in Geul and produces native executables for Windows and Linux.',
  array['Compiler', 'Geul', 'Korean'],
  array['글', '프로그래밍 언어', '한국어', '한글', '컴파일러'],
  '{"label":"View Geul on GitHub","url":"https://github.com/wwoosshh/geul-lang"}',
  '[]',
  array['gpu-inference']
),
(
  gen_random_uuid(), 'entail', 'published', 'research', 5, false,
  'Entail', 'Model verification', 'wwoosshh', 'checks',
  'A tool for comparing model configuration files with the settings used at inference time.',
  'A model can declare a setting that a runtime silently ignores. Entail checks how those settings reach the running model, including its attention window and chat template.',
  array['LLM', 'Python', 'Inference'],
  array['언어 모델', '검증', '추론', '연구', '모델 설정'],
  '{"label":"View Entail on GitHub","url":"https://github.com/wwoosshh/Entail"}',
  '[{"label":"Research notes","url":"https://github.com/wwoosshh/entail-research"}]',
  array['gpu-inference']
),
(
  gen_random_uuid(), 'semicolon', 'published', 'project', 6, false,
  'Semicolon Website', 'Web development', 'Semicolon', 'mark',
  'The club’s project archive, calendar and membership site.',
  'The front end runs on Vercel. A club mini PC serves the API for accounts and applications, with PostgreSQL on Supabase. Public project pages can load even when the API is offline.',
  array['React', 'TypeScript', 'Express', 'PostgreSQL'],
  array['홈페이지', '웹', '세미콜론', '사이트', '백엔드', '프론트엔드'],
  '{"label":"Visit the homepage","url":"/"}',
  '[{"label":"Frontend","url":"https://github.com/semicollon-club/homepage"},{"label":"Backend","url":"https://github.com/semicollon-club/new_backend"}]',
  array['asahi']
);
