-- Recordatorio de seguimiento en el portal del vendedor (30 nov 2026).
-- ultimo_contacto_at = última vez que el vendedor le dio seguimiento al
-- prospecto u oficina (cambio de estado, nota o "Ya le di seguimiento").
alter table public.socios_prospectos add column if not exists ultimo_contacto_at timestamptz;
alter table public.oficinas_contables add column if not exists ultimo_contacto_at timestamptz;

update public.socios_prospectos
   set ultimo_contacto_at = coalesce(seguimiento_at, created_at)
 where ultimo_contacto_at is null;

update public.oficinas_contables
   set ultimo_contacto_at = coalesce(updated_at, created_at)
 where ultimo_contacto_at is null and socio_id is not null;
