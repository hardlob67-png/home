-- 조교 직전 보충 근무 신청(2026-11-29) — ta-shift.html 이 쓰는 표·함수
-- 표는 RLS 로 직접 접근을 막고, 익명은 아래 두 함수로만 읽기·신청한다.
-- 취소·정리는 Supabase 대시보드(Table Editor → ta_shift_signups)에서 관리자가 한다.

create table if not exists public.ta_shift_slots (
  code  text primary key,
  label text not null,
  cap   int  not null check (cap > 0),
  sort  int  not null
);

create table if not exists public.ta_shift_signups (
  id         bigserial primary key,
  slot       text not null references public.ta_shift_slots(code) on delete cascade,
  name       text not null check (char_length(name) between 1 and 20),
  created_at timestamptz not null default now(),
  unique (slot, name)
);

alter table public.ta_shift_slots   enable row level security;
alter table public.ta_shift_signups enable row level security;
revoke all on public.ta_shift_slots, public.ta_shift_signups from anon, authenticated;

insert into public.ta_shift_slots (code, label, cap, sort) values
  ('1207a', '12/7(월) 13:00~17:00', 2, 1),
  ('1207b', '12/7(월) 17:00~20:00', 2, 2),
  ('1209a', '12/9(수) 13:00~17:00', 2, 3)
on conflict (code) do update set label = excluded.label, cap = excluded.cap, sort = excluded.sort;

-- 타임별 정원·신청자 이름(신청 순)
create or replace function public.ta_shift_status()
returns table (code text, label text, cap int, names text[])
language sql stable security definer set search_path = '' as $$
  select s.code, s.label, s.cap,
         coalesce(array_agg(g.name order by g.created_at, g.id) filter (where g.id is not null), '{}')
  from public.ta_shift_slots s
  left join public.ta_shift_signups g on g.slot = s.code
  group by s.code, s.label, s.cap, s.sort
  order by s.sort
$$;

-- 신청: 'ok' | 'full' | 'dup' | 'bad_name' | 'no_slot'
create or replace function public.ta_shift_apply(p_slot text, p_name text)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_cap  int;
  v_cnt  int;
  v_name text := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g');
begin
  if char_length(v_name) < 1 or char_length(v_name) > 20 then
    return 'bad_name';
  end if;
  -- 같은 타임 동시 신청을 한 줄로 세운다(정원 초과 방지)
  select cap into v_cap from public.ta_shift_slots where code = p_slot for update;
  if not found then
    return 'no_slot';
  end if;
  if exists (select 1 from public.ta_shift_signups where slot = p_slot and name = v_name) then
    return 'dup';
  end if;
  select count(*) into v_cnt from public.ta_shift_signups where slot = p_slot;
  if v_cnt >= v_cap then
    return 'full';
  end if;
  insert into public.ta_shift_signups (slot, name) values (p_slot, v_name);
  return 'ok';
end
$$;

revoke all on function public.ta_shift_status()           from public;
revoke all on function public.ta_shift_apply(text, text)  from public;
grant execute on function public.ta_shift_status()          to anon, authenticated;
grant execute on function public.ta_shift_apply(text, text) to anon, authenticated;
