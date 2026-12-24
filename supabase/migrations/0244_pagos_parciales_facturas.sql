-- 0244 — Pagos parciales en facturas (24 dic 2026, pedido de Joel: Preventive Health pagó $400 de una
-- factura de $620 — la mensualidad sin las evaluaciones — y no había forma de registrar solo esa parte).
--
-- abonos      = historial de pagos recibidos: [{ id, monto, fecha, metodo }]. null = factura vieja que se
--               marcó pagada de una vez (cuenta como un solo pago por el total).
-- monto_pagado = suma de abonos, la calcula el trigger para que nunca se descuadre. Si la factura está
--               pagada sin abonos, vale el total.
-- La factura sigue en su estado normal (enviada/vista/vencida) mientras queda balance; cuando los
-- abonos llegan al total pasa a "pagada" como siempre. "Pago parcial" = no pagada y monto_pagado > 0.

alter table public.invoices
  add column if not exists abonos jsonb,
  add column if not exists monto_pagado numeric(12,2) not null default 0;

create or replace function public.invoices_calcular_monto_pagado()
returns trigger language plpgsql as $$
begin
  -- Pagada (a mano, por Stripe, ATH o conciliación automática) = pagó todo, haya abonos o no.
  if new.estado = 'pagada' then
    new.monto_pagado := coalesce(new.total, 0);
  elsif new.abonos is not null and jsonb_typeof(new.abonos) = 'array' and jsonb_array_length(new.abonos) > 0 then
    select coalesce(round(sum((a->>'monto')::numeric), 2), 0) into new.monto_pagado
    from jsonb_array_elements(new.abonos) a;
  else
    new.monto_pagado := 0;
  end if;
  return new;
end $$;

drop trigger if exists trg_invoices_monto_pagado on public.invoices;
create trigger trg_invoices_monto_pagado
  before insert or update of abonos, estado, total on public.invoices
  for each row execute function public.invoices_calcular_monto_pagado();

-- Facturas pagadas de antes: monto_pagado = total.
update public.invoices set monto_pagado = total where estado = 'pagada' and monto_pagado = 0;
