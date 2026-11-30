-- 유료 인강(2026-11-30 사용자 «인강 서비스 홈페이지 메뉴로 추가, 할 수 있는 데까지») — lecture.html(학생)·lecture-admin.html(선생님)
-- Supabase SQL Editor 에서 한 번 실행(다시 실행해도 안전).
--
-- 결제: 지금은 «수강 신청 → 선생님이 입금 확인 후 수강권 주기»(수동). lecture_orders 는 나중에 PG(토스페이먼츠 등) 자동 결제를 붙일 꼴.
-- 영상: provider = youtube(지금) | stream(나중에 Cloudflare Stream 서명 주소). 영상 주소(video_ref)는 학생이 표를 직접 못 읽고
--       lecture_play() 로만, 수강권이 있거나 미리보기 강의일 때, 재생 누르는 순간에만 받는다.
-- 동시 접속 1대: lecture_sessions(학생당 한 줄) — 다른 기기가 90초 안에 보고 있으면 막음(«여기서 보기» = 넘겨받기).

create table if not exists public.lecture_courses (
  id          bigserial primary key,
  title       text not null check (char_length(title) between 1 and 100),
  subtitle    text check (char_length(subtitle) <= 150),
  description text check (char_length(description) <= 4000),
  price       int  not null default 0 check (price >= 0),
  days        int  not null default 90 check (days between 1 and 1000),   -- 수강 기간(일)
  published   boolean not null default false,
  sort        int  not null default 0,
  created_at  timestamptz not null default now()
);
create table if not exists public.lecture_lessons (
  id         bigserial primary key,
  course_id  bigint not null references public.lecture_courses(id) on delete cascade,
  idx        int not null default 1,
  title      text not null check (char_length(title) between 1 and 150),
  minutes    int check (minutes between 0 and 600),
  provider   text not null default 'youtube' check (provider in ('youtube', 'stream')),
  video_ref  text not null check (char_length(video_ref) between 5 and 200),
  preview    boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists lecture_lessons_course on public.lecture_lessons (course_id, idx);
create table if not exists public.lecture_enrollments (
  id         bigserial primary key,
  member_id  uuid not null references public.members(id) on delete cascade,
  course_id  bigint not null references public.lecture_courses(id) on delete cascade,
  starts_at  timestamptz not null default now(),
  ends_at    timestamptz not null,
  status     text not null default 'active' check (status in ('active', 'revoked', 'refunded')),
  source     text not null default 'manual',
  note       text check (char_length(note) <= 300),
  created_at timestamptz not null default now(),
  unique (member_id, course_id)
);
create table if not exists public.lecture_orders (
  id              bigserial primary key,
  member_id       uuid not null references public.members(id) on delete cascade,
  course_id       bigint not null references public.lecture_courses(id) on delete cascade,
  amount          int not null default 0,
  status          text not null default 'requested' check (status in ('requested', 'paid', 'approved', 'canceled', 'refunded')),
  pg              text,               -- 나중에 PG 연결: 'toss' 등
  pg_key          text,               -- PG 결제 키
  refunded_amount int not null default 0,
  memo            text check (char_length(memo) <= 300),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists lecture_orders_status on public.lecture_orders (status, created_at desc);
create table if not exists public.lecture_progress (
  member_id   uuid not null references public.members(id) on delete cascade,
  lesson_id   bigint not null references public.lecture_lessons(id) on delete cascade,
  position    int not null default 0,
  watched_pct int not null default 0 check (watched_pct between 0 and 100),
  updated_at  timestamptz not null default now(),
  primary key (member_id, lesson_id)
);
create table if not exists public.lecture_sessions (
  member_id uuid primary key references public.members(id) on delete cascade,
  device_id text not null,
  lesson_id bigint,
  last_seen timestamptz not null default now()
);

-- 권한: 관리자 = 모두. 학생 = 자기 수강권·주문·진도 읽기만(나머지는 아래 함수로)
alter table public.lecture_courses enable row level security;
alter table public.lecture_lessons enable row level security;
alter table public.lecture_enrollments enable row level security;
alter table public.lecture_orders enable row level security;
alter table public.lecture_progress enable row level security;
alter table public.lecture_sessions enable row level security;
drop policy if exists "lec_courses_admin" on public.lecture_courses;
create policy "lec_courses_admin" on public.lecture_courses for all using (public.is_admin()) with check (public.is_admin());
drop policy if exists "lec_courses_read" on public.lecture_courses;
create policy "lec_courses_read" on public.lecture_courses for select using (published and public.is_authenticated());
drop policy if exists "lec_lessons_admin" on public.lecture_lessons;
create policy "lec_lessons_admin" on public.lecture_lessons for all using (public.is_admin()) with check (public.is_admin());
drop policy if exists "lec_enr_admin" on public.lecture_enrollments;
create policy "lec_enr_admin" on public.lecture_enrollments for all using (public.is_admin()) with check (public.is_admin());
drop policy if exists "lec_enr_own" on public.lecture_enrollments;
create policy "lec_enr_own" on public.lecture_enrollments for select using (member_id = public.user_id());
drop policy if exists "lec_ord_admin" on public.lecture_orders;
create policy "lec_ord_admin" on public.lecture_orders for all using (public.is_admin()) with check (public.is_admin());
drop policy if exists "lec_ord_own" on public.lecture_orders;
create policy "lec_ord_own" on public.lecture_orders for select using (member_id = public.user_id());
drop policy if exists "lec_prog_admin" on public.lecture_progress;
create policy "lec_prog_admin" on public.lecture_progress for select using (public.is_admin());
drop policy if exists "lec_prog_own" on public.lecture_progress;
create policy "lec_prog_own" on public.lecture_progress for select using (member_id = public.user_id());
drop policy if exists "lec_sess_admin" on public.lecture_sessions;
create policy "lec_sess_admin" on public.lecture_sessions for select using (public.is_admin());
grant select, insert, update, delete on public.lecture_courses, public.lecture_lessons, public.lecture_enrollments, public.lecture_orders, public.lecture_progress, public.lecture_sessions to authenticated;
grant usage, select on sequence public.lecture_courses_id_seq, public.lecture_lessons_id_seq, public.lecture_enrollments_id_seq, public.lecture_orders_id_seq to authenticated;

-- 수강 중인가(지금 기간 안·active)
create or replace function public.lecture_enrolled(p_course bigint) returns boolean
  language sql stable security definer set search_path = '' as $$
    select exists (select 1 from public.lecture_enrollments e where e.course_id = p_course and e.member_id = public.user_id()
                   and e.status = 'active' and now() between e.starts_at and e.ends_at)
  $$;

-- 강좌 목록(공개된 것 · 관리자는 전부)
drop function if exists public.lecture_catalog();
create function public.lecture_catalog()
returns table (id bigint, title text, subtitle text, description text, price int, days int, published boolean,
               lessons int, minutes int, enrolled boolean, ends_at timestamptz, requested boolean)
language sql stable security definer set search_path = '' as $$
  select c.id, c.title, c.subtitle, c.description, c.price, c.days, c.published,
         (select count(*)::int from public.lecture_lessons l where l.course_id = c.id),
         (select coalesce(sum(l.minutes), 0)::int from public.lecture_lessons l where l.course_id = c.id),
         public.lecture_enrolled(c.id),
         (select max(e.ends_at) from public.lecture_enrollments e where e.course_id = c.id and e.member_id = public.user_id() and e.status = 'active'),
         exists (select 1 from public.lecture_orders o where o.course_id = c.id and o.member_id = public.user_id() and o.status in ('requested', 'paid'))
  from public.lecture_courses c
  where public.user_id() is not null and (c.published or public.is_admin())
  order by c.sort, c.id
$$;

-- 강의 목록(영상 주소 없이) + 내 진도
drop function if exists public.lecture_lessons_of(bigint);
create function public.lecture_lessons_of(p_course bigint)
returns table (id bigint, idx int, title text, minutes int, preview boolean, can_play boolean, watched_pct int, pos int)
language sql stable security definer set search_path = '' as $$
  select l.id, l.idx, l.title, l.minutes, l.preview,
         (public.is_admin() or l.preview or public.lecture_enrolled(l.course_id)),
         coalesce(p.watched_pct, 0), coalesce(p.position, 0)
  from public.lecture_lessons l
  join public.lecture_courses c on c.id = l.course_id
  left join public.lecture_progress p on p.lesson_id = l.id and p.member_id = public.user_id()
  where l.course_id = p_course and public.user_id() is not null and (c.published or public.is_admin())
  order by l.idx, l.id
$$;

-- 재생: 수강권·미리보기 확인 + 동시 접속 1대(p_force = 다른 기기에서 넘겨받기) → 영상 주소·이어 볼 위치
create or replace function public.lecture_play(p_lesson bigint, p_device text, p_force boolean default false)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := public.user_id();
  v_l record; v_s record; v_pos int;
begin
  if v_uid is null then return jsonb_build_object('error', 'login'); end if;
  if coalesce(public.app_role(), '') not in ('learner', 'admin') then return jsonb_build_object('error', 'need_google'); end if;   -- 인강은 구글 계정으로만(11-30)
  select l.id, l.course_id, l.title, l.provider, l.video_ref, l.preview, c.published into v_l
    from public.lecture_lessons l join public.lecture_courses c on c.id = l.course_id where l.id = p_lesson;
  if not found then return jsonb_build_object('error', 'none'); end if;
  if not (public.is_admin() or (v_l.published and (v_l.preview or public.lecture_enrolled(v_l.course_id)))) then
    return jsonb_build_object('error', 'locked');
  end if;
  if not public.is_admin() then
    select * into v_s from public.lecture_sessions where member_id = v_uid;
    if found and v_s.device_id <> p_device and v_s.last_seen > now() - interval '90 seconds' and not p_force then
      return jsonb_build_object('error', 'other_device');
    end if;
    insert into public.lecture_sessions (member_id, device_id, lesson_id, last_seen)
      values (v_uid, left(coalesce(p_device, ''), 64), p_lesson, now())
      on conflict (member_id) do update set device_id = excluded.device_id, lesson_id = excluded.lesson_id, last_seen = now();
  end if;
  select position into v_pos from public.lecture_progress where member_id = v_uid and lesson_id = p_lesson;
  return jsonb_build_object('provider', v_l.provider, 'ref', v_l.video_ref, 'pos', coalesce(v_pos, 0), 'title', v_l.title);
end $$;

-- 보는 중 확인(20초마다): 다른 기기가 넘겨받았으면 'kicked' · 진도(위치·본 비율) 저장
create or replace function public.lecture_beat(p_lesson bigint, p_device text, p_pos int, p_pct int)
returns text language plpgsql volatile security definer set search_path = '' as $$
declare v_uid uuid := public.user_id(); v_s record;
begin
  if v_uid is null then return 'login'; end if;
  if not exists (select 1 from public.lecture_lessons where id = p_lesson) then return 'none'; end if;
  if not public.is_admin() then
    select * into v_s from public.lecture_sessions where member_id = v_uid;
    if found and v_s.device_id <> p_device then return 'kicked'; end if;
    update public.lecture_sessions set last_seen = now(), lesson_id = p_lesson where member_id = v_uid;
  end if;
  insert into public.lecture_progress (member_id, lesson_id, position, watched_pct, updated_at)
    values (v_uid, p_lesson, greatest(0, coalesce(p_pos, 0)), least(100, greatest(0, coalesce(p_pct, 0))), now())
    on conflict (member_id, lesson_id) do update
      set position = excluded.position, watched_pct = greatest(public.lecture_progress.watched_pct, excluded.watched_pct), updated_at = now();
  return 'ok';
end $$;

-- 수강 신청(수동 결제): 'ok' | 'enrolled' | 'pending' | 'none'
create or replace function public.lecture_request(p_course bigint)
returns text language plpgsql volatile security definer set search_path = '' as $$
declare v_uid uuid := public.user_id(); v_price int;
begin
  if v_uid is null then return 'none'; end if;
  if coalesce(public.app_role(), '') <> 'learner' then return 'need_google'; end if;   -- 인강은 구글 계정으로만(11-30)
  select price into v_price from public.lecture_courses where id = p_course and published;
  if not found then return 'none'; end if;
  if public.lecture_enrolled(p_course) then return 'enrolled'; end if;
  if exists (select 1 from public.lecture_orders where member_id = v_uid and course_id = p_course and status in ('requested', 'paid')) then return 'pending'; end if;
  insert into public.lecture_orders (member_id, course_id, amount) values (v_uid, p_course, v_price);
  return 'ok';
end $$;

-- 관리자: 수강권 주기·연장(입금 확인 뒤) — 이미 있으면 남은 기간 뒤로 p_days 더함
create or replace function public.lecture_grant(p_member uuid, p_course bigint, p_days int, p_order bigint default null)
returns text language plpgsql volatile security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'admin only' using errcode = '42501'; end if;
  insert into public.lecture_enrollments (member_id, course_id, starts_at, ends_at, status, source)
    values (p_member, p_course, now(), now() + make_interval(days => p_days), 'active', case when p_order is null then 'manual' else 'order' end)
    on conflict (member_id, course_id) do update
      set ends_at = (case when public.lecture_enrollments.status = 'active' then greatest(public.lecture_enrollments.ends_at, now()) else now() end) + make_interval(days => p_days),
          starts_at = case when public.lecture_enrollments.status = 'active' then public.lecture_enrollments.starts_at else now() end,
          status = 'active';
  if p_order is not null then
    update public.lecture_orders set status = 'approved', updated_at = now() where id = p_order;
  end if;
  return 'ok';
end $$;

grant execute on function public.lecture_enrolled(bigint), public.lecture_catalog(), public.lecture_lessons_of(bigint),
  public.lecture_play(bigint, text, boolean), public.lecture_beat(bigint, text, int, int), public.lecture_request(bigint),
  public.lecture_grant(uuid, bigint, int, bigint) to authenticated;
