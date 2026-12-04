import type { SupabaseClient } from "@supabase/supabase-js";

// Reporte de fugas (5 dic 2026, Joel): lo que se le va a un negocio sin darse
// cuenta, sacado de sus movimientos de banco y de sus facturas en VICTOR.
//   - Cobros fijos y suscripciones (se repiten 3+ meses): cuánto cuestan al año
//     y cuáles subieron de precio.
//   - Cargos del banco e intereses.
//   - Cobros duplicados (mismo comercio y monto en ≤3 días).
//   - Gastos que suben (últimos 3 meses vs. los 3 anteriores).
//   - Facturas enviadas y sin cobrar.
// Ojo: las reclamaciones médicas NO se ven aquí (el banco solo trae el depósito
// neto del plan); eso es otro módulo con los reportes del sistema de facturación.

type Tx = { description_raw: string; amount: number; fecha: string; tipo_flujo: string | null; category: string | null };

export type Recurrente = {
  nombre: string;
  montoTipico: number;
  meses: number;
  ultimo: string;
  anual: number;
  subio: { de: number; a: number } | null;
};
export type Cargo = { tipo: "banco" | "intereses"; descripcion: string; veces: number; total: number };
export type Duplicado = { nombre: string; monto: number; fechas: [string, string] };
export type Sube = { nombre: string; antes: number; ahora: number };
export type Factura = { numero: string; cliente: string | null; total: number; vence: string | null; diasVencida: number };

export type ReporteFugas = {
  desde: string | null;
  hasta: string;
  mesesCubiertos: number;
  movimientos: number;
  recurrentes: Recurrente[];
  recurrentesAnual: number;
  cargos: Cargo[];
  cargosAnual: number;
  duplicados: Duplicado[];
  duplicadosTotal: number;
  suben: Sube[];
  subenMensual: number;
  facturas: Factura[];
  porCobrar: number;
  vencido: number;
  fugaAnualEstimada: number; // cargos + intereses + duplicados + aumentos (anualizados)
};

const RX_BANCO =
  /(service charge|monthly (service )?fee|maintenance fee|account fee|overdraft|od fee|nsf|insufficient|returned item|late (fee|charge)|wire fee|atm fee|foreign transaction|annual fee|cargo (por )?servicio|cargo mensual|cargo de mantenimiento|sobregiro|fondos insuficientes|recargo|cuota anual|comision)/i;
const RX_INTERES = /(interest charge|finance charge|purchase interest|cash advance interest|interes|cargo financiero)/i;

const RUIDO = new Set([
  "pos", "purchase", "debit", "card", "visa", "mastercard", "ach", "pmt", "payment", "pago", "compra", "recurring", "autopay",
  "www", "com", "inc", "llc", "corp", "co", "the", "online", "web", "dbt", "chk", "checkcard", "pr", "us", "usa", "san", "juan",
]);

export function nombreComercio(desc: string): string {
  const palabras = desc
    .toLowerCase()
    .replace(/[0-9#*_.,:/\\\-()'"]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1 && !RUIDO.has(w));
  return palabras.slice(0, 3).join(" ") || desc.toLowerCase().slice(0, 20);
}

function mediana(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function dias(a: string, b: string): number {
  return Math.abs(new Date(`${a}T00:00:00Z`).getTime() - new Date(`${b}T00:00:00Z`).getTime()) / 86_400_000;
}

function titulo(s: string): string {
  return s.replace(/\b\w/g, (c) => c.toUpperCase());
}

async function traerTransacciones(supabase: SupabaseClient, ownerId: string, entIds: string[], desde: string): Promise<Tx[]> {
  const out: Tx[] = [];
  for (let i = 0; i < 20; i++) {
    const { data, error } = await supabase
      .from("transactions")
      .select("description_raw, amount, fecha, tipo_flujo, category")
      .eq("owner_id", ownerId)
      .in("entity_id", entIds)
      .eq("es_duplicada", false)
      .gte("fecha", desde)
      .order("fecha", { ascending: true })
      .range(i * 1000, i * 1000 + 999);
    if (error || !data) break;
    out.push(...(data as Tx[]));
    if (data.length < 1000) break;
  }
  return out;
}

export async function calcularFugas(supabase: SupabaseClient, ownerId: string, entIds: string[], hoy = new Date()): Promise<ReporteFugas> {
  const hasta = hoy.toISOString().slice(0, 10);
  const desde12 = new Date(hoy.getTime() - 365 * 86_400_000).toISOString().slice(0, 10);
  const txs = entIds.length ? await traerTransacciones(supabase, ownerId, entIds, desde12) : [];
  const gastos = txs.filter((t) => (t.tipo_flujo ?? "gasto") === "gasto" && Math.abs(Number(t.amount)) > 0);
  const desde = txs[0]?.fecha ?? null;
  const mesesCubiertos = desde ? Math.max(1, Math.round(dias(desde, hasta) / 30.4)) : 0;
  const factorAnual = mesesCubiertos ? 12 / mesesCubiertos : 0;

  // --- cargos del banco e intereses ---
  const cargosMap = new Map<string, Cargo>();
  const restantes: Tx[] = [];
  for (const t of gastos) {
    const tipo = RX_INTERES.test(t.description_raw) ? "intereses" : RX_BANCO.test(t.description_raw) ? "banco" : null;
    if (!tipo) {
      restantes.push(t);
      continue;
    }
    const k = `${tipo}:${nombreComercio(t.description_raw)}`;
    const c = cargosMap.get(k) ?? { tipo, descripcion: t.description_raw.slice(0, 60), veces: 0, total: 0 };
    c.veces++;
    c.total += Math.abs(Number(t.amount));
    cargosMap.set(k, c);
  }
  const cargos = [...cargosMap.values()].sort((a, b) => b.total - a.total);
  const cargosTotal = cargos.reduce((s, c) => s + c.total, 0);

  // --- agrupar por comercio ---
  const porComercio = new Map<string, Tx[]>();
  for (const t of restantes) {
    const k = nombreComercio(t.description_raw);
    const arr = porComercio.get(k) ?? [];
    arr.push(t);
    porComercio.set(k, arr);
  }

  // --- cobros fijos / suscripciones ---
  const recurrentes: Recurrente[] = [];
  const esRecurrente = new Set<string>();
  for (const [k, arr] of porComercio) {
    const meses = new Set(arr.map((t) => t.fecha.slice(0, 7)));
    if (meses.size < 3) continue;
    const montos = arr.map((t) => Math.abs(Number(t.amount)));
    const med = mediana(montos);
    if (med < 3) continue;
    const parecidos = montos.filter((m) => Math.abs(m - med) / med <= 0.2).length;
    if (parecidos / montos.length < 0.6) continue; // montos muy distintos: no es una suscripción
    esRecurrente.add(k);
    const primero = Math.abs(Number(arr[0].amount));
    const ultimo = Math.abs(Number(arr[arr.length - 1].amount));
    const porMes = arr.length / meses.size;
    recurrentes.push({
      nombre: titulo(k),
      montoTipico: med,
      meses: meses.size,
      ultimo: arr[arr.length - 1].fecha,
      anual: med * Math.min(porMes, 4.5) * 12,
      subio: ultimo > primero * 1.05 && ultimo - primero >= 1 ? { de: primero, a: ultimo } : null,
    });
  }
  recurrentes.sort((a, b) => b.anual - a.anual);
  const recurrentesAnual = recurrentes.reduce((s, r) => s + r.anual, 0);
  const aumentosAnual = recurrentes.reduce((s, r) => s + (r.subio ? (r.subio.a - r.subio.de) * 12 : 0), 0);

  // --- duplicados (mismo comercio, mismo monto, ≤3 días) ---
  const duplicados: Duplicado[] = [];
  for (const [k, arr] of porComercio) {
    for (let i = 1; i < arr.length; i++) {
      const a = arr[i - 1];
      const b = arr[i];
      const m = Math.abs(Number(b.amount));
      if (m < 5 || Math.abs(Math.abs(Number(a.amount)) - m) > 0.009) continue;
      if (dias(a.fecha, b.fecha) > 3) continue;
      duplicados.push({ nombre: titulo(k), monto: m, fechas: [a.fecha, b.fecha] });
    }
  }
  duplicados.sort((a, b) => b.monto - a.monto);
  const duplicadosTotal = duplicados.reduce((s, d) => s + d.monto, 0);

  // --- gastos que suben: últimos 3 meses completos vs. los 3 anteriores ---
  const mesActual = hasta.slice(0, 7);
  const mesesOrden = Array.from(new Set(gastos.map((t) => t.fecha.slice(0, 7)))).filter((m) => m < mesActual).sort();
  const suben: Sube[] = [];
  if (mesesOrden.length >= 6) {
    const recientes = new Set(mesesOrden.slice(-3));
    const previos = new Set(mesesOrden.slice(-6, -3));
    const tot = new Map<string, { antes: number; ahora: number }>();
    for (const t of gastos) {
      const mes = t.fecha.slice(0, 7);
      if (!recientes.has(mes) && !previos.has(mes)) continue;
      const k = t.category || titulo(nombreComercio(t.description_raw));
      const v = tot.get(k) ?? { antes: 0, ahora: 0 };
      if (recientes.has(mes)) v.ahora += Math.abs(Number(t.amount)) / 3;
      else v.antes += Math.abs(Number(t.amount)) / 3;
      tot.set(k, v);
    }
    for (const [nombre, v] of tot) {
      if (v.antes >= 50 && v.ahora > v.antes * 1.25 && v.ahora - v.antes >= 100) suben.push({ nombre, antes: v.antes, ahora: v.ahora });
    }
    suben.sort((a, b) => b.ahora - b.antes - (a.ahora - a.antes));
  }
  const subenMensual = suben.reduce((s, x) => s + (x.ahora - x.antes), 0);

  // --- facturas sin cobrar ---
  let facturas: Factura[] = [];
  if (entIds.length) {
    const { data: inv } = await supabase
      .from("invoices")
      .select("numero, total, fecha_vencimiento, estado, anulada_en, clients(name)")
      .eq("owner_id", ownerId)
      .in("entity_id", entIds)
      .in("estado", ["enviada", "vista", "vencida"])
      .is("anulada_en", null)
      .order("fecha_vencimiento", { ascending: true });
    facturas = (inv ?? []).map((f) => {
      const cli = (f as { clients?: { name?: string } | { name?: string }[] | null }).clients;
      const nombre = Array.isArray(cli) ? cli[0]?.name : cli?.name;
      const vence = (f.fecha_vencimiento as string | null) ?? null;
      return {
        numero: String(f.numero),
        cliente: nombre ?? null,
        total: Number(f.total) || 0,
        vence,
        diasVencida: vence && vence < hasta ? Math.round(dias(vence, hasta)) : 0,
      };
    });
  }
  const porCobrar = facturas.reduce((s, f) => s + f.total, 0);
  const vencido = facturas.filter((f) => f.diasVencida > 0).reduce((s, f) => s + f.total, 0);

  return {
    desde,
    hasta,
    mesesCubiertos,
    movimientos: txs.length,
    recurrentes: recurrentes.slice(0, 20),
    recurrentesAnual,
    cargos,
    cargosAnual: cargosTotal * factorAnual,
    duplicados: duplicados.slice(0, 20),
    duplicadosTotal,
    suben: suben.slice(0, 10),
    subenMensual,
    facturas,
    porCobrar,
    vencido,
    fugaAnualEstimada: cargosTotal * factorAnual + duplicadosTotal * factorAnual + aumentosAnual + subenMensual * 12,
  };
}
