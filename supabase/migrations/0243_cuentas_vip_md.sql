-- ============================================================================
-- VICTOR CFO — 0243: Clientes de VIP MD con VICTOR Pro incluido (17 dic 2026)
-- ============================================================================
-- Pedido de Joel: los médicos clientes de VIP Medical Development (VIP MD)
-- tienen VICTOR Pro incluido mientras sean clientes de VIP.
--   - El portal de VIP le pasa a VICTOR el email con el que el médico se
--     registra en VICTOR (POST /api/vip-md, con clave compartida). Se guarda
--     aquí aunque todavía no tenga cuenta: al registrarse con ese email entra
--     directo a Pro, sin Stripe y sin prueba de 7 días.
--   - Si quiere más (secretaria, pagos, otra entidad, Business), paga solo la
--     diferencia: los addons se cobran aparte como siempre y Business lleva
--     un cupón igual al precio de Pro (lib/vip-md.ts).
--   - Si deja de ser cliente de VIP: 15 días de gracia (avisos el día 1, 10 y
--     14). Si no pagó su plan, el día 16 baja a Gratis (cron
--     /api/cron/vip-md-gracia). Si ya pagaba Business, se le quita el cupón y
--     sigue con su plan. Nunca se borran datos.
-- users.plan_origen = 'vip_md' marca el plan incluido por VIP (columna de la
-- migración 0200, que ya usa 'vendedor').
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.cuentas_vip_md (
  email text PRIMARY KEY,               -- siempre en minúsculas
  nombre text,
  activo boolean NOT NULL DEFAULT true,
  desde timestamptz NOT NULL DEFAULT now(),
  baja_at timestamptz,
  actualizado_at timestamptz NOT NULL DEFAULT now()
);
-- Solo el servidor (service role) lee y escribe esta tabla.
ALTER TABLE public.cuentas_vip_md ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS vip_gracia_hasta timestamptz,
  ADD COLUMN IF NOT EXISTS vip_aviso_10_at timestamptz,
  ADD COLUMN IF NOT EXISTS vip_aviso_14_at timestamptz;

CREATE INDEX IF NOT EXISTS users_vip_gracia_idx ON public.users (vip_gracia_hasta) WHERE vip_gracia_hasta IS NOT NULL;

COMMENT ON COLUMN public.users.vip_gracia_hasta IS
  'Dejó de ser cliente de VIP MD: conserva su plan hasta esta fecha. El cron vip-md-gracia lo baja a Gratis (o le quita el cupón de VIP) al vencer.';

NOTIFY pgrst, 'reload schema';
