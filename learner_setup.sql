-- 외부 수강생(인강만) 가입 — 구글(나중에 카카오) 로그인 전용(2026-11-30 사용자 «외부 수강생 회원가입도»)
-- Supabase SQL Editor 에서 한 번 실행(다시 실행해도 안전).
--
-- 외부 수강생 = members.role 'learner'. 구글 로그인(Supabase Auth) → 엣지 함수 auth_oauth 가 이 표의 줄과 이어
--   우리 토큰(app_role = learner)을 발급. 비밀번호는 우리가 갖지 않는다.
-- 학원 자료(퀴즈·리더보드·시험 문항·공지 등 «로그인한 학원 회원» 규칙)는 learner 에게 안 보이게: is_authenticated() 에서 제외.
-- 이름+번호 로그인(member_login)으로는 learner 계정에 못 들어오게 함(이름·번호만 아는 사람이 남의 계정에 들어오는 길 차단).

alter table public.members add column if not exists auth_uid uuid unique;
alter table public.members add column if not exists email text;
alter table public.members add column if not exists provider text;
alter table public.members add column if not exists agreed_at timestamptz;   -- 개인정보 수집·이용 동의 시각

create or replace function public.is_authenticated() returns boolean
  language sql stable security definer set search_path = public, auth as $$
    select nullif(current_setting('request.jwt.claims', true)::jsonb->>'sub', '') is not null
       and coalesce(current_setting('request.jwt.claims', true)::jsonb->>'app_role', '') <> 'learner'
  $$;

create or replace function public.member_login(p_name text, p_raw text)
returns table (id uuid, name text, phone text, student_phone text, role text)
language sql stable security definer set search_path = '' as $$
  with c as (
    select replace(btrim(coalesce(p_raw, '')), '-', '') as raw,
           regexp_replace(coalesce(p_raw, ''), '[^0-9a-zA-Z]', '', 'g') as cred
  )
  select m.id, m.name, m.phone, m.student_phone, m.role
  from public.members m, c
  where (m.name = btrim(p_name) or regexp_replace(m.name, '(\(\*\)|[A-Za-z]+|[0-9]+)$', '') = btrim(p_name)) and c.raw <> ''
    and coalesce(m.role, 'user') <> 'learner'   -- 외부 수강생은 구글 로그인으로만(11-30)
    and case when m.pw_hash is not null
             then m.pw_hash = extensions.crypt(c.raw, m.pw_hash)
             else c.cred <> '' and (m.phone = c.cred or m.password = c.cred)
        end
  limit 1
$$;
revoke all on function public.member_login(text, text) from public, anon, authenticated;
grant execute on function public.member_login(text, text) to service_role;

-- 인강은 학원생도 구글 계정으로만(11-30 사용자) — 인강 계정의 실제 연락처(members.phone 은 «g_구글id»)
alter table public.members add column if not exists contact_phone text;
