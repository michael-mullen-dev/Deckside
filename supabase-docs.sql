-- Deckside: each coach's synced data, one row per key. Run this first, then
-- supabase-coach-invites.sql, then supabase-party.sql. Safe to run again.
create table if not exists public.deckside_docs (
  user_id    uuid not null references auth.users(id) on delete cascade,
  key        text not null,
  data       jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, key)
);
alter table public.deckside_docs enable row level security;
grant select, insert, update, delete on public.deckside_docs to authenticated;

do $$ begin
  if not exists (select 1 from pg_policies where tablename = 'deckside_docs' and policyname = 'own rows read') then
    create policy "own rows read" on public.deckside_docs for select using (user_id = auth.uid());
  end if;
  if not exists (select 1 from pg_policies where tablename = 'deckside_docs' and policyname = 'own rows add') then
    create policy "own rows add" on public.deckside_docs for insert with check (user_id = auth.uid());
  end if;
  if not exists (select 1 from pg_policies where tablename = 'deckside_docs' and policyname = 'own rows edit') then
    create policy "own rows edit" on public.deckside_docs for update using (user_id = auth.uid()) with check (user_id = auth.uid());
  end if;
  if not exists (select 1 from pg_policies where tablename = 'deckside_docs' and policyname = 'own rows delete') then
    create policy "own rows delete" on public.deckside_docs for delete using (user_id = auth.uid());
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'deckside_docs') then
    alter publication supabase_realtime add table public.deckside_docs;
  end if;
end $$;
