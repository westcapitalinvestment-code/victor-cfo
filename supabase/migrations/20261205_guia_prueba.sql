-- Guía de la prueba por ruta (5 dic 2026, Joel): dos caminos.
--   personal: llegó por tarjetas → conectar tarjetas y banco, fecha de salida, cobros, meta.
--   negocio:  llegó por "fugas" → crear negocio, cuenta comercial, completar el año (PDF/CSV), reporte de fugas.
-- ruta_prueba: si es null se deduce de users.origen (lib/ruta-prueba.ts).
-- prueba_guia: { hechos: {paso: iso}, correos: {paso: iso}, ultimo_correo: iso }.
alter table public.users add column if not exists ruta_prueba text check (ruta_prueba in ('personal','negocio'));
alter table public.users add column if not exists prueba_guia jsonb not null default '{}'::jsonb;
notify pgrst, 'reload schema';
