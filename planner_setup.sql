-- 스터디 플래너(2026-11-30) — planner.html(학생)·planner-admin.html(선생님)·퀴즈 끝낸 기록
-- Supabase SQL Editor 에서 한 번 실행(다시 실행해도 안전).
--
-- 학생: 자기 날짜별 플래너(planner_days)·자기 숙제 체크(planner_hw_done)·자기 퀴즈 기록(quiz_done)만 읽고 쓴다.
--       자기 반 숙제(planner_homework)는 읽기만.
-- 관리자(app_role = 'admin'): 모두 읽고, 숙제를 내고 지운다.

-- 1) 날짜별 플래너 한 장
create table if not exists public.planner_days (
  member_id  uuid not null references public.members(id) on delete cascade,
  day        date not null,
  goal       text not null default '' check (char_length(goal) <= 120),
  todo       jsonb not null default '[]'::jsonb,   -- [{id, t, s, done}]
  cells      jsonb not null default '{}'::jsonb,   -- {"칸 번호(06시부터 10분)": "과목"}
  log        jsonb not null default '[]'::jsonb,   -- [{t, s, m}]
  minutes    int  not null default 0 check (minutes between 0 and 1440),
  by_sub     jsonb not null default '{}'::jsonb,   -- {"en": 분, ...}
  updated_at timestamptz not null default now(),
  primary key (member_id, day),
  check (pg_column_size(todo) < 20000 and pg_column_size(cells) < 20000 and pg_column_size(log) < 20000)
);
alter table public.planner_days enable row level security;
drop policy if exists "planner_days_own" on public.planner_days;
create policy "planner_days_own" on public.planner_days for all
  using (member_id = public.user_id()) with check (member_id = public.user_id());
drop policy if exists "planner_days_admin" on public.planner_days;
create policy "planner_days_admin" on public.planner_days for select using (public.is_admin());
grant select, insert, update, delete on public.planner_days to authenticated;

-- 2) 선생님이 반에 내는 숙제(퀴즈 단원과 이으면 그 퀴즈를 끝낼 때 자동 체크)
create table if not exists public.planner_homework (
  id         bigserial primary key,
  class_id   uuid not null references public.classes(id) on delete cascade,
  title      text not null check (char_length(title) between 1 and 120),
  subject    text not null default 'en',
  start_day  date not null default current_date,
  due        date not null,
  quiz       text,               -- 예: 'sq:d1:파워업 8회 (33~40번)' (퀴즈 종류:반:단원), 없으면 손으로 체크
  created_at timestamptz not null default now()
);
create index if not exists planner_homework_class on public.planner_homework (class_id, due);
alter table public.planner_homework enable row level security;
drop policy if exists "planner_hw_admin" on public.planner_homework;
create policy "planner_hw_admin" on public.planner_homework for all
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists "planner_hw_read" on public.planner_homework;
create policy "planner_hw_read" on public.planner_homework for select
  using (exists (select 1 from public.class_members cm
                 where cm.class_id = planner_homework.class_id and cm.member_id = public.user_id()));
grant select on public.planner_homework to authenticated;
grant insert, update, delete on public.planner_homework to authenticated;   -- 실제 쓰기는 위 정책상 관리자만
grant usage, select on sequence public.planner_homework_id_seq to authenticated;

-- 3) 학생이 손으로 체크한 숙제
create table if not exists public.planner_hw_done (
  member_id uuid not null references public.members(id) on delete cascade,
  hw_id     bigint not null references public.planner_homework(id) on delete cascade,
  done_at   timestamptz not null default now(),
  primary key (member_id, hw_id)
);
alter table public.planner_hw_done enable row level security;
drop policy if exists "planner_hw_done_own" on public.planner_hw_done;
create policy "planner_hw_done_own" on public.planner_hw_done for all
  using (member_id = public.user_id()) with check (member_id = public.user_id());
drop policy if exists "planner_hw_done_admin" on public.planner_hw_done;
create policy "planner_hw_done_admin" on public.planner_hw_done for select using (public.is_admin());
grant select, insert, delete on public.planner_hw_done to authenticated;

-- 4) 퀴즈 끝낸 기록(본문 암기·어법 어휘·단어장 예문 — sentence-quiz.html 이 단원을 끝낼 때 남김)
create table if not exists public.quiz_done (
  id        bigserial primary key,
  member_id uuid not null references public.members(id) on delete cascade,
  quiz      text not null check (char_length(quiz) <= 200),   -- 'sq|gv|vq:d1|d2:단원 이름'
  score     int,
  total     int,
  at        timestamptz not null default now()
);
create index if not exists quiz_done_member on public.quiz_done (member_id, at desc);
alter table public.quiz_done enable row level security;
drop policy if exists "quiz_done_own" on public.quiz_done;
create policy "quiz_done_own" on public.quiz_done for select using (member_id = public.user_id());
drop policy if exists "quiz_done_insert" on public.quiz_done;
create policy "quiz_done_insert" on public.quiz_done for insert with check (member_id = public.user_id());
drop policy if exists "quiz_done_admin" on public.quiz_done;
create policy "quiz_done_admin" on public.quiz_done for select using (public.is_admin());
grant select, insert on public.quiz_done to authenticated;
grant usage, select on sequence public.quiz_done_id_seq to authenticated;

-- 5) 반복 할 일(11-30 사용자 「매일·평일·주말·지정 요일 반복」) — days = 요일 비트(월 1·화 2·수 4·목 8·금 16·토 32·일 64)
create table if not exists public.planner_routines (
  id         bigserial primary key,
  member_id  uuid not null references public.members(id) on delete cascade,
  title      text not null check (char_length(title) between 1 and 80),
  subject    text not null default 'en',
  days       smallint not null check (days between 1 and 127),
  start_day  date not null default current_date,
  end_day    date,               -- 반복 그만하기 = 그 전날로
  created_at timestamptz not null default now()
);
create index if not exists planner_routines_member on public.planner_routines (member_id);
alter table public.planner_routines enable row level security;
drop policy if exists "planner_routines_own" on public.planner_routines;
create policy "planner_routines_own" on public.planner_routines for all
  using (member_id = public.user_id()) with check (member_id = public.user_id());
drop policy if exists "planner_routines_admin" on public.planner_routines;
create policy "planner_routines_admin" on public.planner_routines for select using (public.is_admin());
grant select, insert, update, delete on public.planner_routines to authenticated;
grant usage, select on sequence public.planner_routines_id_seq to authenticated;
-- 그날 반복 할 일 체크: {"반복 id": true | "skip"}
alter table public.planner_days add column if not exists rdone jsonb not null default '{}'::jsonb;

-- 6) AI 앱 연결(MCP 커넥터, 11-30) — 개인 연결 키는 SHA-256 해시만 저장. 커넥터 함수(planner-mcp)는 서비스 키로 해시를 찾는다.
create table if not exists public.planner_mcp_keys (
  id           bigserial primary key,
  member_id    uuid not null references public.members(id) on delete cascade,
  key_hash     text not null unique check (char_length(key_hash) = 64),
  label        text check (char_length(label) <= 60),
  created_at   timestamptz not null default now(),
  last_used_at timestamptz,
  revoked      boolean not null default false
);
create index if not exists planner_mcp_keys_member on public.planner_mcp_keys (member_id);
alter table public.planner_mcp_keys enable row level security;
drop policy if exists "planner_mcp_keys_own" on public.planner_mcp_keys;
create policy "planner_mcp_keys_own" on public.planner_mcp_keys for all
  using (member_id = public.user_id()) with check (member_id = public.user_id());
drop policy if exists "planner_mcp_keys_admin" on public.planner_mcp_keys;
create policy "planner_mcp_keys_admin" on public.planner_mcp_keys for select using (public.is_admin());
grant select, insert, update, delete on public.planner_mcp_keys to authenticated;
grant usage, select on sequence public.planner_mcp_keys_id_seq to authenticated;

-- 7) 반 소속일 때만 플래너·AI 연결(11-30 사용자 «반에서 빠지면 연결도 자동으로 멈춤») — 관리자는 예외
create or replace function public.planner_active() returns boolean
  language sql stable security definer set search_path = '' as $$
    select public.is_admin() or exists (select 1 from public.class_members where member_id = public.user_id())
  $$;
grant execute on function public.planner_active() to authenticated;
drop policy if exists "planner_days_own" on public.planner_days;
create policy "planner_days_own" on public.planner_days for all
  using (member_id = public.user_id() and public.planner_active()) with check (member_id = public.user_id() and public.planner_active());
drop policy if exists "planner_routines_own" on public.planner_routines;
create policy "planner_routines_own" on public.planner_routines for all
  using (member_id = public.user_id() and public.planner_active()) with check (member_id = public.user_id() and public.planner_active());
drop policy if exists "planner_hw_done_own" on public.planner_hw_done;
create policy "planner_hw_done_own" on public.planner_hw_done for all
  using (member_id = public.user_id() and public.planner_active()) with check (member_id = public.user_id() and public.planner_active());
drop policy if exists "planner_mcp_keys_own" on public.planner_mcp_keys;
create policy "planner_mcp_keys_own" on public.planner_mcp_keys for all
  using (member_id = public.user_id() and public.planner_active()) with check (member_id = public.user_id() and public.planner_active());
