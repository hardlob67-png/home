-- 학생 본인 비밀번호(2026-11-30) — dashboard.html «비밀번호 바꾸기» · admin.html «비밀번호 초기화» · auth_login 이 쓴다.
-- Supabase SQL Editor 에서 한 번 실행(다시 실행해도 안전).
--
-- 규칙(사용자 결정 11-30):
--   · 비밀번호는 bcrypt 해시(pw_hash)로만 저장 — 관리자도 원문을 볼 수 없다.
--   · 학생이 비밀번호를 정하면(pw_hash 있음) 그 비밀번호로만 로그인. 보호자번호·수험번호 로그인은 막힌다.
--   · 아직 안 정한 학생(pw_hash 없음)은 지금처럼 이름 + 보호자번호 또는 수험번호.
--   · 잊어버리면 관리자가 «비밀번호 초기화» → pw_hash 를 지워 다시 보호자번호로 들어가게 한다.
--   · 하이픈(-)은 로그인 화면이 지우므로 정할 때도 지운다(같은 규칙).

create extension if not exists pgcrypto with schema extensions;

alter table public.members add column if not exists pw_hash text;
alter table public.members add column if not exists pw_changed_at timestamptz;

-- 로그인 확인: auth_login Edge Function(service_role)만 부른다. p_raw = 로그인 화면이 보낸 값(하이픈 뺀 것).
create or replace function public.member_login(p_name text, p_raw text)
returns table (id uuid, name text, phone text, student_phone text, role text)
language sql stable security definer set search_path = '' as $$
  with c as (
    select replace(btrim(coalesce(p_raw, '')), '-', '') as raw,
           regexp_replace(coalesce(p_raw, ''), '[^0-9a-zA-Z]', '', 'g') as cred
  )
  select m.id, m.name, m.phone, m.student_phone, m.role
  from public.members m, c
  -- 이름: 글자 그대로 같거나, 이름 끝 접미((*)·영문·숫자)를 뗀 것이 같으면 통과(11-30 — 학생은 이름만 친다. 번호·비밀번호가 따로 맞아야 함)
  where (m.name = btrim(p_name) or regexp_replace(m.name, '(\(\*\)|[A-Za-z]+|[0-9]+)$', '') = btrim(p_name)) and c.raw <> ''
    and case when m.pw_hash is not null
             then m.pw_hash = extensions.crypt(c.raw, m.pw_hash)
             else c.cred <> '' and (m.phone = c.cred or m.password = c.cred)
        end
  limit 1
$$;
revoke all on function public.member_login(text, text) from public, anon, authenticated;
grant execute on function public.member_login(text, text) to service_role;

-- 학생 본인 비밀번호 바꾸기: 'ok' | 'bad_current' | 'bad_new' | 'not_student'
create or replace function public.change_my_password(p_current text, p_new text)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  m     record;
  v_cur text := replace(btrim(coalesce(p_current, '')), '-', '');
  v_new text := replace(btrim(coalesce(p_new, '')), '-', '');
  v_c   text := regexp_replace(coalesce(p_current, ''), '[^0-9a-zA-Z]', '', 'g');
begin
  select * into m from public.members where id = public.user_id();
  if not found or coalesce(m.role, 'user') <> 'user' then
    return 'not_student';
  end if;
  if m.pw_hash is not null then
    if v_cur = '' or m.pw_hash <> extensions.crypt(v_cur, m.pw_hash) then return 'bad_current'; end if;
  else
    if v_c = '' or not (m.phone = v_c or coalesce(m.password, '') = v_c) then return 'bad_current'; end if;
  end if;
  if char_length(v_new) < 6 or char_length(v_new) > 64 then
    return 'bad_new';
  end if;
  update public.members
     set pw_hash = extensions.crypt(v_new, extensions.gen_salt('bf')), pw_changed_at = now()
   where id = m.id;
  return 'ok';
end
$$;
revoke all on function public.change_my_password(text, text) from public, anon;
grant execute on function public.change_my_password(text, text) to authenticated;

-- 관리자: 학생 비밀번호 초기화(다시 보호자번호·수험번호로 로그인) — 'ok' | 'no_member'
create or replace function public.admin_reset_password(p_member uuid)
returns text
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  update public.members set pw_hash = null, pw_changed_at = null where id = p_member;
  if not found then return 'no_member'; end if;
  return 'ok';
end
$$;
revoke all on function public.admin_reset_password(uuid) from public, anon;
grant execute on function public.admin_reset_password(uuid) to authenticated;
