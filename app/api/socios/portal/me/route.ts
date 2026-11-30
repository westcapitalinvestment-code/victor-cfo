import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { verificarSesionSocio, COOKIE_SESION_SOCIO } from "@/lib/socio-session";
import { fechaHoyPR } from "@/lib/hora-pr";
import { proximaFechaPago } from "@/lib/dias-laborables";
import {
  planRegaliaDe,
  regaliaMensualCentavos,
  yaGeneraRegalia,
  inicioRegalia,
  periodoRegaliaPR,
} from "@/lib/regalia-vendedor";

// Datos del portal del vendedor — SOLO su propia info: sus clientes
// referidos, el estado de cada uno, cuánto ya cobró y cuánto tiene
// pendiente. A propósito NUNCA incluye lo que ese cliente le genera de
// ingreso a WCV ni ningún dato de la economía de la empresa (pedido
// explícito de Joel, migración 0107, 29 sept 2026) — eso solo lo ve el
// founder en app/dashboard/cfo/socios-panel.tsx.
export async function GET(req: NextRequest) {
  const socioId = verificarSesionSocio(req.cookies.get(COOKIE_SESION_SOCIO)?.value);
  if (!socioId) return NextResponse.json({ error: "No autorizado." }, { status: 401 });

  const admin = createAdminClient();

  const { data: socio } = await admin.from("socios").select("id, nombre, codigo, tipo, estado, proxima_fecha_pago").eq("id", socioId).maybeSingle();
  if (!socio || socio.tipo !== "vendedor" || socio.estado !== "aprobado") {
    return NextResponse.json({ error: "Portal no disponible." }, { status: 403 });
  }

  const [{ data: clientes }, { data: estadosVendedor }, { data: comisiones }, { data: retenciones }, { data: upgradesPendientes }] = await Promise.all([
    admin
      .from("users")
      .select("id, full_name, email, plan, plan_status, created_at, trading_incluido")
      .eq("referido_por_socio_id", socioId)
      .order("created_at", { ascending: false }),
    admin
      .from("socios_vendedor_clientes")
      .select("referred_id, ciclo, primer_pago_at, setenta_centavos, treinta_centavos, treinta_estado")
      .eq("socio_id", socioId),
    admin
      .from("socios_comisiones")
      // "unica" = modelo nuevo de pago único (migración 0135, 2 oct 2026);
      // "setenta"/"treinta" = modelo viejo 70/30 (0107), sigue vivo solo
      // para clientes que ya estaban a mitad de camino antes del cambio.
      .select("id, referred_id, tipo_comision, comision_centavos, estado, created_at, ciclo_numero")
      .eq("socio_id", socioId)
      // Desde el 9 nov 2026 (migración 0208) también: comisión por upgrade
      // de plan y regalía mensual.
      .in("tipo_comision", ["setenta", "treinta", "unica", "upgrade_setenta", "upgrade_treinta", "upgrade_unica", "regalia"]),
    // Retención Sección 1062.03 (migración 0138, 3 oct 2026) — una fila por
    // cada comisión de arriba, para mostrarle al vendedor cuánto le
    // retuvimos y cuánto es lo neto real que va a recibir.
    admin.from("socios_vendedor_retenciones").select("comision_id, retention_centavos").eq("socio_id", socioId),
    // 30% de upgrades de plan que todavía espera el 3er pago (migración 0208).
    admin
      .from("socios_vendedor_upgrades")
      .select("referred_id, treinta_centavos")
      .eq("socio_id", socioId)
      .eq("treinta_estado", "pendiente"),
  ]);

  const estadoPorCliente = new Map((estadosVendedor ?? []).map((e) => [e.referred_id, e]));
  const comisionesPorCliente = new Map<string, typeof comisiones>();
  for (const c of comisiones ?? []) {
    const lista = comisionesPorCliente.get(c.referred_id) ?? [];
    lista.push(c);
    comisionesPorCliente.set(c.referred_id, lista as any);
  }
  const retencionPorComision = new Map((retenciones ?? []).map((r) => [r.comision_id, Number(r.retention_centavos)]));

  let totalCobradoCentavos = 0;
  let totalPendienteCentavos = 0;
  let totalRetenidoCentavos = 0;
  // 30% que aún está "en espera" (se libera al 3er pago real del cliente
  // mensual, o a los 3 meses si es anual del modelo viejo). Va en bruto: la
  // retención 1062.03 se calcula recién cuando se libera.
  let totalTreintaEsperaCentavos = 0;
  // Para cuadrar con el 480.6SP: bruto pendiente, retención de lo pendiente y
  // retención acumulada del año (lo que el vendedor verá en su planilla).
  let totalPendienteBrutoCentavos = 0;
  let totalRetenidoPendienteCentavos = 0;
  let totalRetenidoAnioCentavos = 0;
  const anioActual = new Date().getFullYear();

  const filas = (clientes ?? []).map((cliente) => {
    const estadoVendedor = estadoPorCliente.get(cliente.id);
    const propiasComisiones = comisionesPorCliente.get(cliente.id) ?? [];

    let estado: "trial" | "generando_comision" | "cerrado_cobrado" | "cerrado_perdido";
    if (!estadoVendedor) {
      estado = "trial";
    } else if (estadoVendedor.treinta_estado === "liberada") {
      estado = "cerrado_cobrado";
    } else if (estadoVendedor.treinta_estado === "perdida") {
      estado = "cerrado_perdido";
    } else {
      estado = "generando_comision";
    }

    // Neto real que recibe el vendedor — bruto de la comisión menos lo que
    // le retuvimos por 1062.03 (migración 0138), para no enseñarle un
    // número que después no cuadra con lo que de verdad le transferimos.
    const netoDe = (c: NonNullable<typeof comisiones>[number]) =>
      Number(c.comision_centavos) - (retencionPorComision.get(c.id as string) ?? 0);

    const cobrado = propiasComisiones.filter((c) => c!.estado === "pagada").reduce((sum, c) => sum + netoDe(c!), 0);
    const pendiente = propiasComisiones
      .filter((c) => c!.estado === "pendiente")
      .reduce((sum, c) => sum + netoDe(c!), 0);
    const retenido = propiasComisiones.reduce(
      (sum, c) => sum + (retencionPorComision.get(c!.id as string) ?? 0),
      0
    );
    totalCobradoCentavos += cobrado;
    totalPendienteCentavos += pendiente;
    totalRetenidoCentavos += retenido;
    for (const c of propiasComisiones) {
      if (c!.estado === "pendiente") {
        totalPendienteBrutoCentavos += Number(c!.comision_centavos);
        totalRetenidoPendienteCentavos += retencionPorComision.get(c!.id as string) ?? 0;
      }
      if (c!.estado !== "reversada" && c!.created_at && new Date(c!.created_at as string).getFullYear() === anioActual) {
        totalRetenidoAnioCentavos += retencionPorComision.get(c!.id as string) ?? 0;
      }
    }

    const treintaEspera =
      estadoVendedor && estadoVendedor.treinta_estado === "pendiente" ? Number(estadoVendedor.treinta_centavos) : 0;
    totalTreintaEsperaCentavos += treintaEspera;
    // Fecha estimada de liberación: 3er pago mensual ≈ +2 meses; anual (modelo viejo) ≈ +3 meses.
    let treintaLiberaEstimado: string | null = null;
    if (treintaEspera > 0 && estadoVendedor?.primer_pago_at) {
      const f = new Date(estadoVendedor.primer_pago_at);
      f.setMonth(f.getMonth() + (estadoVendedor.ciclo === "anual" ? 3 : 2));
      treintaLiberaEstimado = f.toISOString();
    }

    return {
      id: cliente.id,
      nombre: cliente.full_name,
      plan: cliente.plan,
      registradoEn: cliente.created_at,
      estado,
      ciclo: estadoVendedor?.ciclo ?? null,
      cobradoCentavos: cobrado,
      pendienteCentavos: pendiente,
      retenidoCentavos: retenido,
      treintaEsperaCentavos: treintaEspera,
      treintaLiberaEstimado,
      primerPagoAt: estadoVendedor?.primer_pago_at ?? null,
    };
  });

  // 30% de upgrades en espera — se suma al "30% en espera" del resumen.
  for (const u of upgradesPendientes ?? []) totalTreintaEsperaCentavos += Number(u.treinta_centavos);

  // Regalía mensual (migración 0208): clientes Pro/Business activos del
  // vendedor. "Generando" = ya en su mes 7+; "en camino" = todavía no.
  const hoy = new Date();
  const periodoActual = periodoRegaliaPR(hoy);
  const regalia = {
    proGenerando: 0,
    businessGenerando: 0,
    tradingGenerando: 0,
    proEnCamino: 0,
    businessEnCamino: 0,
    tradingEnCamino: 0,
    porProCentavos: regaliaMensualCentavos("pro"),
    porBusinessCentavos: regaliaMensualCentavos("proplus"),
    porTradingCentavos: regaliaMensualCentavos("core_trading"),
    mensualCentavos: 0,
    proximoInicio: null as string | null,
    esteMesCentavos: 0,
    acumuladaCentavos: 0,
  };
  for (const cliente of clientes ?? []) {
    const planR = planRegaliaDe(cliente.plan as string, (cliente as { trading_incluido?: boolean | null }).trading_incluido);
    if (cliente.plan_status !== "active" || !planR) continue;
    const primerPago = estadoPorCliente.get(cliente.id)?.primer_pago_at as string | undefined;
    if (!primerPago) continue;
    if (yaGeneraRegalia(primerPago, hoy)) {
      if (planR === "pro") regalia.proGenerando += 1;
      else if (planR === "proplus") regalia.businessGenerando += 1;
      else regalia.tradingGenerando += 1;
    } else {
      if (planR === "pro") regalia.proEnCamino += 1;
      else if (planR === "proplus") regalia.businessEnCamino += 1;
      else regalia.tradingEnCamino += 1;
      const inicio = inicioRegalia(primerPago).toISOString();
      if (!regalia.proximoInicio || inicio < regalia.proximoInicio) regalia.proximoInicio = inicio;
    }
  }
  regalia.mensualCentavos =
    regalia.proGenerando * regalia.porProCentavos +
    regalia.businessGenerando * regalia.porBusinessCentavos +
    regalia.tradingGenerando * regalia.porTradingCentavos;
  for (const c of comisiones ?? []) {
    if (c.tipo_comision !== "regalia" || c.estado === "reversada") continue;
    regalia.acumuladaCentavos += Number(c.comision_centavos);
    if (Number(c.ciclo_numero) === periodoActual) regalia.esteMesCentavos += Number(c.comision_centavos);
  }

  return NextResponse.json({
    ok: true,
    regalia,
    socio: { nombre: socio.nombre, codigo: (socio as { codigo?: string | null }).codigo ?? null },
    totalCobradoCentavos,
    totalPendienteCentavos,
    totalRetenidoCentavos,
    totalTreintaEsperaCentavos,
    totalPendienteBrutoCentavos,
    totalRetenidoPendienteCentavos,
    totalRetenidoAnioCentavos,
    anioRetencion: anioActual,
    // Fecha del próximo pago (9 nov 2026): la que fijó el founder a mano si
    // todavía no ha pasado; si no, la próxima quincena automática (15 o
    // último día del mes, movida al próximo día laborable).
    proximaFechaPago: (() => {
      const hoyPR = fechaHoyPR();
      const manual = (socio as { proxima_fecha_pago?: string | null }).proxima_fecha_pago ?? null;
      return manual && manual >= hoyPR ? manual : proximaFechaPago(hoyPR);
    })(),
    clientes: filas,
  });
}
