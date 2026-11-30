-- Marca de quién se registró por /trading (30 nov 2026, pedido de Joel: en el
-- panel de usuarios de Ops no podía distinguir un registro de trading — todos
-- salen "Core" porque toda cuenta nueva nace plan='core'). Se escribe en
-- avisarNuevoRegistro (lib/aviso-registro.ts) cuando la cookie vc_trading
-- viene en 1, y el panel muestra "Core + Trading".
alter table public.users add column if not exists registro_trading boolean not null default false;

update public.users set registro_trading = true
where trading_activo = true;
-- (aplicado 30 nov 2026; también se marcó a mano el primer registro de trading
-- por Google, que entró antes de este cambio)
