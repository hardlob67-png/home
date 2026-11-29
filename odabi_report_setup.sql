-- 오다비 성적표 연결(2026-11-30, 사용자 «오다비 연결로 일단 바꿔두자») — dashboard.html «성적표» 가 쓴다.
-- 홈페이지 반 classes.odabi_class_id = 오다비 반 번호, 학생 members.odabi_legacy_id = 오다비 성적표 고유번호(학생마다 하나).
-- 성적표 주소 = https://www.odabi.net/class/<오다비 반 번호>/<고유번호>/report (오다비 로그인 없이 열림).
-- 값 채우기는 sync_odabi 의 오다비 명단(이름+보호자번호로 짝)으로 — 학기마다 오다비 반이 바뀌면 다시 채운다.

alter table public.classes add column if not exists odabi_class_id integer;
alter table public.members add column if not exists odabi_legacy_id text;

-- 로그인한 학생 본인의 오다비 성적표 주소(소속 반마다 하나). 다른 학생 주소는 돌려주지 않는다.
create or replace function public.my_odabi_reports()
returns table (class_name text, url text)
language sql stable security definer set search_path = '' as $$
  select c.name, 'https://www.odabi.net/class/' || c.odabi_class_id || '/' || m.odabi_legacy_id || '/report'
  from public.members m
  join public.class_members cm on cm.member_id = m.id
  join public.classes c on c.id = cm.class_id
  where m.id = public.user_id()
    and m.odabi_legacy_id is not null and c.odabi_class_id is not null
  order by c.name
$$;
revoke all on function public.my_odabi_reports() from public, anon;
grant execute on function public.my_odabi_reports() to authenticated;
