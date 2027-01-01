import type Anthropic from "@anthropic-ai/sdk";
import type { createClient } from "@/lib/supabase/server";
import { fechaHoyPR, diasHastaPR } from "@/lib/hora-pr";

// ============================================================================
// VICTOR como CFO de verdad (1 ene 2027). Pedido de Joel: "eso es lo que se
// supone que él haga... entre él y yo creemos un plan porque él conoce mis
// finanzas". Ese día Joel descubrió con Claude (no con VICTOR) que:
//   - debía 2 meses de 3 tarjetas y VICTOR nunca se lo dijo (VICTOR solo veía
//     la deuda total, no pago mínimo, vencimiento ni atrasos);
//   - en enero los clientes pagan tarde y AMEX vencía el 6 sin dinero para
//     cubrirlo (VICTOR no tenía calendario de flujo de caja);
//   - ~$22k de gastos personales salieron de la cuenta de VIP en 2026 sin una
//     sola alerta;
//   - $5,700 en pagos devueltos y ~$8,700 en intereses en el año;
//   - no existía un "plan" guardado (reglas, presupuesto, sueldo fijo, orden
//     de pago de deudas) contra el cual VICTOR pudiera medir cada mes.
// Este módulo le da a VICTOR esas piezas como herramientas. Todo es cálculo
// del backend (regla de la casa: Claude comunica, el backend calcula).
// ============================================================================

type Supa = ReturnType<typeof createClient>;
type ToolResult = { ok: boolean; message: string };

const $ = (n: number) =>
  `${n < 0 ? "-" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function sumarDias(fechaISO: string, dias: number): string {
  const d = new Date(`${fechaISO}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

function ultimoDiaMes(anio: number, mes0: number): number {
  return new Date(Date.UTC(anio, mes0 + 1, 0)).getUTCDate();
}

// Próxima fecha (>= desde) en que cae el día `dia` del mes; si el mes no
// tiene ese día (ej. 31 en febrero) usa el último día del mes.
function proximaFechaDia(dia: number, desdeISO: string): string {
  const d = new Date(`${desdeISO}T00:00:00Z`);
  for (let i = 0; i < 3; i++) {
    const anio = d.getUTCFullYear();
    const mes0 = d.getUTCMonth() + i;
    const a = anio + Math.floor(mes0 / 12);
    const m = ((mes0 % 12) + 12) % 12;
    const diaReal = Math.min(dia, ultimoDiaMes(a, m));
    const f = new Date(Date.UTC(a, m, diaReal)).toISOString().slice(0, 10);
    if (f >= desdeISO) return f;
  }
  return desdeISO;
}

function parseApr(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const m = v.replace(",", ".").match(/(\d+(\.\d+)?)/);
    if (m) return Number(m[1]);
  }
  return null;
}

function num(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}

const RE_INTERES = /INTEREST|FINANCE CHARGE|INTERES|INTERÉS|RECARGO|MORA|LATE FEE/i;
const RE_DEVUELTO = /\bNSF\b|INSUFFICIENT|FALTA DE FONDOS|FONDOS INSUF|DEVUEL|RETURN(ED)? (ITEM|PAYMENT|CHECK)|PAGO DEVUELTO|OVERDRAFT|SOBREGIRO|RETURNED/i;

// Categorías que casi nunca son gasto legítimo de un negocio. "seguro" = casi
// seguro personal; "posible" = puede ser de negocio (seguro médico del dueño
// pagado por la corporación, educación continua), VICTOR pregunta.
const RE_PERSONAL_SEGURO =
  /supermercado|ropa|restaurantes y comida|cuidado personal|mascota|vivienda|hipoteca|ahorro e inversi|trading|inversiones personales|entretenimiento|pr[eé]stamos? estudiant|volleyball|colegio|escuela|mesada|juguet/i;
const RE_PERSONAL_POSIBLE = /salud y seguros|seguros \(auto|educaci[oó]n|regalos|donaci/i;

// ----------------------------------------------------------------------------
// Entidades
// ----------------------------------------------------------------------------
async function nombresEntidades(supabase: Supa, ownerId: string): Promise<Map<string, string>> {
  const { data } = await supabase.from("business_entities").select("id, name").eq("owner_id", ownerId);
  return new Map(((data ?? []) as Array<{ id: string; name: string }>).map((e) => [e.id, e.name]));
}

async function entidadPorNombre(
  supabase: Supa,
  ownerId: string,
  pista: unknown
): Promise<{ ok: true; entityId: string | null; todas: boolean; label: string } | { ok: false; message: string }> {
  const p = typeof pista === "string" ? pista.trim().toLowerCase() : "";
  if (!p || p === "personal") return { ok: true, entityId: null, todas: false, label: "Personal" };
  if (["todas", "todo", "todo junto", "personal y negocio"].includes(p)) return { ok: true, entityId: null, todas: true, label: "Personal + negocios" };
  const ents = await nombresEntidades(supabase, ownerId);
  const match = Array.from(ents.entries()).filter(([, n]) => n.toLowerCase().includes(p));
  if (match.length === 1) return { ok: true, entityId: match[0][0], todas: false, label: match[0][1] };
  if (match.length > 1) return { ok: false, message: `Hay varias entidades parecidas a "${pista}" (${match.map((m) => m[1]).join(", ")}). Pregúntale cuál.` };
  return { ok: false, message: `No encontré una entidad parecida a "${pista}". Entidades: ${Array.from(ents.values()).join(", ") || "ninguna"}.` };
}

// ----------------------------------------------------------------------------
// 1. DEUDAS REALES
// ----------------------------------------------------------------------------
export type DeudaCfo = {
  clave: string;
  nombre: string;
  origen: "plaid" | "manual" | "lista";
  entidad: string; // "Personal" o nombre del negocio
  esNegocio: boolean;
  saldo: number;
  apr: number | null;
  pagoMinimo: number | null;
  fechaVencimiento: string | null;
  diasParaVencer: number | null;
  montoVencido: number | null;
  ultimoPago: { fecha: string; monto: number } | null;
  diasSinPago: number | null;
  intereses90: number;
  posibleAtraso: boolean;
  razonesAtraso: string[];
  datosDesde: string | null; // fecha del último estado de cuenta leído
};

type FilaCuenta = {
  id: string;
  name: string | null;
  nickname?: string | null;
  mask: string | null;
  type: string | null;
  subtype: string | null;
  current_balance: number | null;
  entity_id: string | null;
  es_negocio: boolean | null;
};

export async function cargarDeudas(supabase: Supa, ownerId: string): Promise<DeudaCfo[]> {
  const hoy = fechaHoyPR();
  const hace90 = sumarDias(hoy, -90);
  const ents = await nombresEntidades(supabase, ownerId);

  const [plaidRes, manualRes, listaRes] = await Promise.all([
    supabase
      .from("plaid_accounts")
      .select("plaid_account_id, name, nickname, mask, type, subtype, current_balance, entity_id, es_negocio")
      .eq("owner_id", ownerId)
      .in("type", ["credit", "loan"]),
    supabase
      .from("manual_accounts")
      .select("id, name, mask, type, subtype, current_balance, entity_id, es_negocio")
      .eq("owner_id", ownerId)
      .in("type", ["credit", "loan"]),
    supabase.from("deudas_plan").select("*").eq("owner_id", ownerId),
  ]);

  const cuentas: Array<FilaCuenta & { origen: "plaid" | "manual" }> = [
    ...((plaidRes.data ?? []) as Array<Record<string, unknown>>).map((c) => ({
      id: String(c.plaid_account_id),
      name: (c.name as string) ?? null,
      nickname: (c.nickname as string) ?? null,
      mask: (c.mask as string) ?? null,
      type: (c.type as string) ?? null,
      subtype: (c.subtype as string) ?? null,
      current_balance: num(c.current_balance),
      entity_id: (c.entity_id as string) ?? null,
      es_negocio: (c.es_negocio as boolean) ?? null,
      origen: "plaid" as const,
    })),
    ...((manualRes.data ?? []) as Array<Record<string, unknown>>).map((c) => ({
      id: String(c.id),
      name: (c.name as string) ?? null,
      mask: (c.mask as string) ?? null,
      type: (c.type as string) ?? null,
      subtype: (c.subtype as string) ?? null,
      current_balance: num(c.current_balance),
      entity_id: (c.entity_id as string) ?? null,
      es_negocio: (c.es_negocio as boolean) ?? null,
      origen: "manual" as const,
    })),
  ];

  const plaidIds = cuentas.filter((c) => c.origen === "plaid").map((c) => c.id);
  const manualIds = cuentas.filter((c) => c.origen === "manual").map((c) => c.id);

  const [estadosRes, txPlaidRes, txManualRes] = await Promise.all([
    supabase
      .from("statement_uploads")
      .select("plaid_account_id, manual_account_id, metadata_extraida, created_at")
      .eq("owner_id", ownerId)
      .not("metadata_extraida", "is", null)
      .order("created_at", { ascending: false })
      .limit(200),
    plaidIds.length
      ? supabase
          .from("transactions")
          .select("plaid_account_id, amount, fecha, description_raw")
          .eq("owner_id", ownerId)
          .eq("es_duplicada", false)
          .in("plaid_account_id", plaidIds)
          .gte("fecha", hace90)
      : Promise.resolve({ data: [] as Array<Record<string, unknown>> }),
    manualIds.length
      ? supabase
          .from("transactions")
          .select("manual_account_id, amount, fecha, description_raw")
          .eq("owner_id", ownerId)
          .eq("es_duplicada", false)
          .in("manual_account_id", manualIds)
          .gte("fecha", hace90)
      : Promise.resolve({ data: [] as Array<Record<string, unknown>> }),
  ]);

  // Último estado de cuenta con metadata por cuenta.
  const metaPorCuenta = new Map<string, { meta: Record<string, unknown>; fecha: string }>();
  for (const e of (estadosRes.data ?? []) as Array<Record<string, unknown>>) {
    const k = String(e.plaid_account_id ?? e.manual_account_id ?? "");
    if (!k || metaPorCuenta.has(k)) continue;
    metaPorCuenta.set(k, { meta: (e.metadata_extraida as Record<string, unknown>) ?? {}, fecha: String(e.created_at).slice(0, 10) });
  }

  const txPorCuenta = new Map<string, Array<{ amount: number; fecha: string; desc: string }>>();
  for (const t of [...((txPlaidRes.data ?? []) as Array<Record<string, unknown>>), ...((txManualRes.data ?? []) as Array<Record<string, unknown>>)]) {
    const k = String(t.plaid_account_id ?? t.manual_account_id ?? "");
    if (!txPorCuenta.has(k)) txPorCuenta.set(k, []);
    txPorCuenta.get(k)!.push({ amount: Number(t.amount), fecha: String(t.fecha), desc: String(t.description_raw ?? "") });
  }

  const lista = (listaRes.data ?? []) as Array<Record<string, unknown>>;
  const usadasLista = new Set<string>();
  const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]/g, "");

  const out: DeudaCfo[] = [];
  for (const c of cuentas) {
    const nombre = `${c.nickname || c.name || "Cuenta"}${c.mask ? ` ···${c.mask}` : ""}`;
    const info = metaPorCuenta.get(c.id);
    const meta = info?.meta ?? {};
    const txs = txPorCuenta.get(c.id) ?? [];

    // Si el usuario también la tiene escrita en su lista de Deudas, esa fila
    // completa lo que falte (APR, mínimo, día de vencimiento, atraso).
    const filaLista = lista.find((l) => {
      const n = norm(String(l.nombre ?? ""));
      const a = norm(c.nickname || c.name || "");
      return n.length >= 3 && a.length >= 3 && (a.includes(n) || n.includes(a) || (c.mask ? n.includes(c.mask) : false));
    });
    if (filaLista) usadasLista.add(String(filaLista.id));

    const apr = parseApr(meta.apr) ?? (filaLista ? parseApr(filaLista.apr) : null);
    const pagoMinimo = num(meta.pago_minimo) ?? (filaLista ? num(filaLista.pago_minimo) : null);
    const montoVencido = num(meta.monto_vencido) ?? (filaLista ? num(filaLista.monto_vencido) : null);
    let fechaVencimiento: string | null = typeof meta.fecha_vencimiento === "string" && /^\d{4}-\d{2}-\d{2}$/.test(meta.fecha_vencimiento) ? meta.fecha_vencimiento : null;
    const diaLista = filaLista ? num(filaLista.dia_vencimiento) : null;
    if ((!fechaVencimiento || fechaVencimiento < sumarDias(hoy, -20)) && diaLista && diaLista >= 1 && diaLista <= 31) {
      fechaVencimiento = proximaFechaDia(diaLista, sumarDias(hoy, -5));
    }

    const pagos = txs.filter((t) => t.amount < 0).sort((a, b) => (a.fecha < b.fecha ? 1 : -1));
    const ultimoPago = pagos[0] ? { fecha: pagos[0].fecha, monto: Math.abs(pagos[0].amount) } : null;
    const diasSinPago = ultimoPago ? -diasHastaPR(ultimoPago.fecha) : txs.length > 0 ? 90 : null;
    const intereses90 = txs.filter((t) => t.amount > 0 && RE_INTERES.test(t.desc)).reduce((s, t) => s + t.amount, 0);

    const saldo = Math.abs(Number(c.current_balance ?? meta.balance_nuevo ?? 0));
    const razones: string[] = [];
    if (montoVencido && montoVencido > 0) razones.push(`el estado dice ${$(montoVencido)} vencido`);
    if (saldo > 0 && diasSinPago !== null && diasSinPago > 40) razones.push(ultimoPago ? `último pago hace ${diasSinPago} días` : "sin pagos en 90 días");
    if (pagoMinimo && saldo > 0 && pagoMinimo > saldo * 0.06 && saldo > 1000) razones.push(`el mínimo (${$(pagoMinimo)}) es ${Math.round((pagoMinimo / saldo) * 100)}% del balance — suele incluir lo atrasado`);
    if (fechaVencimiento && diasHastaPR(fechaVencimiento) < 0 && (!ultimoPago || ultimoPago.fecha < fechaVencimiento)) razones.push(`venció el ${fechaVencimiento} y no veo pago después`);

    out.push({
      clave: `${c.origen}:${c.id}`,
      nombre,
      origen: c.origen,
      entidad: c.entity_id ? ents.get(c.entity_id) ?? "Negocio" : c.es_negocio ? "Negocio" : "Personal",
      esNegocio: !!(c.entity_id || c.es_negocio),
      saldo,
      apr,
      pagoMinimo,
      fechaVencimiento,
      diasParaVencer: fechaVencimiento ? diasHastaPR(fechaVencimiento) : null,
      montoVencido,
      ultimoPago,
      diasSinPago,
      intereses90: Math.round(intereses90 * 100) / 100,
      posibleAtraso: razones.length > 0 && saldo > 0,
      razonesAtraso: razones,
      datosDesde: info?.fecha ?? null,
    });
  }

  // Deudas escritas a mano que no son ninguna cuenta (préstamo del carro,
  // préstamo estudiantil, una tarjeta que no ha conectado).
  for (const l of lista) {
    if (usadasLista.has(String(l.id))) continue;
    const dia = num(l.dia_vencimiento);
    const fv = dia && dia >= 1 && dia <= 31 ? proximaFechaDia(dia, sumarDias(hoy, -5)) : null;
    const mv = num(l.monto_vencido);
    out.push({
      clave: `lista:${l.id}`,
      nombre: String(l.nombre),
      origen: "lista",
      entidad: l.es_negocio ? "Negocio" : "Personal",
      esNegocio: !!l.es_negocio,
      saldo: Number(l.saldo ?? 0),
      apr: parseApr(l.apr),
      pagoMinimo: num(l.pago_minimo),
      fechaVencimiento: fv,
      diasParaVencer: fv ? diasHastaPR(fv) : null,
      montoVencido: mv,
      ultimoPago: null,
      diasSinPago: null,
      intereses90: 0,
      posibleAtraso: !!(mv && mv > 0),
      razonesAtraso: mv && mv > 0 ? [`anotaste ${$(mv)} atrasado`] : [],
      datosDesde: l.updated_at ? String(l.updated_at).slice(0, 10) : null,
    });
  }

  return out.filter((d) => d.saldo > 0 || (d.montoVencido ?? 0) > 0);
}

// Orden de pago: primero lo atrasado (para que no llegue a 90 días), después
// avalancha (APR más alto). Las de APR desconocido van al final y se marcan.
export function ordenarDeudas(ds: DeudaCfo[]): DeudaCfo[] {
  return [...ds].sort((a, b) => {
    if (a.posibleAtraso !== b.posibleAtraso) return a.posibleAtraso ? -1 : 1;
    const aa = a.apr ?? -1;
    const bb = b.apr ?? -1;
    if (aa !== bb) return bb - aa;
    return a.saldo - b.saldo;
  });
}

function lineaDeuda(d: DeudaCfo, i: number): string {
  const partes = [
    `${i + 1}. ${d.nombre} (${d.entidad}) — balance ${$(d.saldo)}`,
    d.apr !== null ? `APR ${d.apr}%` : "APR desconocido",
    d.pagoMinimo !== null ? `mínimo ${$(d.pagoMinimo)}` : "mínimo desconocido",
    d.fechaVencimiento ? `vence ${d.fechaVencimiento} (${d.diasParaVencer! >= 0 ? `en ${d.diasParaVencer} días` : `hace ${-d.diasParaVencer!} días`})` : "vencimiento desconocido",
  ];
  if (d.ultimoPago) partes.push(`último pago ${$(d.ultimoPago.monto)} el ${d.ultimoPago.fecha}`);
  if (d.intereses90 > 0) partes.push(`intereses últimos 90 días ${$(d.intereses90)}`);
  let s = partes.join(" · ");
  if (d.posibleAtraso) s += `\n   ⚠ POSIBLE ATRASO: ${d.razonesAtraso.join("; ")}`;
  if (d.datosDesde) s += `\n   (datos del estado de cuenta subido el ${d.datosDesde})`;
  return s;
}

// ----------------------------------------------------------------------------
// 2. CALENDARIO DE FLUJO DE CAJA
// ----------------------------------------------------------------------------
type Evento = { fecha: string; concepto: string; monto: number; tipo: "ingreso" | "gasto"; fuente: string; sugerido?: boolean };

export async function proyectarFlujo(
  supabase: Supa,
  ownerId: string,
  alcance: { entityId: string | null; todas: boolean },
  dias: number
): Promise<{ saldoInicial: number; eventos: Evento[]; minimo: { fecha: string; saldo: number }; primerNegativo: string | null; cuentas: number; sinPatrones: boolean }> {
  const hoy = fechaHoyPR();
  const hasta = sumarDias(hoy, dias);

  // Saldo líquido del alcance.
  let qp = supabase.from("plaid_accounts").select("current_balance, entity_id, es_negocio").eq("owner_id", ownerId).eq("type", "depository");
  let qm = supabase.from("manual_accounts").select("current_balance, entity_id, es_negocio").eq("owner_id", ownerId).eq("type", "depository");
  if (!alcance.todas) {
    if (alcance.entityId) {
      qp = qp.eq("entity_id", alcance.entityId);
      qm = qm.eq("entity_id", alcance.entityId);
    } else {
      qp = qp.is("entity_id", null);
      qm = qm.is("entity_id", null);
    }
  }
  let qPat = supabase
    .from("patrones_recurrentes")
    .select("tipo, contraparte, monto_esperado, monto_min, monto_max, frecuencia, dia_mes_esperado, dias_mes_adicional, estado, ultima_vez_visto, entity_id")
    .eq("owner_id", ownerId)
    .in("estado", ["confirmado", "sugerido"]);
  if (!alcance.todas) qPat = alcance.entityId ? qPat.eq("entity_id", alcance.entityId) : qPat.is("entity_id", null);

  const [pRes, mRes, patRes, deudas] = await Promise.all([qp, qm, qPat, cargarDeudas(supabase, ownerId)]);
  const cuentasLiq = [...((pRes.data ?? []) as Array<Record<string, unknown>>), ...((mRes.data ?? []) as Array<Record<string, unknown>>)].filter(
    (c) => alcance.todas || alcance.entityId || !c.es_negocio
  );
  const saldoInicial = cuentasLiq.reduce((s, c) => s + Number(c.current_balance ?? 0), 0);

  const eventos: Evento[] = [];
  const patrones = (patRes.data ?? []) as Array<Record<string, unknown>>;
  for (const p of patrones) {
    const monto = num(p.monto_esperado) ?? (num(p.monto_min) !== null && num(p.monto_max) !== null ? (num(p.monto_min)! + num(p.monto_max)!) / 2 : null);
    if (!monto) continue;
    const tipo = p.tipo === "ingreso" ? "ingreso" : "gasto";
    const base = { concepto: String(p.contraparte), monto: Math.abs(monto), tipo, fuente: "patrón", sugerido: p.estado === "sugerido" } as const;
    const diasMes = [num(p.dia_mes_esperado), p.frecuencia === "quincenal" ? num(p.dias_mes_adicional) : null].filter((d): d is number => !!d && d >= 1 && d <= 31);
    if ((p.frecuencia === "mensual" || p.frecuencia === "quincenal" || p.frecuencia === "personalizado") && diasMes.length) {
      for (const d of diasMes) {
        let f = proximaFechaDia(d, hoy);
        while (f <= hasta) {
          eventos.push({ ...base, fecha: f });
          f = proximaFechaDia(d, sumarDias(f, 1));
        }
      }
    } else if (p.frecuencia === "semanal" || p.frecuencia === "quincenal") {
      const paso = p.frecuencia === "semanal" ? 7 : 14;
      let f = typeof p.ultima_vez_visto === "string" ? sumarDias(p.ultima_vez_visto, paso) : sumarDias(hoy, paso);
      while (f < hoy) f = sumarDias(f, paso);
      while (f <= hasta) {
        eventos.push({ ...base, fecha: f });
        f = sumarDias(f, paso);
      }
    }
  }

  // Pagos de deudas que vencen en el horizonte (solo las de este alcance, y
  // solo si no hay ya un patrón con un nombre parecido que las cubra).
  const nombresPat = patrones.map((p) => String(p.contraparte).toLowerCase());
  const entsMap = await nombresEntidades(supabase, ownerId);
  const labelAlcance = alcance.entityId ? entsMap.get(alcance.entityId) ?? "" : "Personal";
  for (const d of deudas) {
    if (!alcance.todas) {
      if (alcance.entityId ? d.entidad !== labelAlcance : d.esNegocio) continue;
    }
    if (!d.fechaVencimiento || !d.pagoMinimo) continue;
    const palabra = d.nombre.toLowerCase().split(/[\s·]+/)[0];
    if (palabra && nombresPat.some((n) => n.includes(palabra))) continue;
    let f = d.fechaVencimiento < hoy ? hoy : d.fechaVencimiento;
    let monto = d.pagoMinimo;
    while (f <= hasta) {
      eventos.push({ fecha: f, concepto: `Pago mínimo ${d.nombre}`, monto, tipo: "gasto", fuente: "deuda" });
      f = proximaFechaDia(Number(d.fechaVencimiento.slice(8, 10)), sumarDias(f, 20));
      monto = d.pagoMinimo; // los meses siguientes, el mínimo normal
    }
  }

  eventos.sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : a.tipo === "ingreso" ? -1 : 1));

  let saldo = saldoInicial;
  let minimo = { fecha: hoy, saldo };
  let primerNegativo: string | null = saldo < 0 ? hoy : null;
  for (const e of eventos) {
    saldo += e.tipo === "ingreso" ? e.monto : -e.monto;
    if (saldo < minimo.saldo) minimo = { fecha: e.fecha, saldo };
    if (saldo < 0 && !primerNegativo) primerNegativo = e.fecha;
  }

  return { saldoInicial, eventos, minimo, primerNegativo, cuentas: cuentasLiq.length, sinPatrones: patrones.length === 0 };
}

export async function pagosDevueltos(supabase: Supa, ownerId: string, dias: number): Promise<Array<{ fecha: string; desc: string; monto: number; entidad: string }>> {
  const desde = sumarDias(fechaHoyPR(), -dias);
  const [{ data }, ents] = await Promise.all([
    supabase.from("transactions").select("fecha, description_raw, amount, entity_id").eq("owner_id", ownerId).eq("es_duplicada", false).gte("fecha", desde),
    nombresEntidades(supabase, ownerId),
  ]);
  return ((data ?? []) as Array<Record<string, unknown>>)
    .filter((t) => RE_DEVUELTO.test(String(t.description_raw ?? "")))
    .map((t) => ({
      fecha: String(t.fecha),
      desc: String(t.description_raw),
      monto: Number(t.amount),
      entidad: t.entity_id ? ents.get(String(t.entity_id)) ?? "Negocio" : "Personal",
    }))
    .sort((a, b) => (a.fecha < b.fecha ? 1 : -1));
}

// ----------------------------------------------------------------------------
// 3. GASTOS PERSONALES PAGADOS DESDE EL NEGOCIO
// ----------------------------------------------------------------------------
export async function gastosPersonalesEnNegocio(
  supabase: Supa,
  ownerId: string,
  desde: string,
  hasta?: string
): Promise<{ total: number; seguros: number; posibles: number; porCategoria: Array<{ categoria: string; entidad: string; total: number; n: number; certeza: "personal" | "posible" }>; ejemplos: Array<{ fecha: string; desc: string; monto: number; categoria: string; entidad: string }> }> {
  let q = supabase
    .from("transactions")
    .select("fecha, description_raw, amount, entity_id, hacienda_category_id, tipo_flujo")
    .eq("owner_id", ownerId)
    .eq("es_duplicada", false)
    .not("entity_id", "is", null)
    .gt("amount", 0)
    .gte("fecha", desde);
  if (hasta) q = q.lte("fecha", hasta);
  const [{ data: txs }, { data: cats }, ents] = await Promise.all([
    q,
    supabase.from("hacienda_categories").select("id, nombre"),
    nombresEntidades(supabase, ownerId),
  ]);
  const catPorId = new Map(((cats ?? []) as Array<{ id: number; nombre: string }>).map((c) => [c.id, c.nombre]));
  const grupos = new Map<string, { categoria: string; entidad: string; total: number; n: number; certeza: "personal" | "posible" }>();
  const ejemplos: Array<{ fecha: string; desc: string; monto: number; categoria: string; entidad: string }> = [];
  let seguros = 0;
  let posibles = 0;
  for (const t of (txs ?? []) as Array<Record<string, unknown>>) {
    if (t.tipo_flujo === "transferencia") continue;
    const cat = t.hacienda_category_id != null ? catPorId.get(Number(t.hacienda_category_id)) ?? "" : "";
    if (!cat) continue;
    const certeza = RE_PERSONAL_SEGURO.test(cat) ? "personal" : RE_PERSONAL_POSIBLE.test(cat) ? "posible" : null;
    if (!certeza) continue;
    const entidad = ents.get(String(t.entity_id)) ?? "Negocio";
    const monto = Number(t.amount);
    const k = `${entidad}::${cat}`;
    if (!grupos.has(k)) grupos.set(k, { categoria: cat, entidad, total: 0, n: 0, certeza });
    const g = grupos.get(k)!;
    g.total += monto;
    g.n += 1;
    if (certeza === "personal") seguros += monto;
    else posibles += monto;
    ejemplos.push({ fecha: String(t.fecha), desc: String(t.description_raw ?? ""), monto, categoria: cat, entidad });
  }
  ejemplos.sort((a, b) => b.monto - a.monto);
  return {
    total: Math.round((seguros + posibles) * 100) / 100,
    seguros: Math.round(seguros * 100) / 100,
    posibles: Math.round(posibles * 100) / 100,
    porCategoria: Array.from(grupos.values()).sort((a, b) => b.total - a.total),
    ejemplos: ejemplos.slice(0, 12),
  };
}

// ----------------------------------------------------------------------------
// 4. MI PLAN
// ----------------------------------------------------------------------------
export type PlanFinanciero = {
  meta_principal?: string;
  metas?: Array<{ texto: string; fecha?: string; monto?: number }>;
  reglas?: string[];
  sueldo_fijo?: { monto: number; frecuencia: "quincenal" | "mensual"; desde_entidad?: string; notas?: string };
  presupuesto?: Array<{ categoria: string; monto_mensual: number }>;
  colchon?: { meta: number; cuenta?: string; para_que?: string };
  orden_deudas?: string[];
  extra_mensual_deudas?: number;
  meses_dificiles?: string[];
  notas?: string;
};

export async function leerPlan(supabase: Supa, ownerId: string): Promise<{ plan: PlanFinanciero | null; actualizado: string | null }> {
  const { data } = await supabase.from("planes_financieros").select("datos, actualizado").eq("owner_id", ownerId).maybeSingle();
  const fila = data as { datos: PlanFinanciero; actualizado: string } | null;
  return { plan: fila?.datos ?? null, actualizado: fila?.actualizado ?? null };
}

function planATexto(p: PlanFinanciero): string {
  const l: string[] = [];
  if (p.meta_principal) l.push(`Meta principal: ${p.meta_principal}`);
  if (p.metas?.length) l.push("Metas:\n" + p.metas.map((m) => `  - ${m.texto}${m.monto ? ` (${$(m.monto)})` : ""}${m.fecha ? ` para ${m.fecha}` : ""}`).join("\n"));
  if (p.reglas?.length) l.push("Reglas del dinero:\n" + p.reglas.map((r, i) => `  ${i + 1}. ${r}`).join("\n"));
  if (p.sueldo_fijo) l.push(`Sueldo fijo: ${$(p.sueldo_fijo.monto)} ${p.sueldo_fijo.frecuencia}${p.sueldo_fijo.desde_entidad ? ` desde ${p.sueldo_fijo.desde_entidad}` : ""}${p.sueldo_fijo.notas ? ` (${p.sueldo_fijo.notas})` : ""}`);
  if (p.presupuesto?.length) l.push("Presupuesto mensual:\n" + p.presupuesto.map((b) => `  - ${b.categoria}: ${$(b.monto_mensual)}`).join("\n"));
  if (p.colchon) l.push(`Colchón: meta ${$(p.colchon.meta)}${p.colchon.cuenta ? ` en ${p.colchon.cuenta}` : ""}${p.colchon.para_que ? ` — ${p.colchon.para_que}` : ""}`);
  if (p.orden_deudas?.length) l.push(`Orden de pago de deudas: ${p.orden_deudas.join(" → ")}`);
  if (p.extra_mensual_deudas) l.push(`Extra mensual a deudas: ${$(p.extra_mensual_deudas)}`);
  if (p.meses_dificiles?.length) l.push(`Meses difíciles: ${p.meses_dificiles.join(", ")}`);
  if (p.notas) l.push(`Notas: ${p.notas}`);
  return l.join("\n");
}

export async function gastoRealPorCategoria(supabase: Supa, ownerId: string, desde: string, hasta: string): Promise<Map<string, number>> {
  const [{ data: txs }, { data: cats }] = await Promise.all([
    supabase
      .from("transactions")
      .select("amount, hacienda_category_id, tipo_flujo")
      .eq("owner_id", ownerId)
      .eq("es_duplicada", false)
      .is("entity_id", null)
      .gt("amount", 0)
      .gte("fecha", desde)
      .lte("fecha", hasta),
    supabase.from("hacienda_categories").select("id, nombre"),
  ]);
  const catPorId = new Map(((cats ?? []) as Array<{ id: number; nombre: string }>).map((c) => [c.id, c.nombre]));
  const m = new Map<string, number>();
  for (const t of (txs ?? []) as Array<Record<string, unknown>>) {
    if (t.tipo_flujo === "transferencia") continue;
    const cat = t.hacienda_category_id != null ? catPorId.get(Number(t.hacienda_category_id)) ?? "Sin categoría" : "Sin categoría";
    m.set(cat, (m.get(cat) ?? 0) + Number(t.amount));
  }
  return m;
}

// Suma lo gastado en las categorías cuyo nombre contiene el del presupuesto
// (ej. presupuesto "Restaurantes" cuenta "Restaurantes y comida rápida").
export function realDePresupuesto(nombre: string, real: Map<string, number>): number {
  const n = nombre.toLowerCase();
  let s = 0;
  real.forEach((v, k) => {
    const kk = k.toLowerCase();
    if (kk.includes(n) || n.includes(kk)) s += v;
  });
  return Math.round(s * 100) / 100;
}

function rangoMes(mes: string): { desde: string; hasta: string } {
  const [a, m] = mes.split("-").map(Number);
  return { desde: `${mes}-01`, hasta: `${mes}-${String(ultimoDiaMes(a, m - 1)).padStart(2, "0")}` };
}

// ----------------------------------------------------------------------------
// Definición de herramientas
// ----------------------------------------------------------------------------
export const CFO_TOOLS: Anthropic.Tool[] = [
  {
    name: "consultar_deudas",
    description:
      "Trae TODAS las deudas del usuario con datos reales: tarjetas y préstamos conectados o manuales (personales y de " +
      "negocio) + las que escribió a mano en su lista de Deudas. Por cada una: balance, APR, pago mínimo, fecha de " +
      "vencimiento, último pago, intereses de los últimos 90 días y si parece ATRASADA (con la razón). Devuelve el orden " +
      "de pago recomendado: primero lo atrasado (que nada llegue a 90 días), después la de interés más alto (avalancha). " +
      "Úsala SIEMPRE antes de hablar de deudas, tarjetas, pagos mínimos, atrasos o un plan para salir de deudas — nunca " +
      "respondas de memoria ni solo con la deuda total. Si faltan APR/mínimo/vencimiento, dile cómo completarlos: subir " +
      "el PDF del estado de la tarjeta, o decírtelo a ti para guardarlo con actualizar_deuda.",
    input_schema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "actualizar_deuda",
    description:
      "Guarda o corrige datos de una deuda que el usuario te dice en el chat (ej. 'la AMEX vence el 6 y el mínimo es " +
      "$1,089', 'debo 2 meses de Citi', 'el préstamo del carro es $380 al mes al 7%'). Crea la deuda en su lista si no " +
      "existe. Los datos que traiga un estado de cuenta PDF más nuevo tienen prioridad sobre lo escrito aquí.",
    input_schema: {
      type: "object",
      properties: {
        nombre: { type: "string", description: "Nombre de la deuda como la llama el usuario (ej. 'AMEX Business', 'Citi', 'Visa BPPR')." },
        saldo: { type: "number", description: "Balance actual, si lo dijo." },
        apr: { type: "number", description: "Tasa anual en %, ej. 24.99." },
        pago_minimo: { type: "number", description: "Pago mínimo del mes." },
        dia_vencimiento: { type: "integer", description: "Día del mes en que vence el pago (1-31)." },
        monto_vencido: { type: "number", description: "Cuánto está atrasado (0 si ya se puso al día)." },
        es_negocio: { type: "boolean", description: "true si es deuda del negocio (ej. tarjeta business)." },
        notas: { type: "string", description: "Acuerdos con el banco (ej. 'plan de hardship 12 meses a 9.9%, $250/mes')." },
      },
      required: ["nombre"],
    },
  },
  {
    name: "calendario_flujo_caja",
    description:
      "Proyecta día por día el dinero de los próximos N días (default 30): saldo de hoy en las cuentas de banco + " +
      "ingresos y gastos recurrentes aprendidos (patrones) + pagos de deudas que vencen. Dice el día en que el saldo " +
      "llega a su punto más bajo y si algún día queda en NEGATIVO (riesgo de pago devuelto). Úsala cuando pregunte " +
      "'¿me da para...?', '¿cuándo puedo pagar...?', antes de recomendar la fecha de un pago, y para avisar meses " +
      "flojos (ej. clientes de vacaciones en enero). Si no hay patrones guardados, corre detectar_patrones_recurrentes " +
      "primero y pídele que los confirme.",
    input_schema: {
      type: "object",
      properties: {
        entidad_nombre: { type: "string", description: "Nombre del negocio. Omite para Personal; 'todas' para todo junto." },
        dias: { type: "integer", description: "Días a proyectar (7-90, default 30)." },
      },
      required: [],
    },
  },
  {
    name: "revisar_pagos_devueltos",
    description: "Lista pagos devueltos, sobregiros y cargos por falta de fondos (NSF) de los últimos N días (default 90), personal y negocio, con el total.",
    input_schema: { type: "object", properties: { dias: { type: "integer", description: "Días hacia atrás (default 90)." } }, required: [] },
  },
  {
    name: "detectar_gastos_personales_en_negocio",
    description:
      "Busca gastos PERSONALES pagados desde cuentas de negocio (supermercado, ropa, restaurantes, préstamos " +
      "estudiantiles, colegio, deportes de los hijos, seguros personales...) en los últimos N días (default 90). " +
      "Mezclar lo personal en el negocio no es deducible, le complica la planilla al contable y esconde cuánto gana " +
      "de verdad el negocio. Cuando encuentres algo, dilo con montos y propón UNA de dos salidas: reclasificarlo como " +
      "personal (si se pagó por error) o tratarlo como parte de su sueldo/draw y que la cuenta personal le reembolse " +
      "al negocio. Los marcados 'posible' (seguro médico, educación) pueden ser legítimos del negocio: pregunta.",
    input_schema: { type: "object", properties: { dias: { type: "integer", description: "Días hacia atrás (default 90)." } }, required: [] },
  },
  {
    name: "guardar_plan_financiero",
    description:
      "Crea o actualiza el PLAN FINANCIERO del usuario (uno por usuario): meta principal, metas, reglas del dinero, " +
      "sueldo fijo que se paga desde su negocio, presupuesto mensual por categoría, colchón de emergencia, orden de " +
      "pago de deudas, extra mensual a deudas, meses difíciles del año. Solo manda los campos que cambian (se mezclan " +
      "con lo guardado); para borrar una lista mándala vacía. Constrúyelo CON el usuario, nunca se lo impongas: " +
      "propón números con base en consultar_deudas, calendario_flujo_caja y su gasto real, pregúntale, y guarda lo que " +
      "él acepte. Él lo ve en la pantalla 'Mi plan'.",
    input_schema: {
      type: "object",
      properties: {
        meta_principal: { type: "string", description: "Ej. 'Salir de las tarjetas para la primavera de 2028 y empezar a invertir'." },
        metas: { type: "array", items: { type: "object", properties: { texto: { type: "string" }, fecha: { type: "string", description: "YYYY-MM-DD" }, monto: { type: "number" } }, required: ["texto"] } },
        reglas: { type: "array", items: { type: "string" }, description: "Reglas cortas en palabras del usuario." },
        sueldo_fijo: {
          type: "object",
          properties: {
            monto: { type: "number", description: "Monto por pago." },
            frecuencia: { type: "string", enum: ["quincenal", "mensual"] },
            desde_entidad: { type: "string", description: "Negocio que lo paga." },
            notas: { type: "string" },
          },
          required: ["monto", "frecuencia"],
        },
        presupuesto: {
          type: "array",
          items: { type: "object", properties: { categoria: { type: "string" }, monto_mensual: { type: "number" } }, required: ["categoria", "monto_mensual"] },
          description: "Topes mensuales PERSONALES por categoría (usa nombres parecidos a sus categorías, ej. 'Restaurantes', 'Supermercado').",
        },
        colchon: { type: "object", properties: { meta: { type: "number" }, cuenta: { type: "string" }, para_que: { type: "string" } }, required: ["meta"] },
        orden_deudas: { type: "array", items: { type: "string" } },
        extra_mensual_deudas: { type: "number" },
        meses_dificiles: { type: "array", items: { type: "string" }, description: "Ej. ['octubre','noviembre','diciembre','enero']." },
        notas: { type: "string" },
      },
      required: [],
    },
  },
  {
    name: "consultar_plan_financiero",
    description: "Trae el plan financiero guardado del usuario (metas, reglas, sueldo fijo, presupuesto, colchón, orden de deudas). Úsala antes de aconsejar sobre gastos, deudas o ahorro, para que tu consejo siga SU plan.",
    input_schema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "revisar_plan_mes",
    description:
      "Revisión mensual del plan: presupuesto vs gasto real por categoría, deuda total y cuánto bajó desde la última " +
      "revisión, pagos devueltos del mes, gastos personales pagados desde el negocio y atrasos. Guarda la foto del mes " +
      "para comparar. Úsala el día 1-5 de cada mes (revisa el mes anterior) o cuando pida '¿cómo voy con mi plan?'. " +
      "Cuéntale el resultado como CFO: primero lo que hizo bien, después lo que se pasó y un ajuste concreto.",
    input_schema: { type: "object", properties: { mes: { type: "string", description: "YYYY-MM. Default: mes anterior si hoy es día 1-5, si no el mes actual." } }, required: [] },
  },
  {
    name: "revisar_alertas_financieras",
    description:
      "Revisión rápida de lo urgente para el saludo del día: deudas que vencen en 5 días o que parecen atrasadas, días " +
      "en negativo en los próximos 21 días, pagos devueltos recientes, gastos personales pagados desde el negocio en " +
      "los últimos 7 días, y si toca la revisión mensual del plan. Devuelve solo lo que requiere atención.",
    input_schema: { type: "object", properties: {}, required: [] },
  },
];

export const CFO_TOOL_NAMES = new Set(CFO_TOOLS.map((t) => t.name));

// ----------------------------------------------------------------------------
// Ejecución
// ----------------------------------------------------------------------------
export async function executeCfoTool(supabase: Supa, ownerId: string, toolName: string, input: Record<string, unknown>): Promise<ToolResult> {
  switch (toolName) {
    case "consultar_deudas": {
      const ds = ordenarDeudas(await cargarDeudas(supabase, ownerId));
      if (ds.length === 0)
        return { ok: true, message: "No veo deudas: ni tarjetas/préstamos conectados o manuales con balance, ni deudas escritas en su lista. Si tiene alguna, pídele que conecte la tarjeta, suba su estado en PDF o te la diga para guardarla con actualizar_deuda." };
      const personales = ds.filter((d) => !d.esNegocio);
      const negocio = ds.filter((d) => d.esNegocio);
      const tot = (xs: DeudaCfo[]) => xs.reduce((s, d) => s + d.saldo, 0);
      const minTot = ds.reduce((s, d) => s + (d.pagoMinimo ?? 0), 0);
      const intTot = ds.reduce((s, d) => s + d.intereses90, 0);
      const atrasadas = ds.filter((d) => d.posibleAtraso);
      const faltan = ds.filter((d) => d.apr === null || d.pagoMinimo === null || !d.fechaVencimiento).map((d) => d.nombre);
      const partes = [
        `Deuda personal: ${$(tot(personales))} en ${personales.length} cuenta(s). Deuda de negocio: ${$(tot(negocio))} en ${negocio.length}.`,
        `Pagos mínimos conocidos este mes: ${$(minTot)}. Intereses cobrados últimos 90 días: ${$(intTot)} (~${$(intTot / 3)}/mes).`,
        atrasadas.length ? `⚠ ${atrasadas.length} parecen atrasadas: ${atrasadas.map((d) => d.nombre).join(", ")}. Prioridad: que ninguna llegue a 90 días; sugiérele llamar al banco y pedir el programa de hardship (baja interés y pago, a cambio de congelar la tarjeta).` : "Ninguna parece atrasada.",
        "",
        "ORDEN DE PAGO (atrasadas primero, después APR más alto). Personal:",
        ...personales.map(lineaDeuda),
        ...(negocio.length ? ["", "Negocio (se paga con el dinero del negocio, no con el sueldo):", ...negocio.map(lineaDeuda)] : []),
        ...(faltan.length ? ["", `Faltan datos (APR, mínimo o vencimiento) de: ${faltan.join(", ")}. Pídele el PDF del último estado o que te los diga.`] : []),
      ];
      return { ok: true, message: partes.join("\n") };
    }

    case "actualizar_deuda": {
      const nombre = String(input.nombre ?? "").trim().slice(0, 80);
      if (!nombre) return { ok: false, message: "Falta el nombre de la deuda." };
      const { data: existentes } = await supabase.from("deudas_plan").select("id, nombre").eq("owner_id", ownerId);
      const n = nombre.toLowerCase();
      const fila = ((existentes ?? []) as Array<{ id: string; nombre: string }>).find((e) => e.nombre.toLowerCase() === n || e.nombre.toLowerCase().includes(n) || n.includes(e.nombre.toLowerCase()));
      const cambios: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (num(input.saldo) !== null) cambios.saldo = Math.max(0, num(input.saldo)!);
      if (num(input.apr) !== null) cambios.apr = Math.min(100, Math.max(0, num(input.apr)!));
      if (num(input.pago_minimo) !== null) cambios.pago_minimo = Math.max(0, num(input.pago_minimo)!);
      if (num(input.dia_vencimiento) !== null) {
        const d = Math.round(num(input.dia_vencimiento)!);
        if (d < 1 || d > 31) return { ok: false, message: "El día de vencimiento tiene que ser entre 1 y 31." };
        cambios.dia_vencimiento = d;
      }
      if (num(input.monto_vencido) !== null) cambios.monto_vencido = Math.max(0, num(input.monto_vencido)!);
      if (typeof input.es_negocio === "boolean") cambios.es_negocio = input.es_negocio;
      if (typeof input.notas === "string") cambios.notas = input.notas.slice(0, 500);
      if (fila) {
        const { error } = await supabase.from("deudas_plan").update(cambios).eq("id", fila.id).eq("owner_id", ownerId);
        if (error) return { ok: false, message: `No se pudo guardar: ${error.message}` };
        return { ok: true, message: `Actualicé "${fila.nombre}". Ya queda en su lista de Deudas y en el calendario de pagos.` };
      }
      const { error } = await supabase.from("deudas_plan").insert({ owner_id: ownerId, nombre, saldo: 0, ...cambios });
      if (error) return { ok: false, message: `No se pudo guardar: ${error.message}` };
      return { ok: true, message: `Guardé "${nombre}" en su lista de Deudas.${cambios.saldo === undefined ? " No me dijo el balance: si es una tarjeta conectada, lo tomo de la cuenta; si no, pídeselo." : ""}` };
    }

    case "calendario_flujo_caja": {
      const alc = await entidadPorNombre(supabase, ownerId, input.entidad_nombre);
      if (!alc.ok) return alc;
      const dias = Math.min(90, Math.max(7, Math.round(num(input.dias) ?? 30)));
      const r = await proyectarFlujo(supabase, ownerId, alc, dias);
      if (r.cuentas === 0) return { ok: true, message: `No hay cuentas de banco (checking/ahorro) en ${alc.label} para proyectar.` };
      const lineas = r.eventos.map((e) => `  ${e.fecha} ${e.tipo === "ingreso" ? "+" : "−"}${$(e.monto)} ${e.concepto}${e.sugerido ? " [patrón sin confirmar]" : ""}`);
      const msg = [
        `Flujo de caja de ${alc.label}, próximos ${dias} días. Saldo de hoy en banco: ${$(r.saldoInicial)}.`,
        r.sinPatrones ? "⚠ No hay ingresos/gastos recurrentes guardados: la proyección solo tiene pagos de deudas. Corre detectar_patrones_recurrentes y confírmalos con él." : "",
        `Punto más bajo: ${$(r.minimo.saldo)} el ${r.minimo.fecha}.`,
        r.primerNegativo ? `⚠ El saldo queda en NEGATIVO a partir del ${r.primerNegativo}: riesgo de pagos devueltos. Propón mover fechas de pago, pedir hardship, cobrar antes o usar el colchón.` : "No hay días en negativo.",
        "",
        "Movimientos esperados:",
        ...(lineas.length ? lineas : ["  (ninguno)"]),
        "",
        "Son estimados con base en patrones: si un cliente suele pagar tarde (ej. enero, vacaciones), dilo.",
      ].filter(Boolean);
      return { ok: true, message: msg.join("\n") };
    }

    case "revisar_pagos_devueltos": {
      const dias = Math.min(365, Math.max(7, Math.round(num(input.dias) ?? 90)));
      const xs = await pagosDevueltos(supabase, ownerId, dias);
      if (!xs.length) return { ok: true, message: `Cero pagos devueltos o sobregiros en los últimos ${dias} días.` };
      const cargos = xs.filter((x) => x.monto > 0).reduce((s, x) => s + x.monto, 0);
      return {
        ok: true,
        message: `${xs.length} movimientos de pago devuelto/sobregiro en ${dias} días (salidas por ${$(cargos)}):\n${xs
          .slice(0, 25)
          .map((x) => `  ${x.fecha} ${$(x.monto)} ${x.desc} (${x.entidad})`)
          .join("\n")}\nCada uno es dinero perdido en cargos y puede costar recargos del comercio. La cura: colchón y fechas de pago después de los depósitos.`,
      };
    }

    case "detectar_gastos_personales_en_negocio": {
      const dias = Math.min(365, Math.max(7, Math.round(num(input.dias) ?? 90)));
      const r = await gastosPersonalesEnNegocio(supabase, ownerId, sumarDias(fechaHoyPR(), -dias));
      if (r.total === 0) return { ok: true, message: `No encontré gastos personales pagados desde cuentas de negocio en los últimos ${dias} días. (Solo reviso lo que ya está categorizado.)` };
      return {
        ok: true,
        message: [
          `Últimos ${dias} días: ${$(r.seguros)} en gastos casi seguro personales y ${$(r.posibles)} posibles, pagados desde cuentas de negocio.`,
          "Por categoría:",
          ...r.porCategoria.map((g) => `  - ${g.categoria} (${g.entidad}): ${$(g.total)} en ${g.n} cargo(s)${g.certeza === "posible" ? " [posible — pregunta]" : ""}`),
          "Más grandes:",
          ...r.ejemplos.map((e) => `  ${e.fecha} ${$(e.monto)} ${e.desc} — ${e.categoria} (${e.entidad})`),
        ].join("\n"),
      };
    }

    case "guardar_plan_financiero": {
      const { plan } = await leerPlan(supabase, ownerId);
      const nuevo: PlanFinanciero = { ...(plan ?? {}) };
      const campos: Array<keyof PlanFinanciero> = ["meta_principal", "metas", "reglas", "sueldo_fijo", "presupuesto", "colchon", "orden_deudas", "extra_mensual_deudas", "meses_dificiles", "notas"];
      let cambiados = 0;
      for (const k of campos) {
        if (input[k] === undefined || input[k] === null) continue;
        (nuevo as Record<string, unknown>)[k] = input[k];
        cambiados++;
      }
      if (!cambiados) return { ok: false, message: "No mandaste ningún campo del plan para guardar." };
      const hoy = fechaHoyPR();
      const [a, m] = hoy.split("-").map(Number);
      const proxima = `${m === 12 ? a + 1 : a}-${String(m === 12 ? 1 : m + 1).padStart(2, "0")}-01`;
      const { error } = await supabase
        .from("planes_financieros")
        .upsert({ owner_id: ownerId, datos: nuevo, actualizado: new Date().toISOString(), proxima_revision: proxima }, { onConflict: "owner_id" });
      if (error) return { ok: false, message: `No se pudo guardar el plan: ${error.message}` };
      return { ok: true, message: `Plan guardado (${cambiados} parte(s) actualizadas). Lo ve en la pantalla "Mi plan". Próxima revisión: ${proxima}.\n\n${planATexto(nuevo)}` };
    }

    case "consultar_plan_financiero": {
      const { plan, actualizado } = await leerPlan(supabase, ownerId);
      if (!plan) return { ok: true, message: "Todavía no tiene un plan financiero guardado. Ofrécele armarlo juntos: empieza por consultar_deudas, calendario_flujo_caja y su gasto real, propón números y guárdalos con guardar_plan_financiero cuando los acepte." };
      return { ok: true, message: `Plan financiero (actualizado ${actualizado?.slice(0, 10) ?? "?"}):\n${planATexto(plan)}` };
    }

    case "revisar_plan_mes": {
      const hoy = fechaHoyPR();
      let mes = typeof input.mes === "string" && /^\d{4}-\d{2}$/.test(input.mes) ? input.mes : "";
      if (!mes) {
        const [a, m, d] = hoy.split("-").map(Number);
        mes = d <= 5 ? (m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, "0")}`) : hoy.slice(0, 7);
      }
      const { desde, hasta } = rangoMes(mes);
      const [{ plan }, real, deudas, devueltos, personales, { data: prev }] = await Promise.all([
        leerPlan(supabase, ownerId),
        gastoRealPorCategoria(supabase, ownerId, desde, hasta),
        cargarDeudas(supabase, ownerId),
        pagosDevueltos(supabase, ownerId, 400),
        gastosPersonalesEnNegocio(supabase, ownerId, desde, hasta),
        supabase.from("planes_revisiones").select("mes, datos").eq("owner_id", ownerId).lt("mes", desde).order("mes", { ascending: false }).limit(1),
      ]);
      const devMes = devueltos.filter((x) => x.fecha >= desde && x.fecha <= hasta);
      const deudaPersonal = deudas.filter((d) => !d.esNegocio).reduce((s, d) => s + d.saldo, 0);
      const deudaNegocio = deudas.filter((d) => d.esNegocio).reduce((s, d) => s + d.saldo, 0);
      const anterior = ((prev ?? []) as Array<{ mes: string; datos: { deuda_personal?: number } }>)[0];
      const gastoTotal = Array.from(real.values()).reduce((s, v) => s + v, 0);

      const filasPres = (plan?.presupuesto ?? []).map((b) => {
        const gastado = realDePresupuesto(b.categoria, real);
        return { categoria: b.categoria, tope: b.monto_mensual, gastado, diferencia: Math.round((b.monto_mensual - gastado) * 100) / 100 };
      });
      const top = Array.from(real.entries()).sort((a, b) => b[1] - a[1]).slice(0, 8);

      const datos = {
        gasto_personal: Math.round(gastoTotal * 100) / 100,
        presupuesto: filasPres,
        deuda_personal: Math.round(deudaPersonal * 100) / 100,
        deuda_negocio: Math.round(deudaNegocio * 100) / 100,
        atrasadas: deudas.filter((d) => d.posibleAtraso).map((d) => d.nombre),
        pagos_devueltos: devMes.length,
        personales_en_negocio: personales.total,
      };
      await supabase.from("planes_revisiones").upsert({ owner_id: ownerId, mes: desde, datos }, { onConflict: "owner_id,mes" });

      const l = [
        `Revisión de ${mes}${plan ? "" : " (sin plan guardado todavía: ofrécele armarlo)"}.`,
        `Gasto personal del mes: ${$(gastoTotal)}.`,
        ...(filasPres.length
          ? ["Presupuesto vs real:", ...filasPres.map((f) => `  - ${f.categoria}: tope ${$(f.tope)}, gastó ${$(f.gastado)} → ${f.diferencia >= 0 ? `le sobraron ${$(f.diferencia)}` : `se pasó ${$(-f.diferencia)}`}`)]
          : ["No hay presupuesto guardado. Categorías con más gasto:", ...top.map(([k, v]) => `  - ${k}: ${$(v)}`)]),
        `Deuda personal hoy: ${$(deudaPersonal)}${anterior?.datos?.deuda_personal != null ? ` (${anterior.datos.deuda_personal - deudaPersonal >= 0 ? "bajó" : "subió"} ${$(Math.abs(anterior.datos.deuda_personal - deudaPersonal))} desde ${anterior.mes.slice(0, 7)})` : ""}. Deuda de negocio: ${$(deudaNegocio)}.`,
        datos.atrasadas.length ? `⚠ Parecen atrasadas: ${datos.atrasadas.join(", ")}.` : "Ninguna deuda parece atrasada.",
        devMes.length ? `⚠ ${devMes.length} pago(s) devuelto(s)/sobregiro en el mes.` : "Cero pagos devueltos en el mes.",
        personales.total > 0 ? `⚠ ${$(personales.total)} de gastos personales pagados desde el negocio en el mes (${personales.porCategoria.slice(0, 4).map((g) => g.categoria).join(", ")}).` : "Nada personal pagado desde el negocio.",
        "",
        "Cuéntaselo como su CFO: primero lo que hizo bien, después dónde se pasó, y UN ajuste concreto para este mes.",
      ];
      return { ok: true, message: l.join("\n") };
    }

    case "revisar_alertas_financieras": {
      const hoy = fechaHoyPR();
      const [deudas, flujoPersonal, devueltos, personales, { plan }, revRes, entsRes] = await Promise.all([
        cargarDeudas(supabase, ownerId),
        proyectarFlujo(supabase, ownerId, { entityId: null, todas: false }, 21).catch(() => null),
        pagosDevueltos(supabase, ownerId, 7),
        gastosPersonalesEnNegocio(supabase, ownerId, sumarDias(hoy, -7)),
        leerPlan(supabase, ownerId),
        supabase.from("planes_revisiones").select("mes").eq("owner_id", ownerId).order("mes", { ascending: false }).limit(1),
        supabase.from("business_entities").select("id, name").eq("owner_id", ownerId).eq("active", true),
      ]);
      const alertas: string[] = [];
      for (const d of deudas) {
        if (d.posibleAtraso) alertas.push(`Deuda posiblemente atrasada: ${d.nombre} (${d.razonesAtraso.join("; ")}).`);
        else if (d.diasParaVencer !== null && d.diasParaVencer >= 0 && d.diasParaVencer <= 5)
          alertas.push(`${d.nombre} vence ${d.diasParaVencer === 0 ? "HOY" : `en ${d.diasParaVencer} día(s)`} (${d.fechaVencimiento})${d.pagoMinimo ? `, mínimo ${$(d.pagoMinimo)}` : ""}.`);
      }
      if (flujoPersonal?.primerNegativo) alertas.push(`Cuentas personales: el saldo proyectado queda en negativo el ${flujoPersonal.primerNegativo} (punto más bajo ${$(flujoPersonal.minimo.saldo)}).`);
      for (const e of (entsRes.data ?? []) as Array<{ id: string; name: string }>) {
        const f = await proyectarFlujo(supabase, ownerId, { entityId: e.id, todas: false }, 21).catch(() => null);
        if (f && f.cuentas > 0 && f.primerNegativo) alertas.push(`${e.name}: el saldo proyectado queda en negativo el ${f.primerNegativo} (punto más bajo ${$(f.minimo.saldo)}).`);
      }
      if (devueltos.length) alertas.push(`${devueltos.length} pago(s) devuelto(s)/sobregiro esta semana: ${devueltos.slice(0, 3).map((x) => `${x.desc} ${$(x.monto)}`).join("; ")}.`);
      if (personales.total > 0) alertas.push(`${$(personales.total)} de gastos personales salieron de cuentas de negocio esta semana (${personales.porCategoria.slice(0, 3).map((g) => `${g.categoria} ${$(g.total)}`).join(", ")}).`);
      const dia = Number(hoy.slice(8, 10));
      const ultimaRev = ((revRes.data ?? []) as Array<{ mes: string }>)[0]?.mes ?? null;
      const mesPasado = (() => {
        const [a, m] = hoy.split("-").map(Number);
        return m === 1 ? `${a - 1}-12-01` : `${a}-${String(m - 1).padStart(2, "0")}-01`;
      })();
      if (dia <= 5 && (!ultimaRev || ultimaRev < mesPasado)) alertas.push(`Toca la revisión mensual del plan: llama revisar_plan_mes y cuéntale cómo le fue el mes pasado.`);
      if (!plan) alertas.push("(No tiene plan financiero guardado. Si el momento es natural, ofrécele armarlo juntos; no insistas si ya lo rechazó.)");
      if (!alertas.length) return { ok: true, message: "Nada urgente: ninguna deuda vence en 5 días ni parece atrasada, no hay días en negativo en 3 semanas, ni pagos devueltos o gastos personales en el negocio esta semana." };
      return { ok: true, message: `Alertas financieras de hoy:\n${alertas.map((a) => `- ${a}`).join("\n")}\nMenciónalas en el saludo, las más urgentes primero (atrasos y vencimientos), con montos y fechas, y con UNA acción concreta por cada una.` };
    }
  }
  return { ok: false, message: `Herramienta desconocida: ${toolName}` };
}
