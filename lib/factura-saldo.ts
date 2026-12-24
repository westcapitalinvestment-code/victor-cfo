// Pagos parciales (migración 0244, 24 dic 2026). Una sola fuente de verdad para "cuánto se ha pagado"
// y "cuánto falta" de una factura, para que la lista, el detalle, el PDF, el portal del cliente y los
// reportes digan lo mismo.

export type Abono = { id: string; monto: number; fecha: string; metodo: string };

type FacturaMin = {
  estado: string;
  total: number | string | null;
  monto_pagado?: number | string | null;
  abonos?: Abono[] | null;
  fecha_pago?: string | null;
  fecha_emision?: string | null;
};

const r2 = (n: number) => Math.round(n * 100) / 100;

export function abonosDe(f: FacturaMin): Abono[] {
  return Array.isArray(f.abonos) ? f.abonos.filter((a) => a && Number(a.monto) > 0) : [];
}

/** Lo que el cliente ya pagó de esta factura. */
export function pagadoDe(f: FacturaMin): number {
  if (f.estado === "anulada") return 0;
  // Pagada = pagó todo, aunque el último pedazo haya entrado por Stripe/ATH sin quedar como abono.
  if (f.estado === "pagada") return r2(Number(f.total ?? 0));
  const ab = abonosDe(f);
  if (ab.length > 0) return r2(ab.reduce((s, a) => s + Number(a.monto), 0));
  return r2(Number(f.monto_pagado ?? 0));
}

/** Lo que falta por cobrar (0 si está pagada o anulada). */
export function saldoDe(f: FacturaMin): number {
  if (f.estado === "pagada" || f.estado === "anulada") return 0;
  return Math.max(0, r2(Number(f.total ?? 0) - pagadoDe(f)));
}

/** Tiene pagos pero todavía queda balance. */
export function esParcial(f: FacturaMin): boolean {
  return f.estado !== "pagada" && f.estado !== "anulada" && pagadoDe(f) > 0 && saldoDe(f) > 0;
}

/** Cada cobro con su fecha, para contar el ingreso el día que de verdad entró. */
export function cobrosDe(f: FacturaMin): { monto: number; fecha: string }[] {
  if (f.estado === "anulada") return [];
  const ab = abonosDe(f).map((a) => ({ monto: Number(a.monto), fecha: a.fecha }));
  if (f.estado !== "pagada") return ab;
  const fechaFinal = f.fecha_pago ?? f.fecha_emision ?? "";
  const resto = r2(Number(f.total ?? 0) - ab.reduce((s, a) => s + a.monto, 0));
  // Lo que faltaba se cobró por otra vía (Stripe, ATH, conciliación) el día que se marcó pagada.
  return resto > 0.004 ? [...ab, { monto: resto, fecha: fechaFinal }] : ab.length ? ab : [{ monto: Number(f.total ?? 0), fecha: fechaFinal }];
}

/** id para un abono nuevo. */
export function nuevoIdAbono(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/**
 * Lo que hay que guardar en invoices al registrar/corregir/borrar abonos. Si los abonos ya suman el
 * total, la factura queda pagada con el método y la fecha del último pago; si no, queda por cobrar.
 */
export function cambiosPorAbonos(
  f: { estado: string; total: number | string | null },
  lista: Abono[]
): { cambios: Record<string, unknown>; completa: boolean; ultimo: Abono | null } {
  const limpia = lista
    .map((a) => ({ ...a, monto: r2(Number(a.monto)) }))
    .filter((a) => a.monto > 0)
    .sort((a, b) => a.fecha.localeCompare(b.fecha));
  const suma = limpia.reduce((s, a) => s + a.monto, 0);
  const completa = limpia.length > 0 && suma >= Number(f.total ?? 0) - 0.004;
  const ultimo = limpia[limpia.length - 1] ?? null;
  const estadoPendiente = f.estado === "pagada" || f.estado === "borrador" ? "enviada" : f.estado;
  const cambios: Record<string, unknown> =
    completa && ultimo
      ? { abonos: limpia, estado: "pagada", metodo_pago: ultimo.metodo, fecha_pago: ultimo.fecha }
      : { abonos: limpia.length ? limpia : null, estado: estadoPendiente, metodo_pago: null, fecha_pago: null };
  return { cambios, completa, ultimo };
}
