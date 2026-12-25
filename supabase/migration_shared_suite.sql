-- ============================================================================
-- BuildSmart Engineering Suite — Shared Supabase Migration (Backwards-Compatible)
-- Run once in the EXISTING rc-floorfem-aci318-25 Supabase SQL Editor.
-- Zero breaking changes to rc-floorfem: existing rows automatically default to
-- app_type = 'rc_floor'.
-- ============================================================================

-- 1. Add app_type discriminator to public.projects
alter table public.projects
  add column if not exists app_type text not null default 'rc_floor';

alter table public.projects
  drop constraint if exists projects_app_type_check;

alter table public.projects
  add constraint projects_app_type_check
  check (app_type in ('rc_floor', 'steel_roof', 'steel_truss', 'arch_permit'));

-- 2. Optional cross-app link (e.g., SteelRoof project linked to an RC-FloorFEM project)
alter table public.projects
  add column if not exists linked_project_id uuid references public.projects(id) on delete set null;

-- 3. Composite index for fast per-app project listing
create index if not exists idx_projects_user_app_updated
  on public.projects (user_id, app_type, updated_at desc);

-- 4. Optional: store latest exported roof-reactions.v1.json payload for 1-click cloud import
alter table public.projects
  add column if not exists exchange_payload jsonb;
