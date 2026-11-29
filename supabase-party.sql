-- Deckside party mode: helpers time on their own phones and send finished times to the host.
-- Run once in Supabase: SQL Editor > New query > paste all of this > Run. Safe to run again.
-- Also turn on anonymous sign-ins (helpers need no account):
--   Authentication > Sign In / Providers > "Allow anonymous sign-ins".
--
-- How it stays private:
--   * There is no list of parties. A helper finds one only by its code, and only while it's open.
--   * Helpers never read these tables directly. Everything they do goes through the functions below,
--     which check on every call that they were approved, are still in, and own the lane they're sending.
--   * Hosts must be signed in with a real account. Only the host reads their party's helpers and times.

create table if not exists public.deckside_parties (
  id         uuid primary key default gen_random_uuid(),
  code       text not null,
  host_id    uuid not null references auth.users(id) on delete cascade,
  host_name  text not null default '',
  meet_id    text not null,
  meet       jsonb not null default '{}'::jsonb,
  status     text not null default 'open' check (status in ('open','ended')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  ended_at   timestamptz
);
create unique index if not exists deckside_parties_open_code on public.deckside_parties (code) where status = 'open';
create index if not exists deckside_parties_host on public.deckside_parties (host_id);

create table if not exists public.deckside_party_members (
  party_id     uuid not null references public.deckside_parties(id) on delete cascade,
  user_id      uuid not null references auth.users(id) on delete cascade,
  name         text not null check (char_length(name) between 1 and 40),
  status       text not null default 'pending' check (status in ('pending','approved','denied','removed')),
  lanes        int[] not null default '{}',
  swimmers     text[] not null default '{}',
  pending      int not null default 0,
  requested_at timestamptz not null default now(),
  decided_at   timestamptz,
  last_seen    timestamptz,
  primary key (party_id, user_id)
);
create index if not exists deckside_party_members_user on public.deckside_party_members (user_id);

-- one row per helper per swim: sending it again (after a dropped connection) updates the same row, never a new one
create table if not exists public.deckside_party_times (
  party_id    uuid not null references public.deckside_parties(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  entry_id    text not null,
  time        numeric(8,2),
  splits      jsonb,
  split_dist  int,
  dq          boolean not null default false,
  dq_reason   text,
  rev         int not null default 1,
  finished_at timestamptz,
  received_at timestamptz not null default now(),
  primary key (party_id, user_id, entry_id)
);
create index if not exists deckside_party_times_recv on public.deckside_party_times (party_id, received_at);

alter table public.deckside_parties enable row level security;
alter table public.deckside_party_members enable row level security;
alter table public.deckside_party_times enable row level security;

-- reading only, and only what each person is allowed to see. All writes go through the functions below.
revoke all on table public.deckside_parties, public.deckside_party_members, public.deckside_party_times from anon;
revoke insert, update, delete, truncate on table public.deckside_parties, public.deckside_party_members, public.deckside_party_times from authenticated;
grant select on table public.deckside_parties, public.deckside_party_members, public.deckside_party_times to authenticated;

do $$ begin
  if not exists (select 1 from pg_policies where tablename = 'deckside_parties' and policyname = 'host reads own parties') then
    create policy "host reads own parties" on public.deckside_parties for select using (host_id = auth.uid());
  end if;
  if not exists (select 1 from pg_policies where tablename = 'deckside_party_members' and policyname = 'host or self reads members') then
    create policy "host or self reads members" on public.deckside_party_members for select using (
      user_id = auth.uid()
      or exists (select 1 from public.deckside_parties p where p.id = party_id and p.host_id = auth.uid()));
  end if;
  if not exists (select 1 from pg_policies where tablename = 'deckside_party_times' and policyname = 'host reads times') then
    create policy "host reads times" on public.deckside_party_times for select using (
      exists (select 1 from public.deckside_parties p where p.id = party_id and p.host_id = auth.uid()));
  end if;
end $$;

-- live updates: join requests and times show up on the host's phone right away (the app also checks every few seconds)
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'deckside_party_members') then
      alter publication supabase_realtime add table public.deckside_party_members;
    end if;
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'deckside_party_times') then
      alter publication supabase_realtime add table public.deckside_party_times;
    end if;
  end if;
end $$;

-- true for helpers (anonymous sign-in), false for coaches with a real account
create or replace function public.deckside_party_is_anon()
returns boolean language sql stable set search_path = public as $$
  select coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false);
$$;

-- host: start a party for a meet. Ends any other party this host still has open. Returns its id and code.
create or replace function public.deckside_party_start(p_meet_id text, p_meet jsonb, p_host_name text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_abc text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  v_code text; v_id uuid; v_b bytea; i int; j int;
begin
  if v_uid is null or public.deckside_party_is_anon() then
    raise exception 'sign in to host a party' using errcode = '42501';
  end if;
  if p_meet is null or jsonb_typeof(p_meet) <> 'object' or octet_length(p_meet::text) > 800000 then
    raise exception 'bad meet';
  end if;
  update public.deckside_parties set status = 'ended', ended_at = now(), updated_at = now()
    where host_id = v_uid and status = 'open';
  for i in 1..30 loop
    v_b := uuid_send(gen_random_uuid()); v_code := '';
    for j in 0..5 loop v_code := v_code || substr(v_abc, 1 + (get_byte(v_b, j) % 31), 1); end loop;
    begin
      insert into public.deckside_parties (code, host_id, host_name, meet_id, meet)
        values (v_code, v_uid, left(coalesce(p_host_name, ''), 40), left(coalesce(p_meet_id, ''), 80), p_meet)
        returning id into v_id;
      return jsonb_build_object('id', v_id, 'code', v_code);
    exception when unique_violation then
      -- that code is in use by another open party: try another
    end;
  end loop;
  raise exception 'could not make a party code';
end $$;

-- host: send helpers the latest heats (no times are ever in here)
create or replace function public.deckside_party_set_meet(p_party uuid, p_meet jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_meet is null or jsonb_typeof(p_meet) <> 'object' or octet_length(p_meet::text) > 800000 then
    raise exception 'bad meet';
  end if;
  update public.deckside_parties set meet = p_meet, updated_at = now()
    where id = p_party and host_id = auth.uid() and status = 'open';
  if not found then raise exception 'not your open party' using errcode = '42501'; end if;
  -- nudge helpers' phones to pick up the new heats
  update public.deckside_party_members set last_seen = last_seen where party_id = p_party and status = 'approved';
end $$;

-- host: end the party. The code stops working right away. Approved helpers can still send the times
-- they already have for 12 hours, so nothing timed before the end is lost on bad wifi.
create or replace function public.deckside_party_end(p_party uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.deckside_parties set status = 'ended', ended_at = coalesce(ended_at, now()), updated_at = now()
    where id = p_party and host_id = auth.uid();
  if not found then raise exception 'not your party' using errcode = '42501'; end if;
  update public.deckside_party_members set last_seen = last_seen where party_id = p_party;
end $$;

-- host: approve, deny or remove a helper, and give them lanes or swimmers. Leave a value null to keep it.
create or replace function public.deckside_party_member_set(p_party uuid, p_user uuid, p_status text, p_lanes int[], p_swimmers text[])
returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.deckside_parties where id = p_party and host_id = auth.uid()) then
    raise exception 'not your party' using errcode = '42501';
  end if;
  if p_status is not null and p_status not in ('approved', 'denied', 'removed') then
    raise exception 'bad status';
  end if;
  update public.deckside_party_members set
      status = coalesce(p_status, status),
      decided_at = case when p_status is null then decided_at else now() end,
      lanes = coalesce(p_lanes, lanes),
      swimmers = coalesce(p_swimmers, swimmers)
    where party_id = p_party and user_id = p_user;
  if not found then raise exception 'no such helper'; end if;
end $$;

-- helper: ask to join with a code and a name. Only open parties can be found.
create or replace function public.deckside_party_request(p_code text, p_name text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_name text := left(btrim(coalesce(p_name, '')), 40);
  p public.deckside_parties; mem public.deckside_party_members; n int;
begin
  if v_uid is null then raise exception 'not signed in' using errcode = '42501'; end if;
  if v_name = '' then return jsonb_build_object('error', 'name'); end if;
  select * into p from public.deckside_parties
    where code = upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g')) and status = 'open';
  if not found then return jsonb_build_object('error', 'not_found'); end if;
  select * into mem from public.deckside_party_members where party_id = p.id and user_id = v_uid;
  if found then
    if mem.status = 'approved' then
      return jsonb_build_object('party_id', p.id, 'status', 'approved', 'host_name', p.host_name);
    end if;
    update public.deckside_party_members set status = 'pending', name = v_name, requested_at = now(), decided_at = null
      where party_id = p.id and user_id = v_uid;
  else
    select count(*) into n from public.deckside_party_members where party_id = p.id and status = 'pending';
    if n >= 25 then return jsonb_build_object('error', 'busy'); end if;
    insert into public.deckside_party_members (party_id, user_id, name) values (p.id, v_uid, v_name);
  end if;
  return jsonb_build_object('party_id', p.id, 'status', 'pending', 'host_name', p.host_name);
end $$;

-- helper: where do I stand? The heats come back only while the party is open and I'm approved,
-- and only when they changed since p_since.
create or replace function public.deckside_party_state(p_party uuid, p_since timestamptz default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare p public.deckside_parties; mem public.deckside_party_members;
begin
  select * into p from public.deckside_parties where id = p_party;
  select * into mem from public.deckside_party_members where party_id = p_party and user_id = auth.uid();
  if p.id is null or mem.user_id is null then return jsonb_build_object('member', 'none'); end if;
  return jsonb_build_object(
    'party', p.status, 'member', mem.status, 'name', mem.name, 'host_name', p.host_name,
    'lanes', to_jsonb(mem.lanes), 'swimmers', to_jsonb(mem.swimmers), 'updated_at', p.updated_at,
    'meet', case when p.status = 'open' and mem.status = 'approved' and (p_since is null or p.updated_at > p_since)
                 then p.meet else null end);
end $$;

-- helper: send finished swims. Each row: entry_id, time, splits, split_dist, dq, dq_reason, rev, at (ms).
-- A row only replaces this helper's own earlier report for that swim, and only with a newer rev.
create or replace function public.deckside_party_submit(p_party uuid, p_rows jsonb, p_pending int default 0)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  p public.deckside_parties; mem public.deckside_party_members;
  r jsonb; e jsonb; v_eid text; v_rev int; v_time numeric; v_at bigint; v_dq boolean;
  ok jsonb := '[]'::jsonb; bad jsonb := '[]'::jsonb;
begin
  select * into p from public.deckside_parties where id = p_party;
  select * into mem from public.deckside_party_members where party_id = p_party and user_id = v_uid;
  if p.id is null or mem.user_id is null or mem.status <> 'approved' then
    return jsonb_build_object('error', 'no_access', 'member', coalesce(mem.status, 'none'), 'party', coalesce(p.status, 'none'));
  end if;
  if p.status <> 'open' and (p.ended_at is null or p.ended_at < now() - interval '12 hours') then
    return jsonb_build_object('error', 'ended', 'member', mem.status, 'party', p.status);
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 200 then
    raise exception 'bad rows';
  end if;
  for r in select x from jsonb_array_elements(p_rows) as t(x) loop
    v_eid := left(r ->> 'entry_id', 120);
    select x into e from jsonb_array_elements(coalesce(p.meet -> 'entries', '[]'::jsonb)) as t(x) where x ->> 'id' = v_eid limit 1;
    if e is null then bad := bad || jsonb_build_object('entry_id', v_eid, 'why', 'unknown'); continue; end if;
    if not (((e ->> 'lane') ~ '^[0-9]+$' and (e ->> 'lane')::int = any (mem.lanes))
            or ((e -> 'swimmers' ->> 0) is not null and (e -> 'swimmers' ->> 0) = any (mem.swimmers))) then
      bad := bad || jsonb_build_object('entry_id', v_eid, 'why', 'not_yours'); continue;
    end if;
    begin
      v_rev := (r ->> 'rev')::int;
      v_time := nullif(r ->> 'time', '')::numeric;
      v_at := nullif(r ->> 'at', '')::bigint;
      v_dq := coalesce((r ->> 'dq')::boolean, false);
    exception when others then
      bad := bad || jsonb_build_object('entry_id', v_eid, 'why', 'bad'); continue;
    end;
    if v_rev is null or v_rev < 1 or (v_time is not null and (v_time <= 0 or v_time > 3600)) then
      bad := bad || jsonb_build_object('entry_id', v_eid, 'why', 'bad'); continue;
    end if;
    insert into public.deckside_party_times as t (party_id, user_id, entry_id, time, splits, split_dist, dq, dq_reason, rev, finished_at)
      values (p.id, v_uid, v_eid, v_time,
              case when jsonb_typeof(r -> 'splits') = 'array' and jsonb_array_length(r -> 'splits') <= 200 then r -> 'splits' else null end,
              case when (r ->> 'split_dist') ~ '^[0-9]{1,4}$' then (r ->> 'split_dist')::int else null end,
              v_dq, left(nullif(r ->> 'dq_reason', ''), 120), v_rev,
              case when v_at is null then null else to_timestamp(v_at / 1000.0) end)
      on conflict (party_id, user_id, entry_id) do update set
        time = excluded.time, splits = excluded.splits, split_dist = excluded.split_dist, dq = excluded.dq,
        dq_reason = excluded.dq_reason, rev = excluded.rev, finished_at = excluded.finished_at, received_at = now()
      where t.rev < excluded.rev;
    ok := ok || jsonb_build_object('entry_id', v_eid, 'rev', v_rev);
  end loop;
  update public.deckside_party_members set pending = greatest(0, least(coalesce(p_pending, 0), 10000)), last_seen = now()
    where party_id = p.id and user_id = v_uid;
  return jsonb_build_object('ok', ok, 'rejected', bad, 'party', p.status, 'member', mem.status);
end $$;

-- functions are for signed-in users only (helpers sign in anonymously, so they count)
revoke all on function public.deckside_party_start(text, jsonb, text) from public, anon;
revoke all on function public.deckside_party_set_meet(uuid, jsonb) from public, anon;
revoke all on function public.deckside_party_end(uuid) from public, anon;
revoke all on function public.deckside_party_member_set(uuid, uuid, text, int[], text[]) from public, anon;
revoke all on function public.deckside_party_request(text, text) from public, anon;
revoke all on function public.deckside_party_state(uuid, timestamptz) from public, anon;
revoke all on function public.deckside_party_submit(uuid, jsonb, int) from public, anon;
grant execute on function public.deckside_party_start(text, jsonb, text) to authenticated;
grant execute on function public.deckside_party_set_meet(uuid, jsonb) to authenticated;
grant execute on function public.deckside_party_end(uuid) to authenticated;
grant execute on function public.deckside_party_member_set(uuid, uuid, text, int[], text[]) to authenticated;
grant execute on function public.deckside_party_request(text, text) to authenticated;
grant execute on function public.deckside_party_state(uuid, timestamptz) to authenticated;
grant execute on function public.deckside_party_submit(uuid, jsonb, int) to authenticated;
