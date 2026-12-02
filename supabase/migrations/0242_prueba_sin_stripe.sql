-- Prueba de 7 días SIN Stripe (1 dic 2026, Joel: "registro con nosotros (sin
-- Stripe), luego si decide pagar pues Stripe desde el momento… porque ya cogió
-- los 7 días"). La prueba vive solo en users.prueba_hasta; el cron
-- /api/cron/fin-pruebas la baja a Gratis al vencer. prueba_iniciada_at marca que
-- ya usó su prueba: al pagar, Stripe cobra desde ese momento (sin otra prueba).
alter table public.users add column if not exists prueba_iniciada_at timestamptz;
create index if not exists users_prueba_hasta_idx on public.users (prueba_hasta) where prueba_hasta is not null;
