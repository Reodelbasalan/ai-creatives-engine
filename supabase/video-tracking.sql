-- Client video tracking. Run once in Supabase > SQL Editor. Safe to run again.
-- The table is closed to the public. Clients only reach get_video_tracking(token),
-- which returns the few fields the tracking page shows, for one link at a time.

do $$
declare id_type text; sale_type text;
begin
  -- project_id and sale_id take whatever type projects.id and sales_orders.id already have
  select format_type(atttypid, atttypmod) into id_type
    from pg_attribute where attrelid = 'public.projects'::regclass and attname = 'id';
  select format_type(atttypid, atttypmod) into sale_type
    from pg_attribute where attrelid = 'public.sales_orders'::regclass and attname = 'id';

  execute format($f$
    create table if not exists public.video_tracking (
      id           uuid primary key default gen_random_uuid(),
      project_id   %s unique references public.projects(id) on delete cascade,
      sale_id      %s unique references public.sales_orders(id) on delete cascade, -- made from Sales & Expenses
      client_name  text check (char_length(client_name) <= 200),
      assigned_to  uuid,
      token        text not null unique default replace(gen_random_uuid()::text, '-', ''),
      stage        text not null default 'received'
                   check (stage in ('received','production','editing','review','delivered')),
      revision     int  not null default 0 check (revision >= 0),
      title        text check (char_length(title) <= 120),
      note         text check (char_length(note) <= 500),
      eta          date,
      video_url    text check (video_url ~* '^https?://' and char_length(video_url) <= 1000),
      videos_total int  not null default 1 check (videos_total between 1 and 500),
      videos_done  int  not null default 0 check (videos_done >= 0 and videos_done <= videos_total),
      accent       text not null default '#ffc527' check (accent ~ '^#[0-9a-f]{6}$'),
      design       text not null default 'story' check (design in ('story','map','factory')),
      look         text not null default 'dark' check (look in ('dark','light')),
      lang         text not null default 'en' check (lang in ('en','tl')),
      history      jsonb not null default '[]'::jsonb,
      updated_by   uuid,
      created_at   timestamptz not null default now(),
      updated_at   timestamptz not null default now(),
      check (project_id is not null or client_name is not null)
    )$f$, id_type, sale_type);
end $$;

-- Every move is time-stamped here, so the app cannot forget to log it.
create or replace function public.video_tracking_stamp() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  if tg_op = 'INSERT' then
    new.history := jsonb_build_array(jsonb_build_object('stage', new.stage, 'revision', new.revision, 'at', now()));
  else
    new.token := old.token;
    new.history := old.history;
    if new.stage is distinct from old.stage or new.revision is distinct from old.revision then
      new.history := old.history || jsonb_build_object('stage', new.stage, 'revision', new.revision, 'at', now());
    end if;
  end if;
  return new;
end $$;

drop trigger if exists video_tracking_stamp on public.video_tracking;
create trigger video_tracking_stamp before insert or update on public.video_tracking
  for each row execute function public.video_tracking_stamp();

-- Team = has a profile that is not a client account.
create or replace function public.is_tracking_team() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and coalesce(role::text, 'editor') <> 'client'
  )
$$;

alter table public.video_tracking enable row level security;
revoke all on public.video_tracking from anon, authenticated;
grant select, insert, update, delete on public.video_tracking to authenticated;

drop policy if exists "team manages tracking" on public.video_tracking;
create policy "team manages tracking" on public.video_tracking
  for all to authenticated
  using ((select public.is_tracking_team())) with check ((select public.is_tracking_team()));

-- The only door for clients.
create or replace function public.get_video_tracking(p_token text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'client', coalesce(p.client_name, t.client_name), 'title', t.title, 'stage', t.stage, 'revision', t.revision,
    'note', t.note, 'eta', t.eta,
    'video_url', case when t.stage in ('review','delivered') then t.video_url end,
    'videos_total', t.videos_total, 'videos_done', t.videos_done,
    'accent', t.accent, 'design', t.design, 'look', t.look, 'lang', t.lang,
    'history', t.history, 'updated_at', t.updated_at)
  from public.video_tracking t left join public.projects p on p.id = t.project_id
  where t.token = p_token
$$;

revoke all on function public.is_tracking_team() from public, anon;
grant execute on function public.is_tracking_team() to authenticated;
revoke all on function public.get_video_tracking(text) from public;
grant execute on function public.get_video_tracking(text) to anon, authenticated;

notify pgrst, 'reload schema';
