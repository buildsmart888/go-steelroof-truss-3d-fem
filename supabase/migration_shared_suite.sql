-- ============================================================================
-- BuildSmart Engineering Suite: columns shared by RC-FloorFEM and GO SteelRoof
-- Target: the EXISTING rc-floorfem-aci318-25 Supabase project (live data).
--
-- Order matters:
--   1. Release the RC-FloorFEM version whose project list filters app_type.
--      An older one would list roof projects and fail to open them.
--   2. Run this file once in the SQL Editor. It can be run again safely.
--   3. Check with the queries at the bottom.
--
-- Existing rows keep their data and become app_type = 'rc_floor'. Row level
-- security is unchanged: the policies on public.projects already limit every
-- member to rows with their own user_id. updated_at is not touched, so nobody
-- gets a "saved elsewhere" warning because of this change.
-- ============================================================================

begin;

-- Give up after 5 s instead of queueing in front of members who are saving
set local lock_timeout = '5s';

-- 1. Which app a project belongs to. A constant default does not rewrite the table.
alter table public.projects
  add column if not exists app_type text not null default 'rc_floor';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'projects_app_type_check' and conrelid = 'public.projects'::regclass
  ) then
    alter table public.projects
      add constraint projects_app_type_check
      check (app_type in ('rc_floor', 'steel_roof', 'steel_truss', 'arch_permit'));
  end if;
end $$;

-- 2. Optional link, for example a roof to the RC-FloorFEM project under it
alter table public.projects
  add column if not exists linked_project_id uuid references public.projects(id) on delete set null;

-- 3. Latest exported roof-reactions.v1 or rc-columns.v1 payload
alter table public.projects
  add column if not exists exchange_payload jsonb;

-- 4. Project list of one app; the link needs an index for "on delete set null"
create index if not exists idx_projects_user_app_updated
  on public.projects (user_id, app_type, updated_at desc);
create index if not exists idx_projects_linked
  on public.projects (linked_project_id) where linked_project_id is not null;

commit;

-- Let the API see the new columns at once
notify pgrst, 'reload schema';

-- Check: every old project is rc_floor, and the count is the same as before
-- select app_type, count(*) from public.projects group by app_type;

-- ---------------------------------------------------------------------------
-- Rollback. Deletes nothing from RC-FloorFEM, but roof projects saved after the
-- migration lose their app_type and exchange_payload: export them first.
-- ---------------------------------------------------------------------------
-- begin;
-- drop index if exists public.idx_projects_user_app_updated, public.idx_projects_linked;
-- alter table public.projects
--   drop constraint if exists projects_app_type_check,
--   drop column if exists exchange_payload,
--   drop column if exists linked_project_id,
--   drop column if exists app_type;
-- commit;
