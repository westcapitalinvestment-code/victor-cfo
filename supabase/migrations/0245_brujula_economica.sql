-- 0245 — Brújula Económica (27 dic 2026, pedido de Joel: "algo para que me guíes de cuándo ocurre cada
-- cosa y qué trae como consecuencia"). Solo la ve el founder (lib/founder.ts). Todas las tablas se leen
-- y escriben SOLO con el cliente admin (cron y página del founder): RLS activo y sin políticas.

-- Una foto diaria de los indicadores y de la fase del ciclo que se calculó con ellos.
create table if not exists public.brujula_snapshots (
  id bigserial primary key,
  creado timestamptz not null default now(),
  fecha date not null,
  indicadores jsonb not null,
  fase text not null,
  fase_detalle jsonb not null default '{}'::jsonb
);
create index if not exists brujula_snapshots_fecha_idx on public.brujula_snapshots (fecha desc, id desc);

-- Resumen semanal (lunes) escrito por VICTOR con búsqueda web, y el radar geopolítico de esa semana.
create table if not exists public.brujula_resumenes (
  id bigserial primary key,
  creado timestamptz not null default now(),
  semana date not null unique,
  resumen text not null,
  radar jsonb not null default '[]'::jsonb
);

-- Para no mandar el mismo push dos veces (aviso del día antes, resultado de un dato, cambio de fase...).
create table if not exists public.brujula_avisos (
  clave text primary key,
  enviado timestamptz not null default now()
);

alter table public.brujula_snapshots enable row level security;
alter table public.brujula_resumenes enable row level security;
alter table public.brujula_avisos enable row level security;
