-- =====================================================================
-- 06 - Live updates, RFID card assignment, and cleanup jobs.
-- Run AFTER 05_frontend_support.sql. Safe to run more than once.
--
-- Adds:
--   1. Realtime on reservations and usage_logs (resources already had it)
--      so open pages refresh by themselves (FR14)
--   2. Admins can see and assign/unassign members' RFID cards (FR20)
--   3. Every-minute job: cancel no-shows after 15 min (FR28) and
--      delete logs older than 120 days (FR3)
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Realtime (FR14). Pages listen for changes on these tables.
-- Realtime still follows RLS, so people only get rows they may read.
-- ---------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and tablename = 'reservations') then
    alter publication supabase_realtime add table reservations;
  end if;
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and tablename = 'usage_logs') then
    alter publication supabase_realtime add table usage_logs;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 2. RFID cards (FR20)
-- ---------------------------------------------------------------------
-- Admins can read the cards of people in their organization
drop policy if exists "admins read their members' cards" on rfid_cards;
create policy "admins read their members' cards" on rfid_cards
  for select to authenticated using (
    exists (select 1 from org_members m
            where m.user_id = rfid_cards.user_id and is_org_admin(m.org_id))
  );

-- Give a member a card. Replaces the card they had before.
-- Fails if the card already belongs to someone else (unassign it first).
create or replace function public.assign_card(p_org uuid, p_user uuid, p_uid text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid   text := upper(regexp_replace(coalesce(p_uid, ''), '[^0-9A-Fa-f]', '', 'g'));
  v_owner uuid;
begin
  if not is_org_admin(p_org) then
    raise exception 'Only admins can assign cards.' using errcode = '42501';
  end if;
  if not exists (select 1 from org_members where org_id = p_org and user_id = p_user) then
    raise exception 'That person is not in this organization.';
  end if;
  if v_uid !~ '^[0-9A-F]{8}([0-9A-F]{6})?$' then
    raise exception 'Card ID must be 8 or 14 hex characters, like 04A3B21C.';
  end if;

  select user_id into v_owner from rfid_cards where uid = v_uid;
  if v_owner is not null and v_owner <> p_user then
    raise exception 'Card % already belongs to someone else. Unassign it first.', v_uid;
  end if;

  -- free the person's old card (if any), then link the new one
  update rfid_cards set user_id = null, assigned_at = null where user_id = p_user and uid <> v_uid;
  insert into rfid_cards (uid, user_id, assigned_at) values (v_uid, p_user, now())
  on conflict (uid) do update set user_id = excluded.user_id, assigned_at = now();
end;
$$;

-- Take a member's card away. The card stays in the table, free for someone else.
create or replace function public.unassign_card(p_org uuid, p_user uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not is_org_admin(p_org) then
    raise exception 'Only admins can unassign cards.' using errcode = '42501';
  end if;
  if not exists (select 1 from org_members where org_id = p_org and user_id = p_user) then
    raise exception 'That person is not in this organization.';
  end if;
  update rfid_cards set user_id = null, assigned_at = null where user_id = p_user;
end;
$$;

revoke all on function public.assign_card(uuid, uuid, text) from public, anon;
revoke all on function public.unassign_card(uuid, uuid)     from public, anon;
grant execute on function public.assign_card(uuid, uuid, text) to authenticated;
grant execute on function public.unassign_card(uuid, uuid)     to authenticated;

-- ---------------------------------------------------------------------
-- 3. Cleanup job (FR28 no-shows, FR3 120-day log retention)
-- ---------------------------------------------------------------------
create or replace function public.cleanup_job()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  -- FR28: nobody checked in within 15 minutes of the start -> no-show
  update reservations set status = 'no_show'
  where status = 'reserved' and starts_at < now() - interval '15 minutes';

  -- Resources left as 'reserved' with no booking coming up -> available
  update resources r set status = 'available'
  where r.status = 'reserved' and not exists (
    select 1 from reservations x
    where x.resource_id = r.id and x.status = 'reserved'
      and x.starts_at <= now() + interval '15 minutes' and x.ends_at > now());

  -- FR3: keep logs for 120 days
  delete from usage_logs  where checked_in_at < now() - interval '120 days';
  delete from scan_events where scanned_at    < now() - interval '120 days';
end;
$$;

revoke all on function public.cleanup_job() from public, anon, authenticated;

-- Run it every minute with pg_cron (Supabase: Database -> Extensions -> pg_cron).
create extension if not exists pg_cron;
select cron.unschedule(jobid) from cron.job where jobname = 'rnc-cleanup';
select cron.schedule('rnc-cleanup', '* * * * *', 'select public.cleanup_job()');
