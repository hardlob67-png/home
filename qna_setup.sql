-- 질의응답 게시판(2026-11-29) — qna.html(학생)·qna-admin.html(답변) 이 쓰는 표·함수·사진 저장 공간
-- Supabase SQL Editor 에서 한 번 실행(다시 실행해도 안전).
--
-- 공개 범위: 같은 반 학생끼리 질문·답변을 본다. 글쓴이는 보이지 않는다(«내 질문» 표시만).
--   → 학생은 표를 직접 읽지 못하고 qna_list() 로만 읽는다(이름·작성자 id 가 응답에 아예 없음).
-- 관리자(app_role = 'admin')만 표를 직접 읽고 답변을 쓴다.

create table if not exists public.qna_posts (
  id          bigserial primary key,
  class_id    uuid not null references public.classes(id) on delete cascade,
  author_id   uuid not null references public.members(id) on delete cascade,
  body        text not null check (char_length(body) between 2 and 2000),
  image_path  text,
  created_at  timestamptz not null default now(),
  answer      text,
  answered_at timestamptz,
  status      text not null default 'open' check (status in ('open', 'answered', 'declined'))
);
-- 선생님 확인(11-29 추가): 답변은 «메타봇 답변», 선생님이 확인하면 시각이 찍힌다. 관리자만 바꾼다(아래 qna_admin_all).
alter table public.qna_posts add column if not exists checked_at timestamptz;
create index if not exists qna_posts_class_created on public.qna_posts (class_id, created_at desc);
create index if not exists qna_posts_status on public.qna_posts (status, created_at);

alter table public.qna_posts enable row level security;
drop policy if exists "qna_admin_all" on public.qna_posts;
create policy "qna_admin_all" on public.qna_posts for all
  using (public.is_admin()) with check (public.is_admin());
-- 학생용 정책은 일부러 없다 — 학생은 아래 함수로만 읽고 쓴다.

-- 내가 속한 반인가
create or replace function public.qna_in_class(p_class uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.class_members
                 where class_id = p_class and member_id = public.user_id())
$$;

-- 저장 공간 규칙용(폴더 이름 = 문자열) — uuid 로 바꾸다 다른 버킷 경로에서 오류 나지 않게 문자열로 비교
create or replace function public.qna_in_class_txt(p_class text)
returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.class_members
                 where class_id::text = p_class and member_id = public.user_id())
$$;

-- 반 질문 목록(최신순 200개) — 작성자 정보 없음, mine 만
-- 돌려주는 칸이 바뀌면 create or replace 가 안 되므로 지우고 다시 만든다(권한은 아래 grant 가 다시 준다)
drop function if exists public.qna_list(uuid);
create function public.qna_list(p_class uuid)
returns table (id bigint, body text, image_path text, created_at timestamptz,
               answer text, answered_at timestamptz, checked_at timestamptz, status text, mine boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (public.is_admin() or public.qna_in_class(p_class)) then
    raise exception 'not a member' using errcode = '42501';
  end if;
  return query
    select q.id, q.body, q.image_path, q.created_at, q.answer, q.answered_at, q.checked_at, q.status,
           (q.author_id = public.user_id())
    from public.qna_posts q
    where q.class_id = p_class
    order by q.created_at desc
    limit 200;
end
$$;

-- 질문 올리기: 'ok' | 'not_member' | 'bad_body' | 'bad_image' | 'too_many'
create or replace function public.qna_post(p_class uuid, p_body text, p_image text default null)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_uid  uuid := public.user_id();
  v_body text := btrim(coalesce(p_body, ''));
  v_img  text := nullif(btrim(coalesce(p_image, '')), '');
begin
  if v_uid is null or not public.qna_in_class(p_class) then
    return 'not_member';
  end if;
  if char_length(v_body) < 2 or char_length(v_body) > 2000 then
    return 'bad_body';
  end if;
  -- 사진은 «반/본인/파일» 경로만(남의 사진 경로를 끼워 넣지 못하게)
  if v_img is not null and v_img not like (p_class::text || '/' || v_uid::text || '/%') then
    return 'bad_image';
  end if;
  if (select count(*) from public.qna_posts
      where author_id = v_uid and created_at > now() - interval '1 day') >= 10 then
    return 'too_many';
  end if;
  insert into public.qna_posts (class_id, author_id, body, image_path)
  values (p_class, v_uid, v_body, v_img);
  return 'ok';
end
$$;

-- 내 질문 지우기(답변 전만): 'ok' | 'no' — 지운 질문의 사진 경로를 돌려준다(사진은 화면이 지움)
create or replace function public.qna_delete(p_id bigint)
returns text
language plpgsql security definer set search_path = '' as $$
declare v_img text;
begin
  delete from public.qna_posts
  where id = p_id and author_id = public.user_id() and status = 'open'
  returning coalesce(image_path, '') into v_img;
  if not found then
    return 'no';
  end if;
  return 'ok:' || v_img;
end
$$;

revoke all on function public.qna_in_class(uuid), public.qna_in_class_txt(text), public.qna_list(uuid),
              public.qna_post(uuid, text, text), public.qna_delete(bigint) from public, anon;
grant execute on function public.qna_in_class(uuid), public.qna_in_class_txt(text), public.qna_list(uuid),
              public.qna_post(uuid, text, text), public.qna_delete(bigint) to authenticated;

-- ============================================================
--  사진 저장 공간 qna-images (비공개, 1장 2MB 이하, 이미지 형식만)
--  경로 = <반 id>/<학생 id>/<시각>.jpg
-- ============================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('qna-images', 'qna-images', false, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
                               allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "qna_img_insert_own" on storage.objects;
create policy "qna_img_insert_own" on storage.objects for insert
  with check (bucket_id = 'qna-images'
              and (storage.foldername(name))[2] = public.user_id()::text
              and public.qna_in_class_txt((storage.foldername(name))[1]));

drop policy if exists "qna_img_select_class" on storage.objects;
create policy "qna_img_select_class" on storage.objects for select
  using (bucket_id = 'qna-images'
         and (public.is_admin() or public.qna_in_class_txt((storage.foldername(name))[1])));

drop policy if exists "qna_img_delete_own" on storage.objects;
create policy "qna_img_delete_own" on storage.objects for delete
  using (bucket_id = 'qna-images'
         and (public.is_admin() or (storage.foldername(name))[2] = public.user_id()::text));
