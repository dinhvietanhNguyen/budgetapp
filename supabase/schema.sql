-- Run this once in Supabase: Dashboard → SQL Editor → New query → paste → Run.
-- One table holds every record (transactions, categories, savings goals, people) as JSON.

create table if not exists public.items (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null,
  kind text not null check (kind in ('tx', 'cat', 'goal', 'member')),
  data jsonb not null default '{}'::jsonb,
  deleted boolean not null default false,
  updated_at timestamptz not null,                       -- when the user changed it (set by the device)
  server_updated_at timestamptz not null default now(),  -- when the server received it (used to pull changes)
  primary key (user_id, id)
);

create index if not exists items_user_server_updated_idx on public.items (user_id, server_updated_at);

-- Signed-in users may use the table (newer Supabase projects don't grant this automatically)…
grant select, insert, update, delete on public.items to authenticated;

-- …but only the signed-in owner can see or change their rows.
alter table public.items enable row level security;

drop policy if exists "Users manage their own items" on public.items;
create policy "Users manage their own items" on public.items
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Last-write-wins: ignore an update that is older than what the server already has,
-- and stamp the server time so other devices can pull the change.
create or replace function public.items_last_write_wins()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'UPDATE' and new.updated_at < old.updated_at then
    return null; -- keep the newer row
  end if;
  new.server_updated_at := clock_timestamp();
  return new;
end;
$$;

drop trigger if exists items_last_write_wins on public.items;
create trigger items_last_write_wins
  before insert or update on public.items
  for each row execute function public.items_last_write_wins();
