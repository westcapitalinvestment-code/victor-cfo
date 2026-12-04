-- Leads de formularios de Facebook/Instagram (Lead Ads) recibidos vía Make.com.
-- 4 dic 2026. Solo el service role (createAdminClient) lee/escribe: RLS sin políticas.
create table if not exists public.leads_meta (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  nombre text,
  telefono text,
  anuncio text,
  formulario text,
  meta_lead_id text,
  paso int not null default 0,
  ultimo_envio_at timestamptz,
  errores int not null default 0,
  ultimo_error text,
  baja_at timestamptz,
  detenido_razon text,
  created_at timestamptz not null default now()
);
alter table public.leads_meta enable row level security;
