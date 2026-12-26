-- Invoice numbers for Sales & Expenses. Run once in Supabase > SQL Editor. Safe to run again.
-- Every generated invoice is recorded here, so a number can never be used twice.

do $$
declare sale_type text;
begin
  -- sale_id takes whatever type sales_orders.id already has
  select format_type(atttypid, atttypmod) into sale_type
    from pg_attribute where attrelid = 'public.sales_orders'::regclass and attname = 'id';

  execute format($f$
    create table if not exists public.sales_invoices (
      id          uuid primary key default gen_random_uuid(),
      invoice_no  int  not null unique check (invoice_no > 0),
      sale_id     %s references public.sales_orders(id) on delete set null,
      client_name text not null check (char_length(client_name) <= 300),
      total_due   numeric not null default 0,
      details     jsonb not null default '{}'::jsonb,
      created_by  uuid default auth.uid(),
      created_at  timestamptz not null default now(),
      updated_at  timestamptz not null default now()
    )$f$, sale_type);
end $$;

create index if not exists sales_invoices_sale_id on public.sales_invoices (sale_id);

alter table public.sales_invoices enable row level security;
revoke all on public.sales_invoices from anon, authenticated;
-- No delete: an issued number stays on record.
grant select, insert, update on public.sales_invoices to authenticated;

-- Whoever can open the sale can open its invoice (sales_orders' own rules decide).
drop policy if exists "invoice follows its sale" on public.sales_invoices;
create policy "invoice follows its sale" on public.sales_invoices
  for all to authenticated
  using (exists (select 1 from public.sales_orders s where s.id = sale_id))
  with check (exists (select 1 from public.sales_orders s where s.id = sale_id));

-- Counts every invoice, also those whose sale was deleted. Null until the first one is made.
create or replace function public.next_invoice_no() returns int
language sql stable security definer set search_path = '' as $$
  select max(invoice_no) + 1 from public.sales_invoices
  where exists (
    select 1 from public.profiles
    where id = auth.uid() and coalesce(role::text, 'editor') <> 'client'
  )
$$;
revoke all on function public.next_invoice_no() from public, anon;
grant execute on function public.next_invoice_no() to authenticated;

notify pgrst, 'reload schema';
