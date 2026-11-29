-- Categorías ocultas por usuario (29 nov 2026, pedido de Joel: "dejarlas como
-- default cuando una persona se conecte, pero si no le sirven las pueda
-- eliminar y solo tener las que le funcionen"). El catálogo global
-- (owner_id null) es compartido y no se borra; en vez de eso cada usuario
-- guarda aquí las globales que no quiere ver. Las políticas de lectura de
-- hacienda_categories las excluyen para ese usuario, así que desaparecen de
-- la pantalla de Categorías, del selector en Gastos y de la lista que ve
-- VICTOR (que usa el cliente con la sesión del usuario) sin tocar cada query.
create table if not exists public.categorias_ocultas (
  owner_id uuid not null references auth.users(id) on delete cascade,
  category_id integer not null references public.hacienda_categories(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (owner_id, category_id)
);

alter table public.categorias_ocultas enable row level security;

drop policy if exists categorias_ocultas_owner on public.categorias_ocultas;
create policy categorias_ocultas_owner on public.categorias_ocultas
  for all using (owner_id = auth.uid()) with check (owner_id = auth.uid());

drop policy if exists hacienda_categories_read on public.hacienda_categories;
create policy hacienda_categories_read on public.hacienda_categories
  for select using (
    (owner_id is null and not exists (
      select 1 from public.categorias_ocultas co
      where co.category_id = hacienda_categories.id and co.owner_id = auth.uid()))
    or owner_id = auth.uid()
  );

drop policy if exists hacienda_categories_cpa_read on public.hacienda_categories;
create policy hacienda_categories_cpa_read on public.hacienda_categories
  for select using (
    (owner_id is null and not exists (
      select 1 from public.categorias_ocultas co
      where co.category_id = hacienda_categories.id and co.owner_id = auth.uid()))
    or owner_id = auth.uid()
    or exists (
      select 1 from public.account_members am
      where am.owner_id = hacienda_categories.owner_id
        and am.member_email = auth.email()
        and am.active = true
        and am.role = any (array['cpa'::text, 'admin'::text]))
  );

grant select, insert, update, delete on public.categorias_ocultas to authenticated;
grant all on public.categorias_ocultas to service_role;
