-- Fin de la prueba de 7 días → plan Gratis (1 dic 2026, Joel: "deben bajar a
-- Gratis para que sigan usando la app pero sin Chat ni banco").
-- prueba_vencida_at: cuándo terminó su prueba y bajó a Gratis (muestra el aviso
-- de activar en Inicio). prueba_vencida_rec: el plan que VICTOR le recomendó en
-- ese momento según lo que usó (lib/plan-recomendado), antes de quitar el banco.
alter table public.users add column if not exists prueba_vencida_at timestamptz;
alter table public.users add column if not exists prueba_vencida_rec jsonb;
