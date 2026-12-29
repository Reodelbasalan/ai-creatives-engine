-- Client video tracking. Run once in Supabase > SQL Editor. Safe to run again.
-- The table is closed to the public. Clients only reach get_video_tracking(token),
-- which returns the few fields the tracking page shows, for one link at a time.
-- Also here: what a sale passes on to the tracker, the freebies row and the invoice.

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

-- One input: the sale also carries its kind, rush and invoice number, the tracker knows
-- if it is rush, and the image creator's freebies row knows which sale it belongs to.
alter table public.sales_orders
  add column if not exists order_types text[],                       -- null = saved before this existed
  add column if not exists rush boolean not null default false,
  add column if not exists invoice_no int unique,                    -- only sales where Generate was pressed
  add column if not exists invoiced_at timestamptz;
alter table public.sales_orders drop constraint if exists sales_orders_order_types_ok;
alter table public.sales_orders add constraint sales_orders_order_types_ok
  check (order_types is null or (cardinality(order_types) > 0 and order_types <@ array['Video','Image','Website']));
alter table public.video_tracking add column if not exists rush boolean not null default false;

do $$
declare sale_type text;
begin
  select format_type(atttypid, atttypmod) into sale_type
    from pg_attribute where attrelid = 'public.sales_orders'::regclass and attname = 'id';
  execute format('alter table public.creatives_upload
    add column if not exists sale_id %s unique references public.sales_orders(id) on delete cascade,
    add column if not exists details text check (char_length(details) <= 500),
    add column if not exists rush boolean not null default false', sale_type);
end $$;

-- Invoice numbers: 1, 2, 3 in the order Generate was pressed. The counter is kept apart from the
-- sales, so deleting a sale never frees its number for someone else.
create table if not exists public.invoice_counter (
  id int primary key default 1 check (id = 1),
  last_no int not null default 0
);
insert into public.invoice_counter default values on conflict do nothing;
alter table public.invoice_counter enable row level security;
revoke all on public.invoice_counter from anon, authenticated;

create or replace function public.give_invoice_no(p_sale text) returns int
language plpgsql security definer set search_path = '' as $$
declare n int; last int;
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and role::text = 'admin') then
    raise exception 'Admin only' using errcode = '42501';
  end if;
  select last_no into last from public.invoice_counter where id = 1 for update; -- one at a time
  select invoice_no into n from public.sales_orders where id::text = p_sale;
  if not found then raise exception 'Sale not found'; end if;
  if n is not null then return n; end if; -- opened again: same number
  n := last + 1;
  update public.invoice_counter set last_no = n where id = 1;
  update public.sales_orders set invoice_no = n, invoiced_at = now() where id::text = p_sale;
  return n;
end $$;

-- The only door for clients. The editor is a name only, never an email or an id.
-- Freebies appear only once they are done and have a link.
create or replace function public.get_video_tracking(p_token text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'client', coalesce(p.client_name, t.client_name), 'title', t.title, 'stage', t.stage, 'revision', t.revision,
    'note', t.note, 'eta', t.eta,
    'video_url', case when t.stage in ('review','delivered') then t.video_url end,
    'videos_total', t.videos_total, 'videos_done', t.videos_done,
    'editor', (select nullif(trim(e.name), '') from public.profiles e
               where e.id = coalesce(t.assigned_to, p.assigned_to) and position('@' in e.name) = 0),
    'freebies', (select coalesce(jsonb_agg(jsonb_build_object('count', f.freebies_count, 'url', f.file_link) order by f.created_at), '[]'::jsonb)
                 from public.creatives_upload f
                 where f.is_freebies and f.status::text in ('Done','Published') and f.file_link ~* '^https?://'
                   and (f.sale_id = t.sale_id or f.project_id = t.project_id)),
    'accent', t.accent, 'design', t.design, 'look', t.look, 'lang', t.lang,
    'history', t.history, 'updated_at', t.updated_at)
  from public.video_tracking t left join public.projects p on p.id = t.project_id
  where t.token = p_token
$$;

revoke all on function public.give_invoice_no(text) from public, anon;
grant execute on function public.give_invoice_no(text) to authenticated;
revoke all on function public.is_tracking_team() from public, anon;
grant execute on function public.is_tracking_team() to authenticated;
revoke all on function public.get_video_tracking(text) from public;
grant execute on function public.get_video_tracking(text) to anon, authenticated;

notify pgrst, 'reload schema';
