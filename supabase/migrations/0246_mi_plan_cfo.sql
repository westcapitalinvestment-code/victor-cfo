-- ============================================================================
-- VICTOR CFO — 0246: "Mi plan" y deudas con vencimiento (1 ene 2027)
-- ============================================================================
-- Pedido de Joel: que VICTOR sea su CFO de verdad — que sepa qué se debe, cuándo
-- vence, si va atrasado, y que construya y revise CON él un plan financiero.
-- Ver lib/victor/cfo-finanzas.ts.
-- ============================================================================

-- Deudas escritas a mano: día de vencimiento, atraso, si es del negocio y
-- acuerdos con el banco (ej. plan de hardship).
ALTER TABLE deudas_plan ADD COLUMN IF NOT EXISTS dia_vencimiento int CHECK (dia_vencimiento BETWEEN 1 AND 31);
ALTER TABLE deudas_plan ADD COLUMN IF NOT EXISTS monto_vencido numeric CHECK (monto_vencido >= 0);
ALTER TABLE deudas_plan ADD COLUMN IF NOT EXISTS es_negocio boolean NOT NULL DEFAULT false;
ALTER TABLE deudas_plan ADD COLUMN IF NOT EXISTS notas text;

-- Un plan por usuario. datos = PlanFinanciero (lib/victor/cfo-finanzas.ts):
-- meta_principal, metas, reglas, sueldo_fijo, presupuesto, colchon,
-- orden_deudas, extra_mensual_deudas, meses_dificiles, notas.
CREATE TABLE IF NOT EXISTS planes_financieros (
  owner_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  datos jsonb NOT NULL DEFAULT '{}'::jsonb,
  proxima_revision date,
  actualizado timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE planes_financieros ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS planes_financieros_owner ON planes_financieros;
CREATE POLICY planes_financieros_owner ON planes_financieros FOR ALL
  USING (owner_id = auth.uid()) WITH CHECK (owner_id = auth.uid());
GRANT ALL ON planes_financieros TO authenticated;

-- Foto de cada revisión mensual (para comparar mes contra mes).
CREATE TABLE IF NOT EXISTS planes_revisiones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mes date NOT NULL,              -- primer día del mes revisado
  datos jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id, mes)
);

CREATE INDEX IF NOT EXISTS planes_revisiones_owner_idx ON planes_revisiones (owner_id, mes DESC);
ALTER TABLE planes_revisiones ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS planes_revisiones_owner ON planes_revisiones;
CREATE POLICY planes_revisiones_owner ON planes_revisiones FOR ALL
  USING (owner_id = auth.uid()) WITH CHECK (owner_id = auth.uid());
GRANT ALL ON planes_revisiones TO authenticated;
