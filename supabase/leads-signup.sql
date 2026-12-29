-- Leads Sign Up. Run once in Supabase > SQL Editor. Safe to run again.
-- The landing page form can only ADD a lead, through submit_lead(). It can never read one.
-- Admins and callers see the list. qualify_lead() makes the Call Tracker entry, once per lead.

do $$
declare call_type text;
begin
  -- call_log_id takes whatever type call_logs.id already has
  select format_type(atttypid, atttypmod) into call_type
    from pg_attribute where attrelid = 'public.call_logs'::regclass and attname = 'id';

  execute format($f$
    create table if not exists public.leads_signup (
      id           uuid primary key default gen_random_uuid(),
      name         text not null check (char_length(name) between 1 and 80),
      business     text not null default '' check (char_length(business) <= 100),
      contact      text not null check (contact ~ '^[+]?[0-9]{10,15}$'),
      offer        text not null default '' check (char_length(offer) <= 60),
      call_time    text not null default '' check (char_length(call_time) <= 40),
      source       text not null default '' check (char_length(source) <= 60),
      status       text not null default 'new' check (status in ('new','qualified','not_qualified')),
      call_log_id  %s unique references public.call_logs(id) on delete set null,
      handled_by   uuid,
      handled_at   timestamptz,
      created_at   timestamptz not null default now()
    )$f$, call_type);
end $$;

create index if not exists leads_signup_created_at on public.leads_signup (created_at desc);

create or replace function public.can_see_leads() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles where id = auth.uid() and role::text in ('admin','caller')
  )
$$;

alter table public.leads_signup enable row level security;
revoke all on public.leads_signup from anon, authenticated;
-- No insert or update here: both go through the functions below.
grant select, delete on public.leads_signup to authenticated;

drop policy if exists "admins and callers read leads" on public.leads_signup;
create policy "admins and callers read leads" on public.leads_signup
  for select to authenticated using ((select public.can_see_leads()));

drop policy if exists "admins delete leads" on public.leads_signup;
create policy "admins delete leads" on public.leads_signup
  for delete to authenticated
  using (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role::text = 'admin'));

-- The only door for the public form. Answers true or false, nothing else.
-- p_id is made by the page, so a retry of the same form never makes a second lead.
create or replace function public.submit_lead(
  p_id uuid, p_name text, p_business text, p_contact text,
  p_offer text default '', p_time text default '', p_source text default '', p_website text default ''
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_name    text := left(trim(coalesce(p_name, '')), 80);
  v_contact text := regexp_replace(coalesce(p_contact, ''), '[^0-9+]', '', 'g');
  v_offer   text := left(trim(coalesce(p_offer, '')), 60);
begin
  if coalesce(p_website, '') <> '' then return true; end if;  -- a bot filled the hidden field
  if p_id is null or v_name = '' or v_contact !~ '^[+]?[0-9]{10,15}$' then return false; end if;

  perform pg_advisory_xact_lock(hashtext('leads_signup'));
  -- same person pressing send twice
  if exists (select 1 from public.leads_signup
             where contact = v_contact and offer = v_offer and created_at > now() - interval '10 minutes') then
    return true;
  end if;
  -- a flood of made-up entries stops here; the Google Sheet still has every entry
  if (select count(*) from public.leads_signup where created_at > now() - interval '10 minutes') >= 60 then
    return false;
  end if;

  insert into public.leads_signup (id, name, business, contact, offer, call_time, source)
  values (p_id, v_name, left(trim(coalesce(p_business, '')), 100), v_contact, v_offer,
          left(trim(coalesce(p_time, '')), 40), left(trim(coalesce(p_source, '')), 60))
  on conflict (id) do nothing;
  return true;
end $$;

-- Qualified: one Call Tracker entry with the lead's details. Pressing it again returns the same entry.
-- An admin may give the call to someone else on the team; a caller always gets their own.
create or replace function public.qualify_lead(p_id uuid, p_agent uuid default null) returns text
language plpgsql security definer set search_path = '' as $$
declare
  l public.leads_signup;
  v_agent uuid := auth.uid();
  v_name text;
  v_call public.leads_signup.call_log_id%type;
begin
  if not public.can_see_leads() then raise exception 'Walang access sa leads.' using errcode = '42501'; end if;
  select * into l from public.leads_signup where id = p_id for update;
  if not found then raise exception 'Hindi na makita ang lead na ito.'; end if;
  if l.call_log_id is not null then
    update public.leads_signup set status = 'qualified' where id = p_id;
    return l.call_log_id::text;
  end if;

  if p_agent is not null and p_agent <> auth.uid() then
    if not exists (select 1 from public.profiles where id = auth.uid() and role::text = 'admin') then
      raise exception 'Admin lang ang puwedeng pumili ng ibang caller.' using errcode = '42501';
    end if;
    v_agent := p_agent;
  end if;
  select coalesce(nullif(trim(name), ''), email) into v_name from public.profiles
    where id = v_agent and role::text in ('admin','caller');
  if not found then raise exception 'Hindi puwede ang napiling caller.'; end if;

  insert into public.call_logs (agent_id, agent_name, client, contact, phone, package, call_at,
                                call_status, deal_status, est_value, follow_up_count, notes)
  values (v_agent, v_name, coalesce(nullif(l.business, ''), l.name), l.name, l.contact, nullif(l.offer, ''), now(),
          'Callback', 'Prospect', 0, 0,
          'Galing sa Leads Sign Up.' || case when l.call_time <> '' then ' Tawagan: ' || l.call_time || '.' else '' end
            || case when l.source <> '' then ' Source: ' || l.source || '.' else '' end)
  returning id into v_call;

  update public.leads_signup
    set status = 'qualified', call_log_id = v_call, handled_by = auth.uid(), handled_at = now() where id = p_id;
  return v_call::text;
end $$;

-- Not qualified, or back to new. A lead already in the Call Tracker stays qualified.
create or replace function public.mark_lead(p_id uuid, p_status text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if not public.can_see_leads() then raise exception 'Walang access sa leads.' using errcode = '42501'; end if;
  if p_status not in ('new','not_qualified') then raise exception 'Maling status.'; end if;
  update public.leads_signup
    set status = p_status, handled_by = auth.uid(), handled_at = now()
    where id = p_id and call_log_id is null;
  return found;
end $$;

revoke all on function public.can_see_leads() from public, anon;
revoke all on function public.submit_lead(uuid, text, text, text, text, text, text, text) from public;
revoke all on function public.qualify_lead(uuid, uuid) from public, anon;
revoke all on function public.mark_lead(uuid, text) from public, anon;
grant execute on function public.can_see_leads() to authenticated;
grant execute on function public.submit_lead(uuid, text, text, text, text, text, text, text) to anon, authenticated;
grant execute on function public.qualify_lead(uuid, uuid) to authenticated;
grant execute on function public.mark_lead(uuid, text) to authenticated;

notify pgrst, 'reload schema';
