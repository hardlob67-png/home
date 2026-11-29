-- 보강 영상(2026-11-30, 사용자 «덮개 방식 · 내가 체크») — makeup.html(학생 보기)·makeup-admin.html(관리자 등록·학생 체크)·dashboard.html 카드
-- 유튜브 일부공개 영상을 지정한 학생에게만 보여 준다. 학생은 영상 번호(youtube_id)를 목록에서 받지 못하고,
-- 재생 누를 때 makeup_video_play() 가 지정된 학생에게만 돌려준다. 화면은 투명 덮개 + 자체 조작 버튼(유튜브 공유·링크 버튼 못 누름).
-- Supabase SQL Editor 에서 한 번 실행(다시 실행해도 안전).

create table if not exists public.makeup_videos (
  id          bigserial primary key,
  title       text not null check (char_length(title) between 1 and 200),
  youtube_id  text not null check (youtube_id ~ '^[A-Za-z0-9_-]{6,20}$'),
  note        text,
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);

create table if not exists public.makeup_video_access (
  video_id    bigint not null references public.makeup_videos(id) on delete cascade,
  member_id   uuid   not null references public.members(id) on delete cascade,
  granted_at  timestamptz not null default now(),
  last_viewed_at timestamptz,
  view_count  integer not null default 0,
  primary key (video_id, member_id)
);

alter table public.makeup_videos enable row level security;
alter table public.makeup_video_access enable row level security;
drop policy if exists "makeup_videos_admin" on public.makeup_videos;
create policy "makeup_videos_admin" on public.makeup_videos for all using (public.is_admin()) with check (public.is_admin());
drop policy if exists "makeup_access_admin" on public.makeup_video_access;
create policy "makeup_access_admin" on public.makeup_video_access for all using (public.is_admin()) with check (public.is_admin());
-- 학생용 정책은 일부러 없다 — 학생은 아래 함수로만 읽는다.

-- 내 보강 영상 목록(영상 번호 없음). 관리자는 전부(미리보기, 11-30)
-- 11-30: 목록에 본 비율(watched_pct)도 — 돌려주는 칸이 바뀌어 지우고 다시 만듦(아래 progress 칸은 이 파일 뒤쪽 alter 로 생김 → 처음 실행이면 그 alter 를 먼저)
alter table public.makeup_video_access add column if not exists watched_pct integer not null default 0;
drop function if exists public.my_makeup_videos();
create function public.my_makeup_videos()
returns table (id bigint, title text, note text, created_at timestamptz, last_viewed_at timestamptz, watched_pct integer)
language sql stable security definer set search_path = '' as $$
  select v.id, v.title, v.note, v.created_at, a.last_viewed_at, a.watched_pct
  from public.makeup_video_access a
  join public.makeup_videos v on v.id = a.video_id
  where a.member_id = public.user_id() and v.active and not public.is_admin()
  union all
  select v.id, v.title, v.note, v.created_at, null::timestamptz, null::integer
  from public.makeup_videos v where public.is_admin()
  order by created_at desc
$$;

-- 재생: 지정된 학생이면 영상 번호를 돌려주고 본 기록을 남긴다, 아니면 null. 관리자는 기록 없이 미리보기
create or replace function public.makeup_video_play(p_id bigint)
returns text
language plpgsql security definer set search_path = '' as $$
declare v_yt text;
begin
  if public.is_admin() then
    select youtube_id into v_yt from public.makeup_videos where id = p_id;
    return v_yt;
  end if;
  select v.youtube_id into v_yt
  from public.makeup_video_access a
  join public.makeup_videos v on v.id = a.video_id
  where a.member_id = public.user_id() and a.video_id = p_id and v.active;
  if v_yt is null then return null; end if;
  update public.makeup_video_access set last_viewed_at = now(), view_count = view_count + 1
   where video_id = p_id and member_id = public.user_id();
  return v_yt;
end
$$;

-- 본 비율(11-30 사용자 «봤는지 체크»): 실제로 재생된 10초 구간 / 전체 — 앞으로 건너뛴 부분은 안 셈. 큰 값만 남긴다.
alter table public.makeup_video_access add column if not exists watched_pct integer not null default 0;
create or replace function public.makeup_video_progress(p_id bigint, p_pct integer)
returns void
language sql security definer set search_path = '' as $$
  update public.makeup_video_access
     set watched_pct = greatest(watched_pct, least(100, greatest(0, coalesce(p_pct, 0)))), last_viewed_at = now()
   where video_id = p_id and member_id = public.user_id()
$$;

revoke all on function public.my_makeup_videos(), public.makeup_video_play(bigint), public.makeup_video_progress(bigint, integer) from public, anon;
grant execute on function public.my_makeup_videos(), public.makeup_video_play(bigint), public.makeup_video_progress(bigint, integer) to authenticated;
