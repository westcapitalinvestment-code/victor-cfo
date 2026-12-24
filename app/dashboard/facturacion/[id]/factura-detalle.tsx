"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import QRCode from "react-qr-code";
import { createClient } from "@/lib/supabase/client";
import { formatMoney, formatFecha } from "@/lib/format";
import { fechaHoyPR } from "@/lib/hora-pr";
import { abonosDe, pagadoDe, saldoDe, esParcial, nuevoIdAbono, cambiosPorAbonos, type Abono } from "@/lib/factura-saldo";

// 28 sept 2026, pedido de Joel: "que ningún cliente se vaya sin pagar
// porque la plataforma no soporte algo" — el QR apunta a /cobro/[id]
// (página pública nueva), que le ofrece al cliente Tarjeta (con Apple
// Pay/Google Pay automático via Stripe Checkout) Y ATH Móvil real, sin que
// tenga que escoger cuál QR escanear — un solo código, el cliente decide
// adentro.
const SITE_URL = "https://www.victorcfo.com";

type Item = {
  id: string;
  descripcion: string;
  detalle: string | null;
  cantidad: number;
  precio_unitario: number;
  subtotal_linea: number | null;
  // Para "Seguimientos de clientes" (24 sept 2026) — al marcar la factura
  // pagada, se revisa si el servicio de cada línea tiene
  // intervalo_seguimiento_meses configurado en el catálogo.
  service_id: string | null;
};

type Adjunto = { id: string; nombre_archivo: string };

type Factura = {
  id: string;
  // owner_id/entity_id/client_id (24 sept 2026) — necesarios para crear el
  // registro en seguimientos_clientes al marcar pagada (no venían antes
  // porque la pantalla solo usaba clients(...)/business_entities(...)).
  owner_id: string;
  entity_id: string | null;
  client_id: string;
  numero: string;
  subtotal: number;
  ivu_pct: number;
  ivu_monto: number;
  retencion_pct: number;
  retencion_monto: number;
  total: number;
  deposito_monto: number | null;
  // Migración 0123 (1 oct 2026, #781) — propina recibida al cobrar, FUERA
  // de subtotal/total a propósito: no es venta tributable ni ingreso del
  // negocio. Ver comentario largo en la migración.
  propina_monto: number | null;
  // Pagos parciales (migración 0244, 24 dic 2026). abonos = cada pago recibido; null en facturas que
  // se marcaron pagadas de una vez. monto_pagado lo calcula un trigger.
  abonos?: Abono[] | null;
  monto_pagado?: number | null;
  estado: string;
  fecha_emision: string;
  fecha_vencimiento: string | null;
  metodo_pago: string | null;
  // Fecha real en que llegó el pago (migración 0046) — distinta de
  // fecha_emision. Nula en facturas marcadas pagadas antes de este campo
  // existir.
  fecha_pago: string | null;
  // Fase 1 reconciliación bruto/neto (1 oct 2026) — fee_real viene del
  // webhook de Stripe Connect (balance_transaction real, no estimado) en
  // cuanto el cliente paga el link de cobro. fee_fuente==='real' es la
  // única señal confiable de que ya llegó (si es null, el pago se marcó
  // pagada por otra vía — manual, ATH, etc. — y no hay fee de Stripe que
  // mostrar aquí).
  fee_real: number | null;
  fee_adicional?: number | null;
  monto_neto_real: number | null;
  fee_fuente: "real" | "estimado" | null;
  // Conciliación automática de depósitos (migración 0131, 2 oct 2026) —
  // true cuando VICTOR encontró solo el match de monto+fecha+entidad entre
  // un depósito bancario y esta factura, sin que Joel tocara nada.
  pago_auto_conciliado: boolean;
  notas: string | null;
  metodos_cobro_aceptados: string[] | null;
  late_fee_habilitado: boolean;
  late_fee_tipo: string | null;
  late_fee_monto: number;
  late_fee_dias_gracia: number;
  recargo_mora_monto?: number | null;
  clients: { name: string; email: string | null; telefono: string | null; tax_id: string | null } | null;
  business_entities: {
    name: string;
    ein: string | null;
    municipio: string | null;
    phone: string | null;
    address: string | null;
    zip: string | null;
    invoice_footer: string | null;
    ivu_applies: boolean;
    stripe_connect_account_id: string | null;
    stripe_connect_charges_enabled: boolean;
  } | null;
};

const EXTENSIONES_IMAGEN = [".jpg", ".jpeg", ".png", ".gif", ".webp", ".heic"];
function esImagen(nombre: string): boolean {
  const n = nombre.toLowerCase();
  return EXTENSIONES_IMAGEN.some((ext) => n.endsWith(ext));
}

// "ATH Móvil" = transferencia personal normal, sin fee. "ATH Móvil Business"
// = cobrado por el pATH de la entidad, con fee de 2.25% (mín. $0.06). Antes
// de esta separación (2 sept 2026) no había forma de distinguir un pago real
// entre los dos, y "Gasto procesamiento de pagos" le inventaba un fee a
// pagos ATH que en realidad fueron personales.
const METODOS_PAGO = ["ATH Móvil", "ATH Móvil Business", "Transferencia", "Cheque", "Efectivo", "Tarjeta", "Otro"];

// Mismos datos que en Nueva/Editar Factura y en "Gasto procesamiento de
// pagos" — al registrar el pago aquí (2 sept 2026, pedido de Joel: "debe
// cambiar arriba y añadir esos $[fee] de fee pq no hay manera de
// ajustarlo") se muestra de una vez cuánto se va a descontar según el
// método elegido, para que no sea sorpresa después en Reportes.
const ATH_FEE_PCT = 0.0225;
const ATH_FEE_MINIMO = 0.06;
const STRIPE_FEE_PCT = 0.029;
const STRIPE_FEE_FIJO = 0.3;
function feeEstimadoPago(total: number, metodo: string): number {
  if (metodo === "ATH Móvil Business") return Math.max(total * ATH_FEE_PCT, ATH_FEE_MINIMO);
  if (metodo === "Tarjeta") return total * STRIPE_FEE_PCT + STRIPE_FEE_FIJO;
  return 0;
}

function hoyVencida(f: Factura): boolean {
  return f.estado !== "pagada" && f.estado !== "borrador" && f.estado !== "anulada" && !!f.fecha_vencimiento && f.fecha_vencimiento < new Date().toISOString().slice(0, 10);
}

// Fix (30 sept 2026): new Date().toISOString() es UTC — en PR, después de
// las 8pm esto ya da la fecha de mañana. fechaHoyPR() usa la zona
// America/Puerto_Rico (mismo criterio que el resto de la app).
function hoyISO(): string {
  return fechaHoyPR();
}

function sumarMeses(fechaISO: string, meses: number): string {
  const d = new Date(`${fechaISO}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + meses);
  return d.toISOString().slice(0, 10);
}

// Convierte cualquier formato de teléfono guardado (787-555-0123, (787)
// 555-0123, etc.) en solo dígitos con código de país para el link de
// WhatsApp — si ya trae 10 dígitos (área de PR/EEUU) le antepone el "1".
function telefonoWhatsapp(telefono: string): string {
  const digitos = telefono.replace(/\D/g, "");
  if (digitos.length === 10) return `1${digitos}`;
  return digitos;
}

export default function FacturaDetalle({
  factura,
  items,
  adjuntosIniciales,
  negocioNombre,
  basePath = "/dashboard/facturacion",
  modoAdmin = false,
}: {
  factura: Factura;
  items: Item[];
  adjuntosIniciales: Adjunto[];
  negocioNombre: string;
  basePath?: string;
  // Editar/Eliminar factura no están en el acceso base que Joel definió
  // para Admin/Secretaria ("Ver y crear facturas/cotizaciones, Registrar
  // pagos y cobros") — se esconden en modoAdmin en vez de dejar un link
  // roto (la ruta /editar todavía no existe bajo /admin) o exponer un
  // borrado que no le corresponde a un admin.
  modoAdmin?: boolean;
}) {
  const router = useRouter();
  const supabase = createClient();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [metodoPago, setMetodoPago] = useState(METODOS_PAGO[0]);
  // Fecha real del pago (2 sept 2026, pedido de Joel: "el pago salio el dia
  // 1 pero me pago el dia 2 y tal como esta sale que todos pagaran el dia
  // 1") — por defecto hoy, pero editable porque el pago pudo haber llegado
  // otro día.
  const [fechaPago, setFechaPago] = useState(hoyISO());
  // Propina (migración 0123, 1 oct 2026, #781) — separada del total a
  // propósito (ver comentario en el tipo Factura). Se captura al mismo
  // tiempo que el método/fecha de pago porque es cuando el dueño ya sabe
  // cuánto le dejaron; nunca se suma a lo que la factura "debía" cobrar.
  const [propina, setPropina] = useState("0");
  const [confirmandoPago, setConfirmandoPago] = useState(false);
  // Pago parcial (24 dic 2026, pedido de Joel: "la factura era de $620 pero me pagó solo los $400 de
  // la mensualidad"). El monto viene lleno con lo que falta, pero se puede cambiar.
  const [montoPago, setMontoPago] = useState(String(saldoDe(factura) || Number(factura.total)));
  const [abonoEditando, setAbonoEditando] = useState<Abono | null>(null);
  // Editar método/fecha de pago DESPUÉS de marcada pagada (3 sept 2026,
  // pedido de Joel: "pudiera entrar algo equivocado en el pago y si tiene
  // que editarse ahora mismo no se puede") — antes, una vez pagada, el
  // método y la fecha quedaban fijos para siempre, sin forma de corregir un
  // error de captura (ej. marcó "ATH Móvil" pero en realidad fue
  // Transferencia). Esto NO reabre la factura completa (líneas/cliente/
  // total) — eso sigue bloqueado a propósito una vez cobrada, porque
  // cambiar el total después de que el balance ya dice $0.00 sí sería un
  // problema real de cuadre.
  const [editandoPago, setEditandoPago] = useState(false);
  const [eliminando, setEliminando] = useState(false);
  const [confirmarEliminar, setConfirmarEliminar] = useState(false);

  // Cobro real con tarjeta vía Stripe Connect (migración 0065, 3 sept
  // 2026) — separado de "Registrar pago", que solo anota a mano un cobro
  // que ya pasó por fuera. Este genera un link de Stripe Checkout de
  // verdad, a nombre de la cuenta conectada del negocio, y el webhook de
  // Connect marca la factura pagada solo — no hace falta "Registrar pago"
  // después.
  const [cobrando, setCobrando] = useState(false);
  const [linkCobro, setLinkCobro] = useState<string | null>(null);
  const [mostrarQR, setMostrarQR] = useState(false);
  // Cobro Rápido (28 sept 2026) redirige aquí con ?qr=1 justo después de
  // crear la factura mínima, para que el QR ya esté abierto y el dueño no
  // tenga que buscar el botón — el punto de Cobro Rápido es no perder
  // tiempo con el cliente esperando al lado.
  const searchParams = useSearchParams();
  useEffect(() => {
    if (searchParams?.get("qr") === "1") setMostrarQR(true);
  }, [searchParams]);

  // Acciones estilo FreshBooks (15 oct 2026): duplicar, anular (void) y nota
  // de crédito / reembolso. Ver app/api/facturas/[id]/{duplicar,anular,nota-credito}.
  const [accionCargando, setAccionCargando] = useState<string | null>(null);
  const [panelAccion, setPanelAccion] = useState<"anular" | "nota" | null>(null);
  const [motivoAnular, setMotivoAnular] = useState("");
  const [montoNota, setMontoNota] = useState("");
  const [motivoNota, setMotivoNota] = useState("");
  const [metodoReembolso, setMetodoReembolso] = useState("Transferencia");
  const [notas, setNotas] = useState<
    { id: string; numero: string; tipo: string; monto: number; motivo: string | null; fecha: string; metodo_reembolso: string | null }[]
  >([]);
  useEffect(() => {
    let vivo = true;
    fetch(`/api/facturas/${factura.id}/nota-credito`)
      .then((r) => r.json())
      .then((d) => {
        if (vivo && d?.ok) setNotas(d.notas ?? []);
      })
      .catch(() => {});
    return () => {
      vivo = false;
    };
  }, [factura.id, factura.total]);

  async function duplicarFactura() {
    setAccionCargando("duplicar");
    setError(null);
    const res = await fetch(`/api/facturas/${factura.id}/duplicar`, { method: "POST" });
    const data = await res.json().catch(() => null);
    setAccionCargando(null);
    if (!res.ok || !data?.ok) {
      setError(data?.error ?? "No se pudo duplicar la factura.");
      return;
    }
    router.push(`${basePath}/${data.id}`);
    router.refresh();
  }

  const [portalCopiado, setPortalCopiado] = useState(false);
  async function copiarLinkPortal() {
    setError(null);
    const res = await fetch(`/api/clientes/${factura.client_id}/portal-link`);
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.url) {
      setError(data?.error ?? "No se pudo obtener el enlace del portal.");
      return;
    }
    try {
      await navigator.clipboard.writeText(data.url);
      setPortalCopiado(true);
      setTimeout(() => setPortalCopiado(false), 3000);
    } catch {
      window.prompt("Copia este enlace:", data.url);
    }
  }

  async function quitarRecargo() {
    if (!window.confirm("¿Quitar el recargo por mora de esta factura?")) return;
    setAccionCargando("recargo");
    setError(null);
    const res = await fetch(`/api/facturas/${factura.id}/recargo-mora`, { method: "DELETE" });
    const data = await res.json().catch(() => null);
    setAccionCargando(null);
    if (!res.ok || !data?.ok) {
      setError(data?.error ?? "No se pudo quitar el recargo.");
      return;
    }
    router.refresh();
  }

  async function anularFactura() {
    setAccionCargando("anular");
    setError(null);
    const res = await fetch(`/api/facturas/${factura.id}/anular`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ motivo: motivoAnular }),
    });
    const data = await res.json().catch(() => null);
    setAccionCargando(null);
    if (!res.ok || !data?.ok) {
      setError(data?.error ?? "No se pudo anular la factura.");
      return;
    }
    setPanelAccion(null);
    router.refresh();
  }

  async function crearNotaCredito() {
    setAccionCargando("nota");
    setError(null);
    const res = await fetch(`/api/facturas/${factura.id}/nota-credito`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ monto: Number(montoNota), motivo: motivoNota, metodo_reembolso: metodoReembolso }),
    });
    const data = await res.json().catch(() => null);
    setAccionCargando(null);
    if (!res.ok || !data?.ok) {
      setError(data?.error ?? "No se pudo crear la nota.");
      return;
    }
    setPanelAccion(null);
    setMontoNota("");
    setMotivoNota("");
    router.refresh();
  }

  const [enviandoEmail, setEnviandoEmail] = useState(false);
  // Confirmación visible de envío (21 sept 2026, pedido de Joel: le dio
  // click, no vio ningún cambio — la factura ya estaba "enviada" así que
  // router.refresh() no mueve nada en pantalla — y le volvió a dar,
  // mandando el correo 2 veces). El botón solo mostraba "..." un instante;
  // ahora se queda en "✓ Enviado" unos segundos y deshabilitado, para que
  // sea imposible mandarlo doble por impaciencia.
  const [emailEnviado, setEmailEnviado] = useState(false);
  const [adjuntos, setAdjuntos] = useState(adjuntosIniciales);
  const [subiendo, setSubiendo] = useState(false);
  const [borrandoId, setBorrandoId] = useState<string | null>(null);
  const inputCamaraRef = useRef<HTMLInputElement>(null);
  const inputArchivoRef = useRef<HTMLInputElement>(null);

  const clienteNombre = factura.clients?.name ?? "Sin cliente";
  const entidadNombre = factura.business_entities?.name ?? "";
  const vencida = hoyVencida(factura);
  const estadoTexto = vencida ? "vencida" : factura.estado;
  const parcial = esParcial(factura);
  const pagado = pagadoDe(factura);
  const saldo = saldoDe(factura);
  const abonos = abonosDe(factura);

  // "Seguimientos de clientes" (24 sept 2026, pedido de Joel: negocios de
  // mantenimiento pierden clientes por falta de organización — "el del A/C
  // fue el 9 enero 2024 y no le he realizado más ninguno"). Al marcar la
  // factura pagada, si alguna línea usa un servicio del catálogo con
  // intervalo_seguimiento_meses configurado, se crea o actualiza un
  // seguimiento con la próxima fecha para que VICTOR/el dueño le vuelvan a
  // dar seguimiento a ese cliente. NO se manda ninguna factura/cotización —
  // solo queda el registro para el cron de recordatorios (ver
  // app/api/cron/seguimientos-clientes).
  //
  // Usa SELECT-then-INSERT-or-UPDATE en vez de .upsert() porque el índice
  // único de la tabla es parcial (WHERE estado IN (...)) y Supabase-js no
  // apunta onConflict a índices parciales de forma confiable.
  async function crearSeguimientosSiAplica(fechaServicio: string) {
    const serviceIds = Array.from(new Set(items.map((it) => it.service_id).filter((id): id is string => !!id)));
    if (serviceIds.length === 0) return;

    const { data: servicios } = await supabase
      .from("services")
      .select("id, intervalo_seguimiento_meses")
      .in("id", serviceIds);
    const conSeguimiento = (servicios ?? []).filter(
      (s): s is { id: string; intervalo_seguimiento_meses: number } => !!s.intervalo_seguimiento_meses
    );
    if (conSeguimiento.length === 0) return;

    for (const s of conSeguimiento) {
      const fechaProximo = sumarMeses(fechaServicio, s.intervalo_seguimiento_meses);
      const { data: existente } = await supabase
        .from("seguimientos_clientes")
        .select("id")
        .eq("client_id", factura.client_id)
        .eq("service_id", s.id)
        .in("estado", ["pendiente", "contactado", "agendado"])
        .maybeSingle();

      if (existente) {
        await supabase
          .from("seguimientos_clientes")
          .update({
            fecha_servicio: fechaServicio,
            fecha_proximo: fechaProximo,
            factura_origen_id: factura.id,
            estado: "pendiente",
            ultimo_recordatorio_enviado_en: null,
            updated_at: new Date().toISOString(),
          })
          .eq("id", existente.id);
      } else {
        await supabase.from("seguimientos_clientes").insert({
          owner_id: factura.owner_id,
          entity_id: factura.entity_id,
          client_id: factura.client_id,
          service_id: s.id,
          factura_origen_id: factura.id,
          fecha_servicio: fechaServicio,
          fecha_proximo: fechaProximo,
          estado: "pendiente",
        });
      }
    }
  }

  // Fee extra no recuperable (migración 0149) — p.ej. cobro duplicado que se
  // reembolsó: Stripe no devuelve el fee del reembolsado, es gasto deducible.
  const [editandoFeeExtra, setEditandoFeeExtra] = useState(false);
  const [feeExtraTxt, setFeeExtraTxt] = useState(String(factura.fee_adicional ?? 0));
  async function guardarFeeExtra() {
    const monto = Math.round(Number(feeExtraTxt.replace(",", ".")) * 100) / 100;
    if (!Number.isFinite(monto) || monto < 0) {
      setError("Escribe un monto válido (0 o mayor).");
      return;
    }
    setLoading(true);
    setError(null);
    const { error: updateError } = await supabase.from("invoices").update({ fee_adicional: monto }).eq("id", factura.id);
    setLoading(false);
    if (updateError) {
      setError(updateError.message);
      return;
    }
    setEditandoFeeExtra(false);
    router.refresh();
  }

  async function actualizarEstado(
    nuevoEstado: string,
    extra?: { metodo_pago?: string; fecha_pago?: string; propina_monto?: number }
  ) {
    setLoading(true);
    setError(null);
    const { error: updateError } = await supabase
      .from("invoices")
      .update({ estado: nuevoEstado, ...(extra ?? {}) })
      .eq("id", factura.id);
    if (updateError) {
      setLoading(false);
      setError(updateError.message);
      return;
    }
    if (nuevoEstado === "pagada") {
      await crearSeguimientosSiAplica(extra?.fecha_pago ?? factura.fecha_pago ?? hoyISO());
    }
    setLoading(false);
    router.refresh();
  }

  function abrirEditarPago() {
    setMetodoPago(factura.metodo_pago ?? METODOS_PAGO[0]);
    setFechaPago(factura.fecha_pago ?? hoyISO());
    setPropina(String(factura.propina_monto ?? 0));
    setMontoPago(String(Number(factura.total)));
    setEditandoPago(true);
  }

  async function guardarEdicionPago() {
    const monto = Math.round((Number(montoPago) || 0) * 100) / 100;
    const total = Number(factura.total);
    // Si al corregir ponen menos del total, la factura vuelve a tener balance: ese pago pasa a ser un
    // abono y la factura deja de estar pagada.
    if (abonosDe(factura).length === 0 && monto > 0 && monto < total - 0.004) {
      await guardarAbonos([{ id: nuevoIdAbono(), monto, fecha: fechaPago, metodo: metodoPago }]);
      setEditandoPago(false);
      return;
    }
    await actualizarEstado("pagada", {
      metodo_pago: metodoPago,
      fecha_pago: fechaPago,
      propina_monto: Number(propina) || 0,
    });
    setEditandoPago(false);
  }

  async function guardarAbonos(lista: Abono[]) {
    setLoading(true);
    setError(null);
    const { cambios, completa, ultimo } = cambiosPorAbonos(factura, lista);
    if (completa) cambios.propina_monto = Number(propina) || 0;
    const { error: updateError } = await supabase.from("invoices").update(cambios).eq("id", factura.id);
    if (updateError) {
      setLoading(false);
      setError(updateError.message);
      return;
    }
    if (completa && ultimo && factura.estado !== "pagada") {
      await crearSeguimientosSiAplica(ultimo.fecha);
    }
    setLoading(false);
    setConfirmandoPago(false);
    setAbonoEditando(null);
    router.refresh();
  }

  async function registrarPago() {
    const monto = Math.round((Number(montoPago) || 0) * 100) / 100;
    if (monto <= 0) {
      setError("Pon cuánto te pagaron.");
      return;
    }
    const saldo = saldoDe(factura);
    if (monto > saldo + 0.004) {
      setError(`El pago (${formatMoney(monto)}) es mayor que lo que falta por cobrar (${formatMoney(saldo)}).`);
      return;
    }
    // Pago completo de una factura sin abonos previos: igual que siempre (sin historial de abonos).
    if (abonosDe(factura).length === 0 && monto >= Number(factura.total) - 0.004) {
      await actualizarEstado("pagada", { metodo_pago: metodoPago, fecha_pago: fechaPago, propina_monto: Number(propina) || 0 });
      return;
    }
    await guardarAbonos([...abonosDe(factura), { id: nuevoIdAbono(), monto, fecha: fechaPago, metodo: metodoPago }]);
  }

  async function guardarAbonoEditado() {
    if (!abonoEditando) return;
    const lista = abonosDe(factura).map((a) => (a.id === abonoEditando.id ? abonoEditando : a));
    const suma = lista.reduce((s, a) => s + Number(a.monto), 0);
    if (suma > Number(factura.total) + 0.004) {
      setError(`Con ese cambio los pagos (${formatMoney(suma)}) pasan del total de la factura (${formatMoney(Number(factura.total))}).`);
      return;
    }
    await guardarAbonos(lista);
  }

  async function borrarAbono(id: string) {
    if (!window.confirm("¿Borrar este pago? La factura vuelve a quedar con ese balance pendiente.")) return;
    await guardarAbonos(abonosDe(factura).filter((a) => a.id !== id));
  }

  async function subirEvidencia(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (files.length === 0) return;

    setSubiendo(true);
    setError(null);

    for (const file of files) {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("invoiceId", factura.id);

      const res = await fetch("/api/facturas/adjuntos/upload", { method: "POST", body: formData });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        setError(data.error ?? "No se pudo subir el archivo.");
        continue;
      }
      setAdjuntos((prev) => [...prev, { id: data.id, nombre_archivo: file.name }]);
    }

    setSubiendo(false);
  }

  async function borrarEvidencia(id: string) {
    setBorrandoId(id);
    setError(null);
    const res = await fetch(`/api/facturas/adjuntos/${id}`, { method: "DELETE" });
    setBorrandoId(null);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error ?? "No se pudo eliminar el archivo.");
      return;
    }
    setAdjuntos((prev) => prev.filter((a) => a.id !== id));
  }

  async function enviarPorWhatsapp() {
    if (factura.estado === "borrador") {
      await actualizarEstado("enviada");
    }
    // Sin el monto en el mensaje a propósito (pedido de Joel) — que el
    // cliente lo descubra al abrir el documento, no antes. El link manda
    // directo al PDF, que ya trae el detalle completo de lo que justifica
    // el precio.
    const linkPDF = `${window.location.origin}/api/facturas/${factura.id}/pdf`;
    const vencePart = factura.fecha_vencimiento ? ` Vence el ${formatFecha(factura.fecha_vencimiento)}.` : "";
    const mensajeConLink = `Hola ${clienteNombre}, aquí tienes tu factura ${factura.numero}${
      entidadNombre ? ` de ${entidadNombre}` : ""
    }.${vencePart} Aquí la puedes ver: ${linkPDF} ¡Gracias por tu confianza!`;
    const destino = factura.clients?.telefono ? telefonoWhatsapp(factura.clients.telefono) : "";
    const url = `https://wa.me/${destino}?text=${encodeURIComponent(mensajeConLink)}`;
    window.open(url, "_blank");
  }

  // Genera el link real de Stripe Checkout (Connect Standard) para esta
  // factura y lo manda directo por WhatsApp — mismo criterio que
  // enviarPorWhatsapp: si la factura seguía en borrador, la marca enviada
  // primero.
  async function cobrarConTarjeta() {
    setCobrando(true);
    setError(null);
    if (factura.estado === "borrador") {
      await actualizarEstado("enviada");
    }
    const res = await fetch("/api/stripe-connect/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ invoiceId: factura.id }),
    });
    const data = await res.json().catch(() => ({}));
    setCobrando(false);
    if (!res.ok || !data.url) {
      setError(data.error ?? "No se pudo generar el link de cobro.");
      return;
    }
    setLinkCobro(data.url);
  }

  function enviarLinkCobroPorWhatsapp() {
    if (!linkCobro) return;
    const mensaje = `Hola ${clienteNombre}, aquí puedes pagar tu factura ${factura.numero}${
      entidadNombre ? ` de ${entidadNombre}` : ""
    } con tarjeta: ${linkCobro}`;
    const destino = factura.clients?.telefono ? telefonoWhatsapp(factura.clients.telefono) : "";
    window.open(`https://wa.me/${destino}?text=${encodeURIComponent(mensaje)}`, "_blank");
  }

  // Envío manual por correo (21 sept 2026, pedido de Joel: "obvio ese boton
  // debe existir") — hasta ahora solo las facturas recurrentes generadas por
  // el cron mandaban email real; esta pantalla solo tenía WhatsApp. Reusa el
  // mismo endpoint/función que el cron (ver app/api/facturas/[id]/enviar-email).
  async function enviarPorEmail() {
    if (enviandoEmail || emailEnviado) return; // guarda extra contra doble-click
    setEnviandoEmail(true);
    setError(null);
    const res = await fetch(`/api/facturas/${factura.id}/enviar-email`, { method: "POST" });
    const data = await res.json().catch(() => ({}));
    setEnviandoEmail(false);
    if (!res.ok) {
      setError(data.error ?? "No se pudo enviar el correo.");
      return;
    }
    setEmailEnviado(true);
    setTimeout(() => setEmailEnviado(false), 5000);
    router.refresh();
  }

  // PDF real generado en el servidor (app/api/facturas/[id]/pdf) — no es
  // una captura de pantalla ni window.print(), es un documento limpio
  // armado con pdf-lib. El link es público (por UUID) para que también
  // funcione cuando se comparte por WhatsApp sin que el cliente tenga que
  // iniciar sesión.
  function urlPDF() {
    return `${window.location.origin}/api/facturas/${factura.id}/pdf`;
  }

  async function eliminarFactura() {
    if (!confirmarEliminar) {
      setConfirmarEliminar(true);
      return;
    }
    setEliminando(true);
    setError(null);
    const { error: deleteError } = await supabase.from("invoices").delete().eq("id", factura.id);
    setEliminando(false);
    if (deleteError) {
      setError(deleteError.message);
      return;
    }
    router.push(basePath);
    router.refresh();
  }

  return (
    <div className="mx-auto max-w-2xl px-6 py-8">
      {/* Estilos de impresión — "Enviar a impresora > Guardar como PDF" en
          el navegador queda como una forma gratis de exportar la factura
          sin añadir ninguna librería nueva. Solo se ve la tarjeta de la
          factura; se esconde todo lo demás (nav, botones, subida de
          archivos, etc). */}
      <style>{`
        @media print {
          .no-imprimir { display: none !important; }
          .factura-imprimible {
            border: none !important;
            box-shadow: none !important;
            padding: 0 !important;
          }
        }
      `}</style>

      <div className="no-imprimir mb-6 flex items-center justify-between">
        <button onClick={() => router.push(basePath)} className="vc-btn-back">
          ← Atrás
        </button>
      </div>

      <div className="vc-card factura-imprimible flex flex-col gap-3">
        {error && <p className="no-imprimir text-xs text-red">{error}</p>}
        {emailEnviado && <p className="no-imprimir text-xs text-teal">✓ Correo enviado.</p>}

        {/* Ni el nombre personal del dueño ni el RUC/EIN van en la factura
            (pedido de Joel, 1 sept 2026) — solo la identidad del negocio. */}
        <div className="border-b border-border pb-3">
          <p className="text-sm font-medium">{entidadNombre}</p>
          {factura.business_entities?.address && (
            <p className="text-xs text-muted">{factura.business_entities.address}</p>
          )}
          {factura.business_entities?.municipio && (
            <p className="text-xs text-muted">
              {factura.business_entities.municipio}, PR{factura.business_entities.zip ? ` ${factura.business_entities.zip}` : ""}
            </p>
          )}
          {factura.business_entities?.phone && (
            <p className="text-xs text-muted">{factura.business_entities.phone}</p>
          )}
        </div>

        <div className="flex items-start justify-between">
          <div>
            <p className="text-lg font-medium">{factura.numero}</p>
            <p className="text-xs text-muted">
              {clienteNombre} {entidadNombre && `· ${entidadNombre}`}
            </p>
            {factura.clients?.email && <p className="text-xs text-muted">{factura.clients.email}</p>}
            {factura.clients?.tax_id && <p className="text-xs text-muted">RUC: {factura.clients.tax_id}</p>}
          </div>
          <span
            className={`rounded px-2 py-1 text-xs font-medium ${
              estadoTexto === "pagada"
                ? "bg-teal text-white"
                : estadoTexto === "vencida" || estadoTexto === "anulada"
                ? "bg-red/10 text-red"
                : estadoTexto === "borrador"
                ? "bg-border text-muted"
                : parcial
                ? "bg-amb/10 text-amb"
                : "bg-teal/10 text-teal"
            }`}
          >
            {estadoTexto === "vencida" && parcial
              ? "Vencida · pago parcial"
              : parcial
              ? "Pago parcial"
              : estadoTexto === "pagada"
              ? "Pagada"
              : estadoTexto === "anulada"
              ? "Anulada"
              : estadoTexto === "vencida"
              ? "Vencida"
              : estadoTexto === "borrador"
              ? "Borrador"
              : estadoTexto === "vista"
              ? "Vista"
              : "Enviada"}
          </span>
        </div>

        <div className="flex justify-between text-xs text-muted">
          <span>Emitida: {formatFecha(factura.fecha_emision)}</span>
          {factura.fecha_vencimiento && <span>Vence: {formatFecha(factura.fecha_vencimiento)}</span>}
        </div>

        <div className="rounded-lg border border-border">
          {items.map((it) => (
            <div key={it.id} className="flex items-center justify-between border-b border-border p-2.5 text-sm last:border-0">
              <div>
                <p>{it.descripcion}</p>
                {it.detalle && <p className="text-xs text-muted">{it.detalle}</p>}
                <p className="text-xs text-muted">
                  {it.cantidad} × {formatMoney(it.precio_unitario)}
                </p>
              </div>
              <span>{formatMoney(it.subtotal_linea ?? it.cantidad * it.precio_unitario)}</span>
            </div>
          ))}
        </div>

        <div className="rounded-lg border border-border bg-bg p-3 text-sm">
          <div className="flex justify-between py-0.5">
            <span className="text-muted">Subtotal</span>
            <span>{formatMoney(factura.subtotal)}</span>
          </div>
          {factura.business_entities?.ivu_applies && (
            <div className="flex justify-between py-0.5">
              <span className="text-muted">IVU ({factura.ivu_pct}%)</span>
              <span>+{formatMoney(factura.ivu_monto)}</span>
            </div>
          )}
          {factura.retencion_pct > 0 && (
            <div className="flex justify-between py-0.5">
              <span className="text-muted">Retención ({factura.retencion_pct}%)</span>
              <span>-{formatMoney(factura.retencion_monto)}</span>
            </div>
          )}
          <div className="mt-1 flex justify-between border-t border-border pt-1.5 font-medium">
            <span>Total</span>
            <span>{formatMoney(factura.total)}</span>
          </div>
          {factura.estado === "pagada" ? (
            // Factura pagada (2 sept 2026, pedido de Joel, calcado de
            // FreshBooks: "Amount Paid" + "Amount Due $0.00") — en vez de
            // seguir mostrando el total como si se debiera, se muestra lo
            // que de verdad importa: cuánto se pagó y que el balance es
            // $0.00. Reemplaza la ruptura de depósito, que ya no aplica una
            // vez la factura está completamente cobrada.
            <>
              <div className="flex justify-between py-0.5">
                <span className="text-muted">Monto pagado</span>
                <span className="text-teal">{formatMoney(factura.total)}</span>
              </div>
              {/* Fase 1 reconciliación bruto/neto (1 oct 2026) — si el pago
                  llegó por el link de cobro de Stripe, el webhook ya trajo
                  el fee REAL (no el estimado de 2.9%+$0.30). Se muestra
                  aquí para que Joel vea de un vistazo lo mismo que ve en el
                  Dashboard de Stripe (Payment breakdown → Stripe processing
                  fees / Net amount), sin tener que ir a buscarlo allá. */}
              {factura.fee_fuente === "real" && factura.fee_real !== null && (
                <>
                  <div className="flex justify-between py-0.5">
                    <span className="text-muted">Fee de Stripe</span>
                    <span className="text-red">-{formatMoney(factura.fee_real)}</span>
                  </div>
                  <div className="flex justify-between py-0.5">
                    <span className="text-muted">Neto recibido</span>
                    <span>{formatMoney(factura.monto_neto_real ?? factura.total - factura.fee_real)}</span>
                  </div>
                </>
              )}
              <div className="py-0.5 text-xs">
                {editandoFeeExtra ? (
                  <div className="flex items-center gap-2">
                    <span className="text-muted">Fee extra $</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={feeExtraTxt}
                      onChange={(e) => setFeeExtraTxt(e.target.value)}
                      className="w-24 rounded border border-border px-2 py-1"
                    />
                    <button type="button" onClick={guardarFeeExtra} disabled={loading} className="font-medium text-teal">
                      Guardar
                    </button>
                    <button type="button" onClick={() => setEditandoFeeExtra(false)} className="vc-btn-back">
                      Cancelar
                    </button>
                  </div>
                ) : Number(factura.fee_adicional ?? 0) > 0 ? (
                  <div className="flex items-center justify-between">
                    <span className="text-muted">Fee extra no recuperable (ej. cobro duplicado reembolsado)</span>
                    <span>
                      <span className="text-red">-{formatMoney(Number(factura.fee_adicional))}</span>{" "}
                      <button type="button" onClick={() => setEditandoFeeExtra(true)} className="text-teal">
                        Editar
                      </button>
                    </span>
                  </div>
                ) : (
                  <button type="button" onClick={() => setEditandoFeeExtra(true)} className="text-teal">
                    + Agregar fee extra (cobro duplicado reembolsado)
                  </button>
                )}
              </div>
              <div className="mt-1 flex justify-between border-t border-border pt-1.5 font-medium">
                <span>Balance</span>
                <span className="text-teal">{formatMoney(0)}</span>
              </div>
            </>
          ) : (
            (Number(factura.deposito_monto) > 0 || pagado > 0) && (
              <>
                {Number(factura.deposito_monto) > 0 && (
                  <div className="flex justify-between py-0.5">
                    <span className="text-muted">Depósito recibido</span>
                    <span>-{formatMoney(Number(factura.deposito_monto))}</span>
                  </div>
                )}
                {pagado > 0 && (
                  <div className="flex justify-between py-0.5">
                    <span className="text-muted">Pagado</span>
                    <span className="text-teal">-{formatMoney(pagado)}</span>
                  </div>
                )}
                <div className="mt-1 flex justify-between border-t border-border pt-1.5 font-medium">
                  <span>{pagado > 0 ? "Balance pendiente" : "Balance a pagar"}</span>
                  <span className={pagado > 0 ? "text-amb" : ""}>
                    {formatMoney(Math.max(0, saldo - Number(factura.deposito_monto || 0)))}
                  </span>
                </div>
              </>
            )
          )}
        </div>

        {abonos.length > 0 && (
          // Historial de pagos (pagos parciales, 24 dic 2026): cada pago con su fecha y método, y se
          // puede corregir o borrar si se entró mal.
          <div className="rounded-lg border border-border p-3 text-sm">
            <p className="mb-1.5 text-xs uppercase tracking-wide text-muted">Pagos recibidos</p>
            {abonos.map((a) =>
              abonoEditando?.id === a.id ? (
                <div key={a.id} className="flex flex-col gap-2 border-b border-border py-2 last:border-0">
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      className="vc-input flex-1"
                      value={abonoEditando.monto}
                      onChange={(e) => setAbonoEditando({ ...abonoEditando, monto: Number(e.target.value) })}
                    />
                    <input
                      type="date"
                      className="vc-input flex-shrink-0"
                      style={{ width: "auto" }}
                      value={abonoEditando.fecha}
                      onChange={(e) => setAbonoEditando({ ...abonoEditando, fecha: e.target.value })}
                    />
                  </div>
                  <select
                    className="vc-input"
                    value={abonoEditando.metodo}
                    onChange={(e) => setAbonoEditando({ ...abonoEditando, metodo: e.target.value })}
                  >
                    {METODOS_PAGO.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                  <div className="flex gap-2">
                    <button className="vc-btn-primary" style={{ width: "auto" }} disabled={loading} onClick={guardarAbonoEditado}>
                      {loading ? "..." : "Guardar"}
                    </button>
                    <button className="vc-btn-back" disabled={loading} onClick={() => setAbonoEditando(null)}>
                      Cancelar
                    </button>
                  </div>
                </div>
              ) : (
                <div key={a.id} className="flex items-center justify-between gap-2 border-b border-border py-1.5 last:border-0">
                  <span className="text-xs text-muted">
                    {formatFecha(a.fecha)} · {a.metodo}
                  </span>
                  <span className="flex items-center gap-2">
                    <span className="font-medium text-teal">{formatMoney(Number(a.monto))}</span>
                    {!modoAdmin && (
                      <>
                        <button
                          type="button"
                          className="no-imprimir text-muted hover:text-teal"
                          title="Corregir este pago"
                          onClick={() => setAbonoEditando({ ...a })}
                        >
                          <i className="ti ti-edit text-sm" />
                        </button>
                        <button
                          type="button"
                          className="no-imprimir text-muted hover:text-red"
                          title="Borrar este pago"
                          disabled={loading}
                          onClick={() => borrarAbono(a.id)}
                        >
                          <i className="ti ti-trash text-sm" />
                        </button>
                      </>
                    )}
                  </span>
                </div>
              )
            )}
          </div>
        )}

        {factura.metodo_pago && !editandoPago && (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-teal/30 bg-teal/[.05] px-3 py-2 text-xs">
            <div className="flex items-center gap-2">
              <i className="ti ti-check text-teal" />
              <span>
                Pagada vía <strong>{factura.metodo_pago}</strong>
                {factura.fecha_pago && ` el ${formatFecha(factura.fecha_pago)}`}
                {factura.pago_auto_conciliado && (
                  <>
                    {" · "}
                    <span title="VICTOR encontró el depósito en el banco y cerró la factura sola, sin que nadie la marcara pagada a mano.">
                      conciliado automáticamente
                    </span>
                  </>
                )}
                {Number(factura.propina_monto) > 0 && (
                  <>
                    {" · "}
                    propina {formatMoney(Number(factura.propina_monto))} (no es ingreso del negocio)
                  </>
                )}
              </span>
            </div>
            {!modoAdmin && (
              <button
                type="button"
                className="no-imprimir flex-shrink-0 text-muted hover:text-teal"
                onClick={abrirEditarPago}
                title="Corregir método o fecha de pago"
              >
                <i className="ti ti-edit text-sm" />
              </button>
            )}
          </div>
        )}

        {editandoPago && (
          // Corregir método/fecha de un pago YA registrado — ver comentario
          // en el useState de editandoPago. Mismo patrón visual que
          // "Registrar pago" de abajo, pero sin reabrir el resto de la
          // factura.
          <div className="flex flex-col gap-2 rounded-lg border border-teal/30 bg-teal/[.05] p-3 text-xs">
            <p className="text-xs uppercase tracking-wide text-muted">Corregir pago registrado</p>
            {abonos.length === 0 && (
            <div className="flex items-center gap-2">
              <span className="flex-shrink-0 text-muted">Monto que pagó $</span>
              <input
                type="number"
                min="0"
                step="0.01"
                className="vc-input flex-1"
                value={montoPago}
                onChange={(e) => setMontoPago(e.target.value)}
              />
            </div>
            )}
            {abonos.length === 0 && Number(montoPago) > 0 && Number(montoPago) < Number(factura.total) - 0.004 && (
              <p className="text-amb">
                Quedará pendiente {formatMoney(Number(factura.total) - Number(montoPago))} y la factura vuelve a estar por cobrar.
              </p>
            )}
            <div className="flex items-center gap-2">
              <select className="vc-input flex-1" value={metodoPago} onChange={(e) => setMetodoPago(e.target.value)}>
                {METODOS_PAGO.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
              <input
                type="date"
                className="vc-input flex-shrink-0"
                style={{ width: "auto" }}
                value={fechaPago}
                onChange={(e) => setFechaPago(e.target.value)}
              />
            </div>
            <div className="flex items-center gap-2">
              <span className="flex-shrink-0 text-muted">Propina recibida</span>
              <input
                type="number"
                min="0"
                step="0.01"
                className="vc-input flex-1"
                value={propina}
                onChange={(e) => setPropina(e.target.value)}
              />
            </div>
            <div className="flex gap-2">
              <button className="vc-btn-primary flex-1" style={{ width: "auto" }} disabled={loading} onClick={guardarEdicionPago}>
                {loading ? "..." : "Guardar corrección"}
              </button>
              <button className="vc-btn-back" disabled={loading} onClick={() => setEditandoPago(false)}>
                Cancelar
              </button>
            </div>
          </div>
        )}

        {factura.notas && (
          <div>
            <p className="mb-1 text-xs uppercase tracking-wide text-muted">Notas</p>
            <p className="text-sm text-text">{factura.notas}</p>
          </div>
        )}

        {factura.metodos_cobro_aceptados && factura.metodos_cobro_aceptados.length > 0 && (
          <div>
            <p className="mb-1 text-xs uppercase tracking-wide text-muted">Métodos de cobro aceptados</p>
            <div className="flex flex-wrap gap-1.5">
              {factura.metodos_cobro_aceptados.map((m) => (
                <span key={m} className="rounded bg-teal/10 px-2 py-1 text-xs font-medium text-teal">
                  {m}
                </span>
              ))}
            </div>
          </div>
        )}

        {factura.business_entities?.invoice_footer && (
          <div>
            <p className="text-xs text-muted">{factura.business_entities.invoice_footer}</p>
          </div>
        )}

        {factura.late_fee_habilitado && (
          <div className="flex flex-wrap items-center gap-2 text-xs text-amb">
            <span>
              Recargo por mora: {factura.late_fee_tipo === "porcentaje" ? `${factura.late_fee_monto}%` : formatMoney(factura.late_fee_monto)}
              {" "}
              después de {factura.late_fee_dias_gracia} días de vencida
              {Number(factura.recargo_mora_monto ?? 0) > 0
                ? ` — ya sumado al total (${formatMoney(Number(factura.recargo_mora_monto))}).`
                : " — se suma solo al total cuando pase ese plazo."}
            </span>
            {Number(factura.recargo_mora_monto ?? 0) > 0 && factura.estado !== "pagada" && (
              <button
                type="button"
                onClick={quitarRecargo}
                disabled={accionCargando === "recargo"}
                className="rounded-lg border-[1.5px] border-muted bg-card px-2 py-1 text-xs text-text disabled:opacity-50"
              >
                {accionCargando === "recargo" ? "Quitando…" : "Quitar recargo"}
              </button>
            )}
          </div>
        )}

        {adjuntos.length > 0 && (
          <div>
            <p className="mb-1 text-xs uppercase tracking-wide text-muted">Evidencia del trabajo</p>
            <div className="grid grid-cols-3 gap-2">
              {adjuntos.map((a) => (
                <div key={a.id} className="relative overflow-hidden rounded-lg border border-border">
                  <a href={`/api/facturas/adjuntos/${a.id}/ver`} target="_blank" rel="noopener noreferrer" className="block">
                    {esImagen(a.nombre_archivo) ? (
                      <img
                        src={`/api/facturas/adjuntos/${a.id}/ver`}
                        alt={a.nombre_archivo}
                        className="h-20 w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-20 w-full items-center justify-center bg-bg">
                        <i className="ti ti-file-text text-2xl text-muted" />
                      </div>
                    )}
                    <p className="truncate border-t border-border bg-card px-1.5 py-1 text-[10px] text-muted">
                      {a.nombre_archivo}
                    </p>
                  </a>
                  <button
                    type="button"
                    className="no-imprimir absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-black/60 text-white disabled:opacity-50"
                    disabled={borrandoId === a.id}
                    onClick={() => borrarEvidencia(a.id)}
                    title="Eliminar"
                  >
                    <i className="ti ti-x" style={{ fontSize: 12 }} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="no-imprimir">
          {adjuntos.length === 0 && <p className="mb-1 text-xs uppercase tracking-wide text-muted">Evidencia del trabajo</p>}
          <input ref={inputCamaraRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={subirEvidencia} />
          <input ref={inputArchivoRef} type="file" accept="image/*,.pdf" multiple className="hidden" onChange={subirEvidencia} />

          <div className="flex gap-2">
            <button
              type="button"
              disabled={subiendo}
              className="flex-1 rounded-pill border border-border py-2 text-sm font-medium hover:opacity-80 disabled:opacity-50"
              onClick={() => inputCamaraRef.current?.click()}
            >
              📷 Foto
            </button>
            <button
              type="button"
              disabled={subiendo}
              className="flex-1 rounded-pill border border-border py-2 text-sm font-medium hover:opacity-80 disabled:opacity-50"
              onClick={() => inputArchivoRef.current?.click()}
            >
              📁 {subiendo ? "Subiendo..." : "Añadir"}
            </button>
          </div>
        </div>

        <div className={`no-imprimir grid gap-2 border-t border-border pt-3 ${modoAdmin ? "grid-cols-3" : "grid-cols-5"}`}>
          <a
            href={`/api/facturas/${factura.id}/pdf`}
            target="_blank"
            rel="noopener noreferrer"
            className="flex flex-col items-center gap-1 rounded-lg border-[1.5px] border-muted bg-card py-2 text-xs font-medium hover:opacity-80"
          >
            <i className="ti ti-file-download text-base" /> PDF
          </a>
          <button
            onClick={enviarPorWhatsapp}
            className="flex flex-col items-center gap-1 rounded-lg border-[1.5px] border-muted bg-card py-2 text-xs font-medium hover:opacity-80"
          >
            <i className="ti ti-brand-whatsapp text-base" /> Reenviar
          </button>
          <button
            type="button"
            onClick={enviarPorEmail}
            disabled={enviandoEmail || emailEnviado || !factura.clients?.email}
            title={!factura.clients?.email ? "Este cliente no tiene correo guardado" : undefined}
            className={`flex flex-col items-center gap-1 rounded-lg border-[1.5px] bg-card py-2 text-xs font-medium hover:opacity-80 disabled:opacity-50 ${
              emailEnviado ? "border-teal text-teal" : "border-muted"
            }`}
          >
            <i className={`ti ${emailEnviado ? "ti-check" : "ti-mail"} text-base`} />{" "}
            {enviandoEmail ? "Enviando..." : emailEnviado ? "✓ Enviado" : "Email"}
          </button>
          {!modoAdmin && factura.estado !== "pagada" && factura.estado !== "anulada" && (
            <Link
              href={`${basePath}/${factura.id}/editar`}
              className="flex flex-col items-center gap-1 rounded-lg border-[1.5px] border-blue text-blue bg-card py-2 text-xs font-medium hover:opacity-80"
            >
              <i className="ti ti-edit text-base" /> Editar
            </Link>
          )}
          {!modoAdmin && factura.estado === "pagada" && (
            // Ya no queda deshabilitado (3 sept 2026, pedido de Joel) — una
            // factura pagada puede tener el método o la fecha de pago mal
            // capturados, y antes no había forma de corregirlo. Este botón
            // abre el mismo formulario inline de arriba (abrirEditarPago),
            // no el formulario completo de líneas/cliente/total — ese sigue
            // bloqueado a propósito una vez cobrada.
            <button
              type="button"
              onClick={abrirEditarPago}
              className="flex flex-col items-center gap-1 rounded-lg border-[1.5px] border-blue text-blue bg-card py-2 text-xs font-medium hover:opacity-80"
            >
              <i className="ti ti-edit text-base" /> Editar
            </button>
          )}
          {!modoAdmin && (
            <button
              onClick={eliminarFactura}
              disabled={eliminando}
              className="flex flex-col items-center gap-1 rounded-lg border-[1.5px] border-red bg-card py-2 text-xs font-medium text-red hover:opacity-80 disabled:opacity-50"
            >
              <i className="ti ti-trash text-base" /> {eliminando ? "..." : confirmarEliminar ? "¿Seguro?" : "Eliminar"}
            </button>
          )}
        </div>

        {factura.estado !== "pagada" && factura.estado !== "anulada" && factura.business_entities?.stripe_connect_charges_enabled && (
          // Cobro real con tarjeta (Stripe Connect Standard, migración 0065)
          // — separado de "Registrar pago" de abajo: esto genera un link de
          // verdad y el cliente paga con su tarjeta ahí mismo; el webhook de
          // Connect marca la factura pagada solo, sin que el usuario Pro
          // tenga que anotarlo a mano.
          <div className="no-imprimir flex flex-col gap-2 border-t border-border pt-3">
            {!linkCobro ? (
              <button className="vc-btn-primary" disabled={cobrando} onClick={cobrarConTarjeta}>
                {cobrando ? "Generando link..." : "💳 Cobrar con tarjeta"}
              </button>
            ) : (
              <div className="flex flex-col gap-2 rounded-lg border border-teal/30 bg-teal/[.05] p-3 text-xs">
                <p className="text-xs uppercase tracking-wide text-muted">Link de cobro listo</p>
                <p className="break-all text-text">{linkCobro}</p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    className="vc-btn-primary flex-1"
                    style={{ width: "auto" }}
                    onClick={enviarLinkCobroPorWhatsapp}
                  >
                    <i className="ti ti-brand-whatsapp" /> Enviar por WhatsApp
                  </button>
                  <a
                    href={linkCobro}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex-1 rounded-pill border border-border py-2 text-center text-xs font-medium hover:opacity-80"
                  >
                    Abrir link
                  </a>
                </div>
                <button type="button" className="text-left text-muted underline" onClick={() => setLinkCobro(null)}>
                  Generar otro link
                </button>
              </div>
            )}
          </div>
        )}

        {factura.estado !== "pagada" && factura.estado !== "anulada" && (
          // QR de cobro en persona (28 sept 2026, pedido de Joel: "que
          // ningún cliente se vaya sin pagar porque la plataforma no
          // soporte algo") — apunta a la página pública /cobro/[id], que le
          // ofrece al cliente Tarjeta (Apple Pay/Google Pay incluidos, sin
          // nada que configurar aparte) y ATH Móvil real si la entidad
          // tiene su Public Token configurado. No depende de tener Stripe
          // Connect activo — con solo el pATH/token de ATH Móvil ya sirve.
          <div className="no-imprimir flex flex-col gap-2 border-t border-border pt-3">
            {!mostrarQR ? (
              <button className="vc-btn-secondary" onClick={() => setMostrarQR(true)}>
                📱 Mostrar QR para cobrar
              </button>
            ) : (
              <div className="flex flex-col items-center gap-2 rounded-lg border border-border p-4">
                <p className="text-xs text-muted">Que el cliente escanee y escoja cómo pagar</p>
                <div style={{ background: "#fff", padding: 12, borderRadius: 8 }}>
                  <QRCode value={`${SITE_URL}/cobro/${factura.id}`} size={160} />
                </div>
                <button type="button" className="text-xs text-muted underline" onClick={() => setMostrarQR(false)}>
                  Ocultar
                </button>
              </div>
            )}
          </div>
        )}

        {factura.estado !== "pagada" && factura.estado !== "anulada" && (
          <div className="no-imprimir flex flex-col gap-2 border-t border-border pt-3">
            {factura.estado === "borrador" && (
              <button className="vc-btn-secondary" disabled={loading} onClick={() => actualizarEstado("enviada")}>
                Marcar como enviada
              </button>
            )}

            {!confirmandoPago ? (
              <button
                className="vc-btn-primary"
                disabled={loading}
                onClick={() => {
                  setMontoPago(String(saldo));
                  setConfirmandoPago(true);
                }}
              >
                {parcial ? `Registrar pago del balance (${formatMoney(saldo)})` : "Registrar pago"}
              </button>
            ) : (
              <div className="flex flex-col gap-2">
                {/* Antes esto marcaba pagada de una vez, sin dar chance de
                    revisar si lo que llegó cuadra con la retención esperada
                    — pedido de Joel (1 sept 2026): a veces el cliente se
                    olvida de retener o retiene mal, y si eso pasa no se debe
                    marcar pagada tal cual, hay que ajustar la factura primero. */}
                <div className="rounded-lg border border-border bg-bg p-3 text-sm">
                  <p className="mb-1.5 text-xs uppercase tracking-wide text-muted">Verifica antes de confirmar</p>
                  <div className="flex justify-between py-0.5">
                    <span className="text-muted">Total que debía cobrar</span>
                    <span className="font-medium">{formatMoney(factura.total)}</span>
                  </div>
                  {pagado > 0 && (
                    <div className="flex justify-between py-0.5">
                      <span className="text-muted">Ya pagado</span>
                      <span className="font-medium text-teal">{formatMoney(pagado)}</span>
                    </div>
                  )}
                  {factura.retencion_pct > 0 && (
                    <div className="flex justify-between py-0.5">
                      <span className="text-amb">Retención ({factura.retencion_pct}%) que el cliente debía depositar</span>
                      <span className="font-medium text-amb">{formatMoney(factura.retencion_monto)}</span>
                    </div>
                  )}
                  {feeEstimadoPago(Number(factura.total), metodoPago) > 0 && (
                    <div className="flex justify-between py-0.5">
                      <span className="text-red">
                        Fee {metodoPago} ({metodoPago === "Tarjeta" ? "2.9% + $0.30" : "2.25%, mín. $0.06"})
                      </span>
                      <span className="font-medium text-red">-{formatMoney(feeEstimadoPago(Number(factura.total), metodoPago))}</span>
                    </div>
                  )}
                </div>
                {!modoAdmin && (
                  <p className="text-xs text-muted">
                    Si lo que recibiste no coincide con esto (el cliente no retuvo, o retuvo mal), no la marques pagada así —{" "}
                    <Link href={`${basePath}/${factura.id}/editar`} className="font-medium text-teal underline">
                      ajústala primero
                    </Link>
                    .
                  </p>
                )}
                <div className="flex items-center gap-2 text-sm">
                  <span className="flex-shrink-0 text-muted">¿Cuánto te pagó? $</span>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    className="vc-input flex-1"
                    value={montoPago}
                    onChange={(e) => setMontoPago(e.target.value)}
                  />
                </div>
                {Number(montoPago) > 0 && Number(montoPago) < saldo - 0.004 && (
                  <p className="text-xs text-amb">
                    Pago parcial: la factura queda con {formatMoney(saldo - Number(montoPago))} pendiente para cobrarlo después.
                  </p>
                )}
                <div className="flex items-center gap-2">
                  <select className="vc-input flex-1" value={metodoPago} onChange={(e) => setMetodoPago(e.target.value)}>
                    {METODOS_PAGO.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                  {/* Fecha del pago, al lado del método (2 sept 2026) — ver
                      comentario en el useState de fechaPago. width:auto por
                      el mismo bug de vc-input al 100% dentro de un flex row. */}
                  <input
                    type="date"
                    className="vc-input flex-shrink-0"
                    style={{ width: "auto" }}
                    value={fechaPago}
                    onChange={(e) => setFechaPago(e.target.value)}
                  />
                </div>
                {/* Propina (migración 0123, #781) — a propósito separada del
                    "Total que debía cobrar" de arriba: no es parte de la
                    venta ni se incluye en el cálculo de fee/retención, solo
                    se informa aparte para repartirla a los empleados. */}
                <div className="flex items-center gap-2 text-sm">
                  <span className="flex-shrink-0 text-muted">¿Dejó propina? (opcional)</span>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="0.00"
                    className="vc-input flex-1"
                    value={propina}
                    onChange={(e) => setPropina(e.target.value)}
                  />
                </div>
                <div className="flex">
                  {/* .vc-btn-primary trae width:100% en globals.css — dentro
                      de este flex row eso gana como flex-basis y aplasta el
                      <select> flex-1 al lado (mismo bug de fondo que el de
                      vc-input; pedido de Joel, 1 sept 2026). El estilo en
                      línea gana siempre sobre la hoja de estilos. */}
                  <button
                    className="vc-btn-primary flex-shrink-0"
                    style={{ width: "auto" }}
                    disabled={loading}
                    onClick={registrarPago}
                  >
                    {loading ? "..." : "Está correcto, confirmar"}
                  </button>
                </div>
                <button
                  className="vc-btn-back"
                  disabled={loading}
                  onClick={() => setConfirmandoPago(false)}
                >
                  Cancelar
                </button>
              </div>
            )}
          </div>
        )}

        {/* Notas de crédito / reembolsos ya emitidos sobre esta factura. */}
        {notas.length > 0 && (
          <div className="rounded-lg border border-border p-3 text-sm">
            <p className="mb-1.5 text-xs uppercase tracking-wide text-muted">Notas de crédito y reembolsos</p>
            {notas.map((n) => (
              <div key={n.id} className="flex items-start justify-between py-0.5">
                <div>
                  <p>
                    {n.numero} · {n.tipo === "reembolso" ? "Reembolso" : "Crédito"} · {formatFecha(n.fecha)}
                  </p>
                  {(n.motivo || n.metodo_reembolso) && (
                    <p className="text-xs text-muted">
                      {n.motivo}
                      {n.metodo_reembolso ? ` · devuelto por ${n.metodo_reembolso}` : ""}
                    </p>
                  )}
                </div>
                <span className="font-medium text-red">-{formatMoney(n.monto)}</span>
              </div>
            ))}
          </div>
        )}

        {factura.estado === "anulada" && (
          <p className="rounded-lg bg-red/10 p-3 text-xs text-red">
            Esta factura está anulada: conserva su número para tu historial y el de tu contable, pero ya no cuenta como cobrada ni pendiente.
          </p>
        )}

        {/* Acciones estilo FreshBooks (15 oct 2026) */}
        <div className="no-imprimir flex flex-col gap-2 border-t border-border pt-3">
          <p className="text-xs uppercase tracking-wide text-muted">Más acciones</p>
          <div className="flex flex-wrap gap-2">
            <button className="vc-btn-secondary" style={{ width: "auto" }} disabled={!!accionCargando} onClick={duplicarFactura}>
              {accionCargando === "duplicar" ? "Duplicando..." : "⧉ Duplicar"}
            </button>
            {factura.client_id && (
              <button className="vc-btn-secondary" style={{ width: "auto" }} onClick={copiarLinkPortal}>
                {portalCopiado ? "✓ Enlace copiado" : "🔗 Portal del cliente"}
              </button>
            )}
            {factura.estado !== "pagada" && factura.estado !== "anulada" && (
              <button
                className="vc-btn-secondary"
                style={{ width: "auto" }}
                disabled={!!accionCargando}
                onClick={() => setPanelAccion(panelAccion === "anular" ? null : "anular")}
              >
                ⊘ Anular
              </button>
            )}
            {factura.estado !== "borrador" && factura.estado !== "anulada" && Number(factura.total) > 0 && (
              <button
                className="vc-btn-secondary"
                style={{ width: "auto" }}
                disabled={!!accionCargando}
                onClick={() => setPanelAccion(panelAccion === "nota" ? null : "nota")}
              >
                {factura.estado === "pagada" ? "↩ Reembolso / nota de crédito" : "− Nota de crédito"}
              </button>
            )}
          </div>

          {panelAccion === "anular" && (
            <div className="flex flex-col gap-2 rounded-lg border border-border bg-bg p-3">
              <p className="text-xs text-muted">
                La factura no se borra: queda como anulada con su número, y deja de contar como cobro pendiente. Si ya te pagaron, usa un reembolso.
              </p>
              <input
                className="vc-input"
                placeholder="Motivo (opcional)"
                value={motivoAnular}
                onChange={(e) => setMotivoAnular(e.target.value)}
              />
              <div className="flex items-center gap-3">
                <button className="vc-btn-primary" style={{ width: "auto" }} disabled={!!accionCargando} onClick={anularFactura}>
                  {accionCargando === "anular" ? "..." : "Confirmar anulación"}
                </button>
                <button className="vc-btn-back" onClick={() => setPanelAccion(null)}>
                  Cancelar
                </button>
              </div>
            </div>
          )}

          {panelAccion === "nota" && (
            <div className="flex flex-col gap-2 rounded-lg border border-border bg-bg p-3">
              <p className="text-xs text-muted">
                {factura.estado === "pagada"
                  ? "Esta factura ya está pagada: registras un reembolso. VICTOR no mueve el dinero — devuélvelo tú por el método que escojas y aquí queda anotado."
                  : "Baja lo que el cliente te debe. Si la nota iguala el total, la factura queda anulada."}{" "}
                Total actual: {formatMoney(factura.total)}.
              </p>
              <input
                type="number"
                min="0"
                step="0.01"
                className="vc-input"
                placeholder="Monto (total con impuestos)"
                value={montoNota}
                onChange={(e) => setMontoNota(e.target.value)}
              />
              <input className="vc-input" placeholder="Motivo (opcional)" value={motivoNota} onChange={(e) => setMotivoNota(e.target.value)} />
              {factura.estado === "pagada" && (
                <select className="vc-input" value={metodoReembolso} onChange={(e) => setMetodoReembolso(e.target.value)}>
                  {METODOS_PAGO.map((m) => (
                    <option key={m} value={m}>
                      Devuelto por {m}
                    </option>
                  ))}
                </select>
              )}
              <div className="flex items-center gap-3">
                <button
                  className="vc-btn-primary"
                  style={{ width: "auto" }}
                  disabled={!!accionCargando || !(Number(montoNota) > 0)}
                  onClick={crearNotaCredito}
                >
                  {accionCargando === "nota" ? "..." : "Crear nota"}
                </button>
                <button className="vc-btn-back" onClick={() => setPanelAccion(null)}>
                  Cancelar
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
