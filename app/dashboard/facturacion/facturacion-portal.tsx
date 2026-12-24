"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { formatMoney, formatFecha } from "@/lib/format";
import { fechaHoyPR } from "@/lib/hora-pr";
import { abonosDe, pagadoDe, saldoDe, esParcial, nuevoIdAbono, cambiosPorAbonos, type Abono } from "@/lib/factura-saldo";
import ConfirmarPagoModal, { type LineaConfirmacion } from "../confirmar-pago-modal";

type Cliente = {
  id: string;
  name: string;
  email: string | null;
  es_negocio: boolean;
  retention_pct: number;
  entity_id: string | null;
  active: boolean;
};

type Factura = {
  id: string;
  numero: string;
  subtotal: number;
  retencion_pct: number;
  retencion_monto: number;
  total: number;
  // Pagos parciales (migración 0244).
  abonos?: Abono[] | null;
  monto_pagado?: number | null;
  estado: string;
  fecha_emision: string;
  fecha_vencimiento: string | null;
  // Fecha real en que llegó el pago (migración 0046) — distinta de
  // fecha_emision. Nula en facturas marcadas pagadas antes de este campo
  // existir; el código hace fallback a fecha_emision en esos casos.
  fecha_pago: string | null;
  // Método real con que se cobró (2 sept 2026) — es lo único que dice de
  // verdad si una factura pagada pasó por ATH Móvil Business o tarjeta
  // (Stripe), para poder estimar el gasto de procesamiento de pagos real,
  // no solo hipotético.
  metodo_pago: string | null;
  // Fase 1 de reconciliación bruto/neto (1 oct 2026) — fee_real viene de la
  // API de Stripe (balance_transaction), nunca estimado, cuando existe.
  // fee_fuente==='real' es la única señal confiable de que fee_real ya está
  // poblado (puede venir null por facturas viejas o pagos no-pasarela).
  fee_real: number | null;
  fee_fuente: "real" | "estimado" | null;
  // Fees no recuperables extra (migración 0149): p.ej. cobro duplicado
  // reembolsado — Stripe no devuelve el fee. Se suma al fee normal.
  fee_adicional?: number | null;
  // Desglose estatal/municipal del IVU (migración 0124, 1 oct 2026, #782) —
  // son dos pasivos a dos entidades distintas (SURI vs. el municipio). La
  // suma de los dos sigue siendo ivu_monto; se guardan aparte solo para
  // poder reportar cada uno por separado en Reportes.
  ivu_monto: number | null;
  ivu_estatal_monto: number | null;
  ivu_municipal_monto: number | null;
  entity_id: string | null;
  client_id: string | null;
  clients: { name: string } | null;
};

// ATH Móvil Business: 2.25% por pago recibido, mínimo $0.06 (confirmado en
// ath.business/preguntas). Stripe: ~2.9% + $0.30 por transacción de
// tarjeta. Mismos datos que en Nueva/Editar Factura — aquí se usan para
// sumar, sobre facturas YA PAGADAS y marcadas con ese método real, cuánto
// se fue en procesamiento (gasto deducible), pedido de Joel el 2 sept 2026:
// "para deducir esa partida de ATH Movil Negocio y Stripe en su momento".
const ATH_FEE_PCT = 0.0225;
const ATH_FEE_MINIMO = 0.06;
const STRIPE_FEE_PCT = 0.029;
const STRIPE_FEE_FIJO = 0.3;

// Preview en vivo del fee al momento de registrar el pago (2 sept 2026,
// pedido de Joel: "debe cambiar arriba y añadir esos $[fee] de fee pq no
// hay manera de ajustarlo"). A diferencia de feeProcesamiento() de abajo,
// aquí no hace falta el gate de entidadesConAth: el usuario ya está
// escogiendo el método a mano, así que si elige "ATH Móvil Business" es
// porque ese pago sí fue por el pATH.
function feeEstimadoPago(total: number, metodo: string): number {
  if (metodo === "ATH Móvil Business") return Math.max(total * ATH_FEE_PCT, ATH_FEE_MINIMO);
  if (metodo === "Tarjeta") return total * STRIPE_FEE_PCT + STRIPE_FEE_FIJO;
  return 0;
}

// El fee de 2.25% SOLO es real cuando el cliente pagó al pATH de la entidad
// (ATH Móvil Business) — un ATH Móvil personal (transferencia normal entre
// personas) no cobra fee ninguno. El primer intento de este gate (2 sept
// 2026) asumía que CUALQUIER pago marcado "ATH Móvil" en una entidad con
// pATH configurado pasó por el pATH, pero eso seguía siendo falso: Joel
// tiene su pATH configurado y aun así su único pago por ATH fue personal,
// no por el pATH (bug reportado 2 sept: "ninguna cobro fees, no se de dnd
// saca esos fees"). El dato real solo lo sabe Joel al marcar la factura
// pagada, así que ahora "ATH Móvil" y "ATH Móvil Business" son dos métodos
// de pago distintos en el dropdown — el fee solo aplica al segundo. El
// chequeo de entidadesConAth se mantiene como salvaguarda extra (no debería
// poder pasar, pero si por error queda marcada "ATH Móvil Business" en una
// entidad sin pATH, no se le inventa un fee).
function feeProcesamiento(f: Factura, entidadesConAth: Set<string>): number {
  return feeBase(f, entidadesConAth) + Number(f.fee_adicional ?? 0);
}

function feeBase(f: Factura, entidadesConAth: Set<string>): number {
  // Fase 1 de reconciliación bruto/neto: si el webhook de Stripe ya guardó
  // el fee real (balance_transaction), lo usamos en vez de estimar — es
  // exacto, no una aproximación por regla fija.
  if (f.fee_fuente === "real" && f.fee_real !== null) return Number(f.fee_real);
  if (f.metodo_pago === "ATH Móvil Business") {
    if (!f.entity_id || !entidadesConAth.has(f.entity_id)) return 0;
    return Math.max(Number(f.total) * ATH_FEE_PCT, ATH_FEE_MINIMO);
  }
  if (f.metodo_pago === "Tarjeta") return Number(f.total) * STRIPE_FEE_PCT + STRIPE_FEE_FIJO;
  return 0;
}

type Servicio = {
  id: string;
  nombre: string;
  // Descripción corta opcional (1 sept 2026, pedido de Joel — calcado de
  // FreshBooks: el nombre sale en negrita y la descripción debajo, más
  // pequeña, ej. "AHA" / "Annual evaluation"). Se copia a cada línea de
  // factura/cotización cuando se elige el servicio del catálogo.
  descripcion: string | null;
  tipo: string;
  precio: number;
  ivu_exento: boolean;
  activo: boolean;
  entity_id: string | null;
  // Cada cuántos meses volver a contactar al cliente por este servicio (24
  // sept 2026, pedido de Joel: "el del A/C fue el 9 enero 2024 y no le he
  // realizado más ninguno... si ellos me hubieran llamado cada 6 meses
  // estarían facturando más"). null = este servicio no genera seguimiento
  // — sigue funcionando igual que antes para cualquiera que no lo use.
  intervalo_seguimiento_meses: number | null;
};

type Cotizacion = {
  id: string;
  numero: string;
  total: number;
  estado: string;
  fecha_emision: string;
  fecha_vencimiento: string | null;
  client_id: string | null;
  clients: { name: string } | null;
};

// returnTo del portal (1 sept 2026, fix pedido por Joel: "si borro un
// cliente se sale y cae en la pantalla de facturas"). El bug era que
// returnTo apuntaba a "/dashboard/facturacion" a secas — sin el ?tab=, la
// página vuelve a caer en la pestaña por defecto (Facturas) en vez de
// quedarse en Clientes, que es donde el usuario estaba trabajando.
// encodeURIComponent porque returnTo en sí es un query param — sin esto,
// el "?tab=clientes" se lee como un query param SUELTO de la página de
// destino (importar/nuevo/editar cliente) en vez de quedar pegado dentro
// del valor de returnTo.
const TABS = [
  { id: "facturas", label: "Facturas", icon: "ti-file-invoice" },
  { id: "cotizaciones", label: "Cotizaciones", icon: "ti-file-description" },
  { id: "clientes", label: "Clientes", icon: "ti-users" },
  { id: "servicios", label: "Servicios", icon: "ti-package" },
  // "Seguimientos de clientes" (24 sept 2026, pedido de Joel) — recordatorios
  // de mantenimiento/servicio periódico, ver ServiciosTab (campo "recordar
  // cada X meses") y factura-detalle.tsx (crearSeguimientosSiAplica).
  { id: "seguimientos", label: "Seguimientos", icon: "ti-bell-ringing" },
  { id: "reportes", label: "Reportes", icon: "ti-chart-bar" },
] as const;

type TabId = (typeof TABS)[number]["id"];

// Paleta de colores para los avatares de iniciales — calcada de los tonos
// que usa el mockup (verde, morado, rojo, azul, café). El color se elige
// por hash del id del cliente, así el mismo cliente siempre sale con el
// mismo color en toda la app, sin tener que guardar nada nuevo en la base
// de datos.
const COLORES_AVATAR = ["#0F6E56", "#534AB7", "#A32D2D", "#185FA5", "#854F0B", "#1D9E75", "#B7590F"];

function colorAvatar(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return COLORES_AVATAR[hash % COLORES_AVATAR.length];
}

function iniciales(nombre: string): string {
  const partes = nombre.trim().split(/\s+/);
  return ((partes[0]?.[0] ?? "") + (partes[1]?.[0] ?? "")).toUpperCase() || "?";
}

// Fix (30 sept 2026): new Date().toISOString() es UTC — en PR, después de
// las 8pm esto ya da la fecha de mañana. fechaHoyPR() usa la zona
// America/Puerto_Rico (mismo criterio que el resto de la app).
function hoyISO(): string {
  return fechaHoyPR();
}

function estaVencida(f: Factura): boolean {
  return f.estado !== "pagada" && f.estado !== "borrador" && f.estado !== "anulada" && !!f.fecha_vencimiento && f.fecha_vencimiento < hoyISO();
}

function estadoMostrado(f: Factura): string {
  if (f.estado === "pagada" || f.estado === "borrador" || f.estado === "anulada") return f.estado;
  return estaVencida(f) ? "vencida" : f.estado;
}

function Badge({ estado, parcial = false }: { estado: string; parcial?: boolean }) {
  if (parcial) {
    return (
      <span className={`rounded px-2 py-1 text-xs font-medium ${estado === "vencida" ? "bg-red/10 text-red" : "bg-amb/10 text-amb"}`}>
        {estado === "vencida" ? "Vencida · parcial" : "Pago parcial"}
      </span>
    );
  }
  const estilos: Record<string, string> = {
    borrador: "bg-border text-muted",
    enviada: "bg-teal/10 text-teal",
    pagada: "bg-teal text-white",
    vencida: "bg-red/10 text-red",
    anulada: "bg-border text-muted line-through",
  };
  const etiquetas: Record<string, string> = {
    borrador: "Borrador",
    enviada: "Enviada",
    pagada: "Pagada",
    vencida: "Vencida",
    anulada: "Anulada",
  };
  return (
    <span className={`rounded px-2 py-1 text-xs font-medium ${estilos[estado] ?? "bg-border text-muted"}`}>
      {etiquetas[estado] ?? estado}
    </span>
  );
}

export default function FacturacionPortal({
  clients,
  facturas,
  servicios,
  cotizaciones,
  entidadId,
  entidadesConAth,
  entidades = [],
  tabInicial,
  basePath = "/dashboard/facturacion",
  clientesBasePath = "/dashboard/clientes",
  volverHref = "/dashboard",
  volverLabel = "← Atrás",
  ownerIdEfectivo,
  modoAdmin = false,
  tecnicos = [],
  addonTecnicosActivo = false,
}: {
  clients: Cliente[];
  facturas: Factura[];
  servicios: Servicio[];
  cotizaciones: Cotizacion[];
  entidadId: string | null;
  entidadesConAth: string[];
  // Todas las entidades activas (no solo la activa del topbar) — hace falta
  // para el aviso de "bajo qué entidad" al registrar un pago (4 sept 2026,
  // pedido de Joel, calcado del mockup) porque en "vista global" la lista de
  // facturas mezcla varias entidades a la vez, no solo la seleccionada.
  // municipio (1 oct 2026, #782) — para rotular la tarjeta de pasivo de IVU
  // municipal en ReportesTab con el municipio real de la entidad.
  entidades?: { id: string; name: string; municipio?: string | null }[];
  tabInicial?: string;
  // Portal real de Admin/Secretaria (2 sept 2026) — este componente ya lo
  // usaba solo el dueño desde /dashboard/facturacion, con TODOS sus links
  // internos hardcoded a esa ruta. Para reusarlo también en el portal de
  // admin (/admin/[entityId]) sin duplicar la lógica de IVU/retención/ATH
  // (arriesgado reimplementarla desde cero), se parametrizan basePath (raíz
  // de las rutas hijas: nueva, [id], cotizaciones/...) y volverHref/Label
  // (el link "← VICTOR" no aplica para un admin, que no tiene finanzas
  // personales). ownerIdEfectivo es el owner_id REAL a usar en los pocos
  // inserts que hace este archivo (Servicios) — un admin logueado tiene su
  // PROPIO user.id, nunca el del dueño. Sin ownerIdEfectivo, se usa
  // user.id normal (comportamiento del dueño, sin cambios).
  basePath?: string;
  clientesBasePath?: string;
  volverHref?: string;
  volverLabel?: string;
  ownerIdEfectivo?: string;
  // modoAdmin reduce las pestañas a solo Facturas + Clientes (el acceso
  // base que Joel definió para Admin/Secretaria) — Cotizaciones, Servicios
  // y Reportes todavía no tienen su propia ruta bajo /admin (quedan para
  // la próxima ronda), así que en vez de dejar links rotos, esas pestañas
  // ni aparecen en modo admin.
  modoAdmin?: boolean;
  // "Asignar a técnico" en Seguimientos (24 sept 2026) — mismo patrón y
  // mismo gate de addon que ya usan Nueva Factura/Cotización.
  tecnicos?: { id: string; name: string; entity_id: string | null }[];
  addonTecnicosActivo?: boolean;
}) {
  const tabsVisibles = modoAdmin ? TABS.filter((t) => t.id === "facturas" || t.id === "clientes") : TABS;
  const tabValido = tabsVisibles.some((t) => t.id === tabInicial);
  const [tab, setTab] = useState<TabId>(tabValido ? (tabInicial as TabId) : "facturas");
  const entidadesConAthSet = useMemo(() => new Set(entidadesConAth), [entidadesConAth]);

  return (
    <div className="vc-shell">
      <div className="mb-4 flex items-center justify-between">
        {modoAdmin ? (
          <CerrarSesionAdmin />
        ) : (
          <Link href={volverHref} className="vc-btn-back">
            {volverLabel}
          </Link>
        )}
      </div>

      <div className="mb-4 rounded-2xl border border-teal bg-teal/[.04] p-3.5">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <p className="text-lg font-medium">Facturación</p>
            <p className="text-xs text-muted">Portal completo</p>
          </div>
          {entidadId && !modoAdmin && (
            <Link
              href={`/dashboard/entidades/${entidadId}/editar`}
              className="flex flex-shrink-0 items-center gap-1 text-xs font-medium text-teal hover:opacity-80"
            >
              <i className="ti ti-settings" style={{ fontSize: 14 }} />
              Editar negocio
            </Link>
          )}
        </div>
        <div
          // 28 sept 2026, pedido de Joel: con 6 pestañas en una sola fila
          // ("Facturas Cotizaciones Clientes Servicios Seguimientos
          // Reportes") la última se cortaba fuera de pantalla en el
          // celular — "creo q es mejor poner 3 arriba y 3 abajo". Grid de 3
          // columnas en vez de flex: con 6 pestañas visibles quedan 2 filas
          // parejas; con 2 (modoAdmin: Facturas + Clientes) cabe todo en
          // una sola fila sin dejar espacio raro.
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(3, 1fr)",
            background: "var(--card)",
            border: "1px solid var(--border)",
            borderRadius: 10,
            padding: 4,
            gap: 3,
          }}
        >
          {tabsVisibles.map((t, i) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className="flex flex-col items-center gap-0.5"
              style={{
                // 7 pestañas en 3 columnas: la última ocupa la fila completa.
                gridColumn: tabsVisibles.length > 3 && tabsVisibles.length % 3 === 1 && i === tabsVisibles.length - 1 ? "1 / -1" : undefined,
                padding: "9px 4px",
                fontSize: 11,
                fontWeight: 500,
                lineHeight: 1.2,
                textAlign: "center",
                color: tab === t.id ? "#1D9E75" : "var(--muted)",
                borderBottom: tab === t.id ? "2px solid #1D9E75" : "2px solid transparent",
                background: "none",
              }}
            >
              <i className={`ti ${t.icon}`} style={{ fontSize: 17 }} />
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {tab === "facturas" && (
        <FacturasTab
          facturas={facturas}
          entidadesConAth={entidadesConAthSet}
          entidades={entidades}
          entidadId={entidadId}
          basePath={basePath}
          modoAdmin={modoAdmin}
        />
      )}
      {tab === "clientes" && (
        <ClientesTab clients={clients} basePath={clientesBasePath} volverTab={`${basePath}?tab=clientes`} modoAdmin={modoAdmin} />
      )}
      {!modoAdmin && tab === "cotizaciones" && <CotizacionesTab cotizaciones={cotizaciones} />}
      {!modoAdmin && tab === "servicios" && (
        <ServiciosTab servicios={servicios} entidadId={entidadId} ownerIdEfectivo={ownerIdEfectivo} />
      )}
      {!modoAdmin && tab === "seguimientos" && (
        <SeguimientosTab
          entidadId={entidadId}
          tecnicos={tecnicos}
          addonTecnicosActivo={addonTecnicosActivo}
        />
      )}
      {!modoAdmin && tab === "reportes" && (
        <ReportesTab
          facturas={facturas}
          clients={clients}
          servicios={servicios}
          entidadId={entidadId}
          entidadesConAth={entidadesConAthSet}
          basePath={basePath}
          municipio={entidadId ? entidades.find((e) => e.id === entidadId)?.municipio ?? null : null}
        />
      )}
    </div>
  );
}

// "Próximamente" solo se muestra si se pasa esa prop explícitamente — este
// componente también se reusa como estado vacío de features que YA están
// activas (ej. Seguimientos), y ahí decía "Próximamente" aunque el feature
// llevaba funcionando desde que se lanzó (24 sept 2026, confusión real de
// Joel: "pense que no estaba activo").
function Proximamente({
  icono,
  titulo,
  texto,
  proximamente = false,
}: {
  icono: string;
  titulo: string;
  texto: string;
  proximamente?: boolean;
}) {
  return (
    <div className="vc-card text-center">
      <i className={`ti ${icono} mb-2 text-2xl text-teal`} />
      <p className="mb-1 text-sm font-medium">{titulo}</p>
      <p className="text-xs text-muted">{texto}</p>
      {proximamente && <p className="mt-3 text-xs font-medium text-teal">Próximamente</p>}
    </div>
  );
}

function FacturasTab({
  facturas,
  entidadesConAth,
  entidades,
  entidadId,
  basePath,
  modoAdmin = false,
}: {
  facturas: Factura[];
  entidadesConAth: Set<string>;
  entidades: { id: string; name: string }[];
  entidadId: string | null;
  basePath: string;
  modoAdmin?: boolean;
}) {
  const [busqueda, setBusqueda] = useState("");
  const [filtro, setFiltro] = useState("todas");

  const nombreEntidad = useMemo(() => {
    const mapa = new Map(entidades.map((e) => [e.id, e.name]));
    return (id: string | null) => (id ? mapa.get(id) ?? "Entidad eliminada" : mapa.get(entidadId ?? "") ?? "Personal");
  }, [entidades, entidadId]);

  const noBorrador = facturas.filter((f) => f.estado !== "borrador" && f.estado !== "anulada");
  const facturado = noBorrador.reduce((s, f) => s + Number(f.total), 0);
  const cobradas = facturas.filter((f) => f.estado === "pagada");
  // Pagos parciales (24 dic 2026): lo cobrado incluye los abonos de facturas que todavía tienen
  // balance, y lo pendiente/vencido es solo lo que falta, no el total.
  const cobrado = noBorrador.reduce((s, f) => s + pagadoDe(f), 0);
  const pendientes = facturas.filter((f) => f.estado === "enviada" && !estaVencida(f));
  const pendiente = pendientes.reduce((s, f) => s + saldoDe(f), 0);
  const vencidas = facturas.filter((f) => estaVencida(f));
  const vencida = vencidas.reduce((s, f) => s + saldoDe(f), 0);
  const pctCobrado = facturado > 0 ? Math.round((cobrado / facturado) * 100) : 0;
  const creditosHacienda = cobradas.reduce((s, f) => s + Number(f.retencion_monto || 0), 0);
  const gastoProcesamiento = cobradas.reduce((s, f) => s + feeProcesamiento(f, entidadesConAth), 0);

  const filtradas = useMemo(() => {
    return facturas.filter((f) => {
      const estado = estadoMostrado(f);
      if (filtro === "pagadas" && estado !== "pagada") return false;
      if (filtro === "pendientes" && estado !== "enviada") return false;
      if (filtro === "vencidas" && estado !== "vencida") return false;
      if (filtro === "borradores" && estado !== "borrador") return false;
      if (filtro === "anuladas" && estado !== "anulada") return false;
      if (busqueda.trim()) {
        const q = busqueda.toLowerCase();
        const nombre = f.clients?.name?.toLowerCase() ?? "";
        if (!nombre.includes(q) && !f.numero.toLowerCase().includes(q)) return false;
      }
      return true;
    });
  }, [facturas, filtro, busqueda]);

  return (
    <>
      <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <StatCard label="Facturado" valor={formatMoney(facturado)} sub={`${noBorrador.length} facturas`} />
        <StatCard label="Cobrado" valor={formatMoney(cobrado)} sub={`${pctCobrado}%`} tono="g" />
        <StatCard label="Pendiente" valor={formatMoney(pendiente)} sub={`${pendientes.length} fact.`} tono="a" />
        <StatCard label="Vencida" valor={formatMoney(vencida)} sub={`${vencidas.length} fact.`} tono="r" />
      </div>

      <div className="mb-3 flex items-center gap-2.5 rounded-xl border border-border bg-card p-3">
        <i className="ti ti-coins flex-shrink-0 text-lg text-teal" />
        <div className="flex-1">
          <p className="text-xs font-medium">Créditos en Hacienda</p>
          <p className="text-xs text-muted">{formatMoney(creditosHacienda)} acumulado</p>
        </div>
        <span className="text-sm font-medium text-teal">{formatMoney(creditosHacienda)}</span>
      </div>

      {gastoProcesamiento > 0 && (
        <div className="mb-3 flex items-center gap-2.5 rounded-xl border border-border bg-card p-3">
          <i className="ti ti-credit-card flex-shrink-0 text-lg text-red" />
          <div className="flex-1">
            <p className="text-xs font-medium">Gasto procesamiento de pagos</p>
            <p className="text-xs text-muted">ATH Móvil Business + Stripe, sobre facturas ya pagadas — deducible</p>
          </div>
          <span className="text-sm font-medium text-red">-{formatMoney(gastoProcesamiento)}</span>
        </div>
      )}

      <div className="mb-3 flex gap-1.5">
        <div className="relative min-w-0 flex-1">
          <i className="ti ti-search absolute left-2.5 top-1/2 -translate-y-1/2 text-sm text-teal" />
          <input
            className="vc-input w-full min-w-0"
            style={{ paddingLeft: 32 }}
            placeholder="Buscar..."
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
          />
        </div>
        <select
          className="vc-input flex-shrink-0 px-1.5"
          style={{ width: 92 }}
          value={filtro}
          onChange={(e) => setFiltro(e.target.value)}
        >
          <option value="todas">Todas</option>
          <option value="pagadas">Pagadas</option>
          <option value="pendientes">Pendientes</option>
          <option value="vencidas">Vencidas</option>
          <option value="borradores">Borradores</option>
            <option value="anuladas">Anuladas</option>
        </select>
        {/* Cobro Rápido (28 sept 2026, pedido de Joel: "que ningún cliente
            se vaya sin pagar porque la plataforma no soporte algo") — para
            cobros en persona sin factura formal previa: monto, cliente
            opcional, y directo al QR. No sale en modoAdmin — es un cobro de
            campo del dueño/técnico, no una tarea administrativa de oficina. */}
        {!modoAdmin && (
          <Link
            href="/dashboard/facturacion/cobro-rapido"
            className="flex flex-shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-border px-2.5 py-2.5 text-xs font-medium hover:opacity-80"
            style={{ width: "auto" }}
          >
            ⚡ Cobro
          </Link>
        )}
        <Link
          href={`${basePath}/nueva`}
          className="flex flex-shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2.5 py-2.5 text-xs font-medium text-white hover:opacity-90"
          style={{ background: "#1D9E75", width: "auto" }}
        >
          <i className="ti ti-plus" /> Nueva
        </Link>
      </div>

      <div className="vc-card">
        <div className="mb-2 flex items-center justify-between">
          <p className="text-xs uppercase tracking-wide text-muted">Todas las facturas</p>
          {/* 7 sept 2026, pedido de Joel: "poder subir todo lo que he
              facturado en el año pq Victor me esta tirando numeros con lo
              que he procesado el 1 sept hasta hoy" — Facturación solo tenía
              lo creado DENTRO de la app. No aplica en modo admin (mismo
              criterio que Importar CSV de Clientes). */}
          {!modoAdmin && (
            <div className="flex items-center gap-2">
              <Link
                href={`/dashboard/facturacion/importaciones${entidadId ? `?entidadId=${entidadId}` : ""}`}
                className="text-xs font-medium text-muted hover:text-teal"
              >
                Ver importaciones
              </Link>
              <Link
                href={`/dashboard/facturacion/importar${entidadId ? `?entidadId=${entidadId}` : ""}`}
                className="flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-medium"
                style={{ background: "transparent", color: "#1D9E75", border: "1.5px solid #1D9E75" }}
              >
                <i className="ti ti-file-upload" style={{ fontSize: 14 }} />
                Importar CSV
              </Link>
            </div>
          )}
        </div>
        {filtradas.length === 0 && <p className="text-xs text-muted">No hay facturas que coincidan.</p>}
        {filtradas.map((f) => (
          <FilaFactura key={f.id} factura={f} basePath={basePath} entidadNombre={nombreEntidad(f.entity_id)} />
        ))}
      </div>
    </>
  );
}

// Fusionado con lo que antes era el tab "Cobros" (1 sept 2026, pedido de
// Joel: "quitalo y añade el boton, seria como fusionar todo en Facturas") —
// cada fila ahora trae su propio "Registrar pago" inline, con el mismo
// aviso de retención que tenía CobrosTab, en vez de vivir en una pestaña
// aparte que no aportaba nada que Facturas no tuviera ya. También se le
// añadió un hover al nombre/fila (cambio de color + fondo) para que se
// note que es clickeable, ya que ahora el Link solo envuelve esa parte y
// no toda la fila (el botón de pago necesita vivir fuera del <a>).
// Botón de cerrar sesión para el portal de Admin/Secretaria (2 sept 2026) —
// un admin no tiene "VICTOR" personal al que regresar (nunca ve finanzas
// personales), así que en vez del link "← VICTOR" del dueño, aquí va la
// única acción de navegación que tiene sentido: salir.
function CerrarSesionAdmin() {
  const router = useRouter();
  const supabase = createClient();
  const [saliendo, setSaliendo] = useState(false);
  async function salir() {
    setSaliendo(true);
    await supabase.auth.signOut();
    router.push("/login");
    router.refresh();
  }
  return (
    <button onClick={salir} disabled={saliendo} className="text-sm text-muted hover:opacity-80">
      {saliendo ? "Saliendo..." : "Cerrar sesión"}
    </button>
  );
}

function FilaFactura({
  factura,
  basePath,
  entidadNombre,
}: {
  factura: Factura;
  basePath: string;
  entidadNombre: string;
}) {
  const supabase = createClient();
  const router = useRouter();
  const nombre = factura.clients?.name ?? "Sin cliente";
  const [pagando, setPagando] = useState(false);
  const [metodoPago, setMetodoPago] = useState(METODOS_PAGO[0]);
  // Confirmación con advertencia de entidad antes de guardar (4 sept 2026,
  // pedido de Joel, calcado del mockup) — "Está correcto" ya no marca pagada
  // directo, primero muestra bajo qué entidad va a quedar el cobro.
  const [mostrarConfirmacion, setMostrarConfirmacion] = useState(false);
  // Fecha real del pago (2 sept 2026, pedido de Joel: "el pago salio el dia
  // 1 pero me pago el dia 2 y tal como esta sale que todos pagaran el dia
  // 1") — por defecto hoy, pero editable porque el pago pudo haber llegado
  // otro día.
  const [fechaPago, setFechaPago] = useState(hoyISO());
  const [montoPago, setMontoPago] = useState(String(saldoDe(factura) || Number(factura.total)));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const puedeRegistrarPago = factura.estado !== "pagada" && factura.estado !== "borrador" && factura.estado !== "anulada";

  async function marcarPagada() {
    setLoading(true);
    setError(null);
    const monto = Math.round((Number(montoPago) || 0) * 100) / 100;
    const saldo = saldoDe(factura);
    if (monto <= 0 || monto > saldo + 0.004) {
      setLoading(false);
      setMostrarConfirmacion(false);
      setError(monto <= 0 ? "Pon cuánto te pagaron." : `El pago es mayor que lo que falta (${formatMoney(saldo)}).`);
      return;
    }
    // Pago completo sin abonos previos = igual que siempre. Si es parcial o ya había abonos, se
    // guarda en el historial de pagos y la factura queda con su balance.
    const cambios =
      abonosDe(factura).length === 0 && monto >= Number(factura.total) - 0.004
        ? { estado: "pagada", metodo_pago: metodoPago, fecha_pago: fechaPago }
        : cambiosPorAbonos(factura, [...abonosDe(factura), { id: nuevoIdAbono(), monto, fecha: fechaPago, metodo: metodoPago }]).cambios;
    const { error: updateError } = await supabase.from("invoices").update(cambios).eq("id", factura.id);
    setLoading(false);
    setMostrarConfirmacion(false);
    if (updateError) {
      setError(updateError.message);
      return;
    }
    setPagando(false);
    router.refresh();
  }

  // Desglose para el modal de confirmación — mismo cálculo que ya se ve en
  // la tarjeta de arriba (retención + fee), solo que aquí resumido en lo que
  // de verdad recibe el negocio.
  const feeConfirmacion = feeEstimadoPago(Number(factura.total), metodoPago);
  const netoConfirmacion = Number(factura.total) - Number(factura.retencion_monto || 0) - feeConfirmacion;
  const lineasConfirmacion: LineaConfirmacion[] = [
    { label: "Recibes", valor: formatMoney(netoConfirmacion) },
    ...(Number(factura.retencion_pct) > 0
      ? [{ label: `Retención ${factura.retencion_pct}% → Hacienda`, valor: formatMoney(Number(factura.retencion_monto)), tono: "amb" as const }]
      : []),
    ...(feeConfirmacion > 0 ? [{ label: `Fee ${metodoPago}`, valor: `-${formatMoney(feeConfirmacion)}`, tono: "red" as const }] : []),
  ];

  return (
    <div className="border-b border-border py-2.5 last:border-0">
      <div className="flex items-center gap-2.5">
        <Link
          href={`${basePath}/${factura.id}`}
          className="group flex min-w-0 flex-1 items-center gap-2.5 rounded-lg -m-1 p-1 transition-colors hover:bg-bg"
        >
          <div
            className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full text-xs font-medium text-white"
            style={{ background: colorAvatar(factura.client_id ?? factura.id) }}
          >
            {iniciales(nombre)}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm transition-colors group-hover:text-teal">{nombre}</p>
            <p className="truncate text-xs text-muted">
              #{factura.numero} · {formatFecha(factura.fecha_emision)}
            </p>
          </div>
        </Link>
        <div className="flex flex-shrink-0 flex-col items-end gap-1">
          <span className="text-sm font-medium">{formatMoney(Number(factura.total))}</span>
          {esParcial(factura) && <span className="text-[11px] text-amb">Debe {formatMoney(saldoDe(factura))}</span>}
          <Badge estado={estadoMostrado(factura)} parcial={esParcial(factura)} />
        </div>
      </div>

      {puedeRegistrarPago && !pagando && (
        <div className="mt-1.5 pl-[42px]">
          <button
            className="rounded-lg border border-teal px-2.5 py-1.5 text-xs font-medium text-teal hover:opacity-80"
            onClick={() => {
              setMontoPago(String(saldoDe(factura)));
              setPagando(true);
            }}
          >
            Registrar pago
          </button>
        </div>
      )}

      {pagando && (
        <div className="mt-2 flex flex-col gap-2 pl-[42px]">
          {error && <p className="text-xs text-red">{error}</p>}
          {(Number(factura.retencion_pct) > 0 || feeEstimadoPago(Number(factura.total), metodoPago) > 0) && (
            <div className="rounded-lg border border-border bg-bg p-2 text-xs">
              <div className="flex justify-between">
                <span className="text-muted">Total que debía cobrar</span>
                <span className="font-medium">{formatMoney(Number(factura.total))}</span>
              </div>
              {Number(factura.retencion_pct) > 0 && (
                <div className="flex justify-between">
                  <span className="text-amb">Retención ({factura.retencion_pct}%) que el cliente debía depositar</span>
                  <span className="font-medium text-amb">{formatMoney(Number(factura.retencion_monto))}</span>
                </div>
              )}
              {/* Fee de procesamiento en vivo según el método elegido (2 sept
                  2026, pedido de Joel: "debe cambiar arriba y añadir esos
                  $[fee] de fee pq no hay manera de ajustarlo") — antes solo
                  aparecía después, en el reporte, sin avisar al momento de
                  registrar el pago. */}
              {feeEstimadoPago(Number(factura.total), metodoPago) > 0 && (
                <div className="flex justify-between">
                  <span className="text-red">
                    Fee {metodoPago} ({metodoPago === "Tarjeta" ? "2.9% + $0.30" : "2.25%, mín. $0.06"})
                  </span>
                  <span className="font-medium text-red">-{formatMoney(feeEstimadoPago(Number(factura.total), metodoPago))}</span>
                </div>
              )}
              <p className="mt-1 text-muted">
                ¿No coincide con lo que recibiste?{" "}
                <Link href={`${basePath}/${factura.id}/editar`} className="font-medium text-teal underline">
                  Ajústala primero
                </Link>
                .
              </p>
            </div>
          )}
          <div className="flex items-center gap-2 text-xs">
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
          {Number(montoPago) > 0 && Number(montoPago) < saldoDe(factura) - 0.004 && (
            <p className="text-xs text-amb">
              Pago parcial: queda {formatMoney(saldoDe(factura) - Number(montoPago))} pendiente.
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
                comentario en el useState de fechaPago. width:auto por el
                mismo bug de vc-input al 100% dentro de un flex row. */}
            <input
              type="date"
              className="vc-input flex-shrink-0"
              style={{ width: "auto" }}
              value={fechaPago}
              onChange={(e) => setFechaPago(e.target.value)}
            />
            {/* .vc-btn-primary trae width:100% en globals.css — en este flex
                row eso gana como flex-basis y aplasta el <select> flex-1 al
                lado (mismo bug de fondo documentado en varios lugares). */}
            <button
              className="vc-btn-primary flex-shrink-0"
              style={{ width: "auto" }}
              disabled={loading}
              onClick={() => setMostrarConfirmacion(true)}
            >
              {loading ? "..." : "Está correcto"}
            </button>
            <button className="vc-btn-back" onClick={() => setPagando(false)}>
              Cancelar
            </button>
          </div>
        </div>
      )}

      <ConfirmarPagoModal
        abierto={mostrarConfirmacion}
        titulo="¿Confirmas este cobro?"
        descripcion={`Vas a registrar un cobro de ${nombre} por ${formatMoney(Number(montoPago) || 0)}${
          Number(montoPago) < saldoDe(factura) - 0.004 ? ` (pago parcial, queda ${formatMoney(saldoDe(factura) - Number(montoPago))})` : ""
        }`}
        entidadNombre={entidadNombre}
        lineas={lineasConfirmacion}
        confirmando={loading}
        labelConfirmar="Sí, registrar cobro"
        onConfirmar={marcarPagada}
        onCancelar={() => setMostrarConfirmacion(false)}
      />
    </div>
  );
}

function StatCard({ label, valor, sub, tono }: { label: string; valor: string; sub: string; tono?: "g" | "a" | "r" }) {
  const color = tono === "g" ? "var(--teal)" : tono === "a" ? "#F5A623" : tono === "r" ? "var(--red)" : undefined;
  return (
    <div className="vc-card !p-3">
      <p className="text-[11px] uppercase tracking-wide text-muted">{label}</p>
      <p className="mt-0.5 text-lg font-medium" style={color ? { color } : undefined}>
        {valor}
      </p>
      <p className="text-[11px]" style={color ? { color } : { color: "var(--muted)" }}>
        {sub}
      </p>
    </div>
  );
}

// Ver nota junto a feeProcesamiento: "ATH Móvil" = transferencia personal
// (sin fee), "ATH Móvil Business" = cobrado por el pATH (con fee).
const METODOS_PAGO = ["ATH Móvil", "ATH Móvil Business", "Transferencia", "Cheque", "Efectivo", "Tarjeta", "Otro"];

function ClientesTab({
  clients,
  basePath,
  volverTab,
  modoAdmin,
}: {
  clients: Cliente[];
  basePath: string;
  volverTab: string;
  modoAdmin: boolean;
}) {
  const returnTo = encodeURIComponent(volverTab);
  const [busqueda, setBusqueda] = useState("");
  const [filtro, setFiltro] = useState("todos");

  // "todos"/"negocio"/"individual" solo miran clientes ACTIVOS — igual que
  // antes de este cambio. "archivados" es la excepción: es el único valor
  // que muestra los que tienen active=false (1 sept 2026, pedido de Joel:
  // "no se dnd verlos" — antes el portal ni siquiera traía los archivados
  // de la base de datos, así que no había forma de verlos desde aquí sin
  // salirse a /dashboard/clientes).
  const filtrados = useMemo(() => {
    return clients.filter((c) => {
      if (filtro === "archivados") return !c.active;
      if (!c.active) return false;
      if (filtro === "negocio" && !c.es_negocio) return false;
      if (filtro === "individual" && c.es_negocio) return false;
      if (busqueda.trim()) {
        const q = busqueda.toLowerCase();
        const nombre = c.name.toLowerCase();
        const email = c.email?.toLowerCase() ?? "";
        if (!nombre.includes(q) && !email.includes(q)) return false;
      }
      return true;
    });
  }, [clients, filtro, busqueda]);

  const totalActivos = useMemo(() => clients.filter((c) => c.active).length, [clients]);

  return (
    <>
      <div className="mb-3 flex gap-1.5">
        <div className="relative min-w-0 flex-1">
          <i className="ti ti-search absolute left-2.5 top-1/2 -translate-y-1/2 text-sm text-teal" />
          <input
            className="vc-input w-full min-w-0"
            style={{ paddingLeft: 32 }}
            placeholder="Buscar cliente..."
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
          />
        </div>
        <select
          className="vc-input flex-shrink-0 px-1.5"
          style={{ width: 100 }}
          value={filtro}
          onChange={(e) => setFiltro(e.target.value)}
        >
          <option value="todos">Todos</option>
          <option value="negocio">Retención</option>
          <option value="individual">Individual</option>
          <option value="archivados">Archivados</option>
        </select>
      </div>

      <div className="vc-card">
        <div className="mb-2 flex items-center justify-between">
          <p className="text-xs uppercase tracking-wide text-muted">
            Directorio{filtro === "archivados" ? " (archivados)" : ""}{" "}
            <span className="normal-case text-muted">
              · {filtro === "archivados" ? filtrados.length : totalActivos} cliente{(filtro === "archivados" ? filtrados.length : totalActivos) === 1 ? "" : "s"}
            </span>
          </p>
          <div className="flex items-center gap-2">
            {!modoAdmin && (
              <Link
                href={`/dashboard/clientes/importar?returnTo=${returnTo}`}
                className="flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-medium"
                style={{ background: "transparent", color: "#1D9E75", border: "1.5px solid #1D9E75" }}
              >
                <i className="ti ti-file-upload" style={{ fontSize: 14 }} />
                Importar CSV
              </Link>
            )}
            <Link
              href={`${basePath}/nuevo?returnTo=${returnTo}`}
              className="flex items-center gap-1 rounded-lg px-2.5 py-2 text-xs font-medium text-white hover:opacity-90"
              style={{ background: "#1D9E75" }}
            >
              + Nuevo cliente
            </Link>
          </div>
        </div>

      {clients.length === 0 && (
        <p className="text-xs text-muted">Todavía no tienes clientes. Dale a "+ Nuevo cliente" arriba para crear el primero.</p>
      )}
      {clients.length > 0 && filtrados.length === 0 && (
        <p className="text-xs text-muted">No hay clientes que coincidan con la búsqueda.</p>
      )}

      {filtrados.map((c) => (
        <div key={c.id} className="flex items-center gap-2.5 border-b border-border py-2.5 text-sm last:border-0">
          <div
            className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full text-xs font-medium text-white"
            style={{ background: colorAvatar(c.id) }}
          >
            {iniciales(c.name)}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate">{c.name}</p>
            {c.email && <p className="truncate text-xs text-muted">{c.email}</p>}
          </div>
          {c.es_negocio ? (
            <span className="flex-shrink-0 rounded bg-teal/10 px-2 py-1 text-xs font-medium text-teal">
              Retención {Number(c.retention_pct)}%
            </span>
          ) : (
            <span className="flex-shrink-0 text-xs text-muted">Individual</span>
          )}
          {!modoAdmin && (
            <Link
              href={`/dashboard/clientes/${c.id}/editar?returnTo=${returnTo}`}
              className="flex-shrink-0 text-muted hover:text-teal"
              title="Editar cliente"
            >
              <i className="ti ti-edit" style={{ fontSize: 15 }} />
            </Link>
          )}
        </div>
      ))}
      </div>
    </>
  );
}

const TIPOS_SERVICIO = [
  { value: "fijo", label: "Precio fijo", sufijo: "" },
  { value: "hora", label: "Por hora", sufijo: "/hora" },
  { value: "proyecto", label: "Por proyecto", sufijo: "/proyecto" },
  { value: "recurrente", label: "Recurrente", sufijo: "/mes" },
] as const;

function labelTipo(tipo: string): string {
  return TIPOS_SERVICIO.find((t) => t.value === tipo)?.label ?? tipo;
}

function sufijoTipo(tipo: string): string {
  return TIPOS_SERVICIO.find((t) => t.value === tipo)?.sufijo ?? "";
}

function ServiciosTab({
  servicios,
  entidadId,
  ownerIdEfectivo,
}: {
  servicios: Servicio[];
  entidadId: string | null;
  ownerIdEfectivo?: string;
}) {
  const supabase = createClient();
  const [lista, setLista] = useState(servicios);
  const [busqueda, setBusqueda] = useState("");
  const [filtroTipo, setFiltroTipo] = useState("");
  const [formAbierto, setFormAbierto] = useState<"nuevo" | string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [nombre, setNombre] = useState("");
  const [descripcion, setDescripcion] = useState("");
  const [tipo, setTipo] = useState<(typeof TIPOS_SERVICIO)[number]["value"]>("fijo");
  const [precio, setPrecio] = useState("");
  // Default cambiado a "sí aplica IVU" (false = no exento) — pedido de
  // Joel (1 sept 2026): la mayoría de servicios sí cobran IVU, la exención
  // es la excepción, no la regla. Antes cualquier servicio nuevo salía
  // exento por default aunque la entidad tuviera IVU activo.
  const [ivuExento, setIvuExento] = useState(false);
  // Seguimiento (24 sept 2026) — "" = no recordar, si no un número de meses.
  const [seguimientoMeses, setSeguimientoMeses] = useState("");

  function abrirNuevo() {
    setFormAbierto("nuevo");
    setNombre("");
    setDescripcion("");
    setTipo("fijo");
    setPrecio("");
    setIvuExento(true);
    setSeguimientoMeses("");
    setError(null);
  }

  function abrirEditar(s: Servicio) {
    setFormAbierto(s.id);
    setNombre(s.nombre);
    setDescripcion(s.descripcion ?? "");
    setTipo(s.tipo as (typeof TIPOS_SERVICIO)[number]["value"]);
    setPrecio(String(s.precio));
    setIvuExento(s.ivu_exento);
    setSeguimientoMeses(s.intervalo_seguimiento_meses ? String(s.intervalo_seguimiento_meses) : "");
    setError(null);
  }

  async function guardar() {
    if (!nombre.trim() || !precio) return;
    setGuardando(true);
    setError(null);

    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      setError("Sesión expirada — vuelve a entrar.");
      setGuardando(false);
      return;
    }

    const intervaloSeguimiento = seguimientoMeses.trim() ? Number(seguimientoMeses) : null;

    if (formAbierto === "nuevo") {
      const { data, error: insertError } = await supabase
        .from("services")
        .insert({
          owner_id: ownerIdEfectivo ?? user.id,
          entity_id: entidadId,
          nombre: nombre.trim(),
          descripcion: descripcion.trim() || null,
          tipo,
          precio: Number(precio),
          ivu_exento: ivuExento,
          intervalo_seguimiento_meses: intervaloSeguimiento,
        })
        .select("id, nombre, descripcion, tipo, precio, ivu_exento, activo, entity_id, intervalo_seguimiento_meses")
        .single();
      setGuardando(false);
      if (insertError || !data) {
        setError(insertError?.message ?? "No se pudo guardar.");
        return;
      }
      setLista((prev) => [data as Servicio, ...prev]);
      setFormAbierto(null);
    } else if (formAbierto) {
      const { error: updateError } = await supabase
        .from("services")
        .update({
          nombre: nombre.trim(),
          descripcion: descripcion.trim() || null,
          tipo,
          precio: Number(precio),
          ivu_exento: ivuExento,
          intervalo_seguimiento_meses: intervaloSeguimiento,
        })
        .eq("id", formAbierto);
      setGuardando(false);
      if (updateError) {
        setError(updateError.message);
        return;
      }
      setLista((prev) =>
        prev.map((s) =>
          s.id === formAbierto
            ? {
                ...s,
                nombre: nombre.trim(),
                descripcion: descripcion.trim() || null,
                tipo,
                precio: Number(precio),
                ivu_exento: ivuExento,
                intervalo_seguimiento_meses: intervaloSeguimiento,
              }
            : s
        )
      );
      setFormAbierto(null);
    }
  }

  async function eliminar(id: string) {
    if (!confirm("¿Eliminar este servicio del catálogo?")) return;
    const { error: deleteError } = await supabase.from("services").delete().eq("id", id);
    if (deleteError) {
      setError(deleteError.message);
      return;
    }
    setLista((prev) => prev.filter((s) => s.id !== id));
    if (formAbierto === id) setFormAbierto(null);
  }

  const filtrados = useMemo(() => {
    return lista.filter((s) => {
      if (filtroTipo && s.tipo !== filtroTipo) return false;
      if (busqueda.trim() && !s.nombre.toLowerCase().includes(busqueda.toLowerCase())) return false;
      return true;
    });
  }, [lista, filtroTipo, busqueda]);

  return (
    <>
      <div className="mb-3 flex gap-1.5">
        <div className="relative min-w-0 flex-1">
          <i className="ti ti-search absolute left-2.5 top-1/2 -translate-y-1/2 text-sm text-teal" />
          <input
            className="vc-input w-full min-w-0"
            style={{ paddingLeft: 32 }}
            placeholder="Buscar servicio..."
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
          />
        </div>
        <select
          className="vc-input flex-shrink-0 px-1.5"
          style={{ width: 110 }}
          value={filtroTipo}
          onChange={(e) => setFiltroTipo(e.target.value)}
        >
          <option value="">Todos</option>
          {TIPOS_SERVICIO.map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
        </select>
        <button
          onClick={abrirNuevo}
          className="flex flex-shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2.5 py-2.5 text-xs font-medium text-white hover:opacity-90"
          style={{ background: "#1D9E75", width: "auto" }}
        >
          <i className="ti ti-plus" /> Nuevo
        </button>
      </div>

      {formAbierto && (
        <div className="vc-card mb-3 flex flex-col gap-2.5">
          <p className="text-xs uppercase tracking-wide text-muted">
            {formAbierto === "nuevo" ? "Nuevo servicio" : "Editar servicio"}
          </p>
          {error && <p className="text-xs text-red">{error}</p>}
          <input className="vc-input" placeholder="Nombre del servicio" value={nombre} onChange={(e) => setNombre(e.target.value)} />
          <input
            className="vc-input"
            placeholder="Descripción (opcional)"
            value={descripcion}
            onChange={(e) => setDescripcion(e.target.value)}
          />
          <div className="flex gap-2">
            <select className="vc-input flex-1" value={tipo} onChange={(e) => setTipo(e.target.value as typeof tipo)}>
              {TIPOS_SERVICIO.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
            <input
              className="vc-input w-28 flex-shrink-0"
              type="number"
              step="0.01"
              min="0"
              placeholder="Precio"
              value={precio}
              onChange={(e) => setPrecio(e.target.value)}
            />
          </div>
          <label className="flex items-center gap-2 text-xs text-muted">
            <input type="checkbox" checked={ivuExento} onChange={(e) => setIvuExento(e.target.checked)} />
            No aplica IVU (servicio profesional)
          </label>
          <div>
            <label className="mb-1 block text-xs text-muted">
              Recordarle al cliente cada... (opcional — mantenimientos, evaluaciones periódicas)
            </label>
            <select className="vc-input" value={seguimientoMeses} onChange={(e) => setSeguimientoMeses(e.target.value)}>
              <option value="">No dar seguimiento</option>
              <option value="1">1 mes</option>
              <option value="3">3 meses</option>
              <option value="6">6 meses</option>
              <option value="12">1 año</option>
            </select>
            {seguimientoMeses && (
              <p className="mt-1 text-xs text-muted">
                Cuando le factures este servicio a un cliente y marques la factura como pagada, VICTOR te avisa cuando le
                vuelva a tocar — para que no se te pierda como cliente.
              </p>
            )}
          </div>
          <div className="flex gap-2">
            <button className="vc-btn-primary flex-1" disabled={!nombre || !precio || guardando} onClick={guardar}>
              {guardando ? "Guardando..." : "Guardar"}
            </button>
            <button className="vc-btn-back" onClick={() => setFormAbierto(null)}>
              Cancelar
            </button>
          </div>
        </div>
      )}

      <div className="vc-card">
        <p className="mb-2 text-xs uppercase tracking-wide text-muted">
          Catálogo <span className="normal-case text-muted">· {lista.length} servicio{lista.length === 1 ? "" : "s"}</span>
        </p>

        {lista.length === 0 && (
          <p className="text-xs text-muted">Todavía no tienes servicios guardados. Dale a "+ Nuevo" arriba para crear el primero.</p>
        )}
        {lista.length > 0 && filtrados.length === 0 && <p className="text-xs text-muted">No hay servicios que coincidan.</p>}

        {filtrados.map((s) => (
          <div key={s.id} className="border-b border-border py-2.5 text-sm last:border-0">
            <div className="flex items-center gap-2.5">
              <div
                className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg text-white"
                style={{ background: colorAvatar(s.id) }}
              >
                <i className="ti ti-package" style={{ fontSize: 16 }} />
              </div>
              <button className="min-w-0 flex-1 text-left" onClick={() => abrirEditar(s)}>
                <p className="truncate">{s.nombre}</p>
                {s.descripcion && <p className="truncate text-xs text-muted">{s.descripcion}</p>}
                <p className="truncate text-xs text-muted">
                  {labelTipo(s.tipo)} · {s.ivu_exento ? "No aplica IVU" : "Aplica IVU"}
                </p>
              </button>
              <div className="flex flex-shrink-0 items-center gap-2">
                <span className="font-medium">
                  {formatMoney(Number(s.precio))}
                  <span className="text-xs font-normal text-muted">{sufijoTipo(s.tipo)}</span>
                </span>
                <button onClick={() => abrirEditar(s)} className="text-muted hover:text-teal">
                  <i className="ti ti-edit" style={{ fontSize: 15 }} />
                </button>
                <button onClick={() => eliminar(s.id)} className="text-muted hover:text-red">
                  <i className="ti ti-trash" style={{ fontSize: 15 }} />
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

const ESTILOS_BADGE_COT: Record<string, string> = {
  enviada: "bg-teal/10 text-teal",
  aprobada: "bg-teal text-white",
  rechazada: "bg-red/10 text-red",
  convertida: "bg-border text-muted",
};

const ETIQUETAS_BADGE_COT: Record<string, string> = {
  enviada: "Pendiente",
  aprobada: "Aprobada",
  rechazada: "Rechazada",
  convertida: "Convertida",
};

function CotizacionesTab({ cotizaciones }: { cotizaciones: Cotizacion[] }) {
  const [busqueda, setBusqueda] = useState("");
  const [filtro, setFiltro] = useState("todas");

  const pendientes = cotizaciones.filter((c) => c.estado === "enviada");
  const aprobadas = cotizaciones.filter((c) => c.estado === "aprobada" || c.estado === "convertida");
  const rechazadas = cotizaciones.filter((c) => c.estado === "rechazada");
  const pctAprobadas = cotizaciones.length > 0 ? Math.round((aprobadas.length / cotizaciones.length) * 100) : 0;
  const totalPendiente = pendientes.reduce((s, c) => s + Number(c.total), 0);

  const filtradas = useMemo(() => {
    return cotizaciones.filter((c) => {
      if (filtro !== "todas" && c.estado !== filtro) return false;
      if (busqueda.trim()) {
        const q = busqueda.toLowerCase();
        const nombre = c.clients?.name?.toLowerCase() ?? "";
        if (!nombre.includes(q) && !c.numero.toLowerCase().includes(q)) return false;
      }
      return true;
    });
  }, [cotizaciones, filtro, busqueda]);

  return (
    <>
      <div className="mb-3 grid grid-cols-3 gap-2">
        <StatCard label="Pendientes" valor={String(pendientes.length)} sub={formatMoney(totalPendiente)} tono="a" />
        <StatCard label="Aprobadas" valor={String(aprobadas.length)} sub={`${pctAprobadas}%`} tono="g" />
        <StatCard label="Rechazadas" valor={String(rechazadas.length)} sub="" tono="r" />
      </div>

      <div className="mb-3 flex gap-1.5">
        <div className="relative min-w-0 flex-1">
          <i className="ti ti-search absolute left-2.5 top-1/2 -translate-y-1/2 text-sm text-teal" />
          <input
            className="vc-input w-full min-w-0"
            style={{ paddingLeft: 32 }}
            placeholder="Buscar..."
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
          />
        </div>
        <select
          className="vc-input flex-shrink-0 px-1.5"
          style={{ width: 92 }}
          value={filtro}
          onChange={(e) => setFiltro(e.target.value)}
        >
          <option value="todas">Todas</option>
          <option value="enviada">Pendientes</option>
          <option value="aprobada">Aprobadas</option>
          <option value="rechazada">Rechazadas</option>
          <option value="convertida">Convertidas</option>
        </select>
        <Link
          href="/dashboard/facturacion/cotizaciones/nueva"
          className="flex flex-shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2.5 py-2.5 text-xs font-medium text-white hover:opacity-90"
          style={{ background: "#1D9E75", width: "auto" }}
        >
          <i className="ti ti-plus" /> Nueva
        </Link>
      </div>

      <div className="vc-card">
        <p className="mb-2 text-xs uppercase tracking-wide text-muted">Todas las cotizaciones</p>
        {filtradas.length === 0 && <p className="text-xs text-muted">No hay cotizaciones que coincidan.</p>}
        {filtradas.map((c) => {
          const nombre = c.clients?.name ?? "Sin cliente";
          return (
            <Link
              key={c.id}
              href={`/dashboard/facturacion/cotizaciones/${c.id}`}
              className="flex items-center gap-2.5 border-b border-border py-2.5 last:border-0"
            >
              <div
                className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full text-xs font-medium text-white"
                style={{ background: colorAvatar(c.client_id ?? c.id) }}
              >
                {iniciales(nombre)}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm">{nombre}</p>
                <p className="truncate text-xs text-muted">
                  #{c.numero} · {formatFecha(c.fecha_emision)}
                </p>
              </div>
              <div className="flex flex-shrink-0 flex-col items-end gap-1">
                <span className="text-sm font-medium">{formatMoney(Number(c.total))}</span>
                <span className={`rounded px-2 py-1 text-xs font-medium ${ESTILOS_BADGE_COT[c.estado] ?? "bg-border text-muted"}`}>
                  {ETIQUETAS_BADGE_COT[c.estado] ?? c.estado}
                </span>
              </div>
            </Link>
          );
        })}
      </div>
    </>
  );
}

// Reconstruido el 2 sept 2026 calcando la sección "Reportes" del mockup
// VICTOR Pro — Producto Completo_FINAL.html (id="pf-rep"): filtros de
// período + filtros avanzados (cliente/servicio/categoría/estado/email) +
// selector de "vista" que decide qué tarjeta se muestra debajo, más
// exportar CSV/PDF. Se deja fuera la tarjeta "Retenciones para Hacienda"
// (lo que Joel le retiene a SUS contratistas, Ley 480.6) porque depende del
// módulo Pagos, que todavía no existe — se añade cuando se construya. La
// tarjeta "Créditos en Hacienda" del mockup separaba Acreditado/Pendiente;
// aquí se deja solo el total porque el sistema no rastrea si Joel ya
// reclamó la retención en su planilla (decisión de Joel, 2 sept 2026).
const PERIODOS = [
  { value: "mes", label: "Este mes" },
  { value: "trimestre", label: "Trimestre" },
  { value: "anio", label: "Este año" },
  { value: "todo", label: "Todo" },
  { value: "rango", label: "Rango" },
] as const;

function inicioPeriodo(periodo: string, rangoDesde: string): string {
  const hoy = new Date();
  if (periodo === "mes") return new Date(hoy.getFullYear(), hoy.getMonth(), 1).toISOString().slice(0, 10);
  if (periodo === "trimestre") {
    const inicioTrimestre = Math.floor(hoy.getMonth() / 3) * 3;
    return new Date(hoy.getFullYear(), inicioTrimestre, 1).toISOString().slice(0, 10);
  }
  if (periodo === "anio") return new Date(hoy.getFullYear(), 0, 1).toISOString().slice(0, 10);
  // "0001-01-01" y no "0000-01-01" (14 sept 2026, fix de raíz): Postgres
  // rechaza el año 0000 como fecha inválida — la query .gte("fecha_emision",
  // desde) fallaba en silencio para "Todo" y el reporte salía en $0.
  if (periodo === "rango") return rangoDesde || "0001-01-01";
  return "0001-01-01";
}

function finPeriodo(periodo: string, rangoHasta: string): string {
  if (periodo === "rango") return rangoHasta || hoyISO();
  return hoyISO();
}

const VISTAS = [
  { value: "cliente", label: "Por cliente" },
  { value: "servicio", label: "Por servicio" },
  { value: "categoria", label: "Por categoría" },
  { value: "clienteServicio", label: "Cliente + servicio" },
  // Ventas por ítem (24 sept 2026, pedido de Joel — mostró el reporte "Item
  // Sales" de FreshBooks como referencia): a diferencia de "Por servicio"
  // (que solo da el total agregado), esta vista desglosa cada línea real —
  // cliente, # de factura, fecha, precio unitario, cantidad — para poder
  // ver cuántos CHRA/AHA/etc. le ha facturado a un Dr. específico y de
  // dónde sale cada uno, no solo el conteo final.
  { value: "itemSales", label: "Ventas por ítem" },
  { value: "retenciones", label: "Retenciones SURI" },
  { value: "flujo", label: "Flujo de cobro" },
] as const;
type VistaReporte = (typeof VISTAS)[number]["value"];

const ESTADOS_REPORTE = [
  { value: "pagada", label: "Pagadas" },
  { value: "enviada", label: "Pendientes" },
  { value: "vencida", label: "Vencidas" },
] as const;

function mesLabel(yyyyMm: string): string {
  const [anio, mes] = yyyyMm.split("-").map(Number);
  if (!anio || !mes) return yyyyMm;
  const fecha = new Date(anio, mes - 1, 1);
  return fecha.toLocaleDateString("es-PR", { month: "short", year: "numeric" });
}

function SeccionColapsable({
  titulo,
  accionDerecha,
  defaultAbierta = true,
  children,
}: {
  titulo: string;
  accionDerecha?: React.ReactNode;
  defaultAbierta?: boolean;
  children: React.ReactNode;
}) {
  const [abierta, setAbierta] = useState(defaultAbierta);
  return (
    <div className="vc-card mb-3">
      <button type="button" className="flex w-full items-center justify-between" onClick={() => setAbierta((v) => !v)}>
        <p className="text-xs uppercase tracking-wide text-muted">{titulo}</p>
        <span className="flex items-center gap-2">
          {accionDerecha}
          <i className={`ti ${abierta ? "ti-minus" : "ti-plus"} text-muted`} style={{ fontSize: 13 }} />
        </span>
      </button>
      {abierta && <div className="mt-2">{children}</div>}
    </div>
  );
}

function FilaResumen({ label, valor, tono, fuerte }: { label: string; valor: string; tono?: "g" | "a" | "r"; fuerte?: boolean }) {
  const color = tono === "g" ? "var(--teal)" : tono === "a" ? "#F5A623" : tono === "r" ? "var(--red)" : undefined;
  return (
    <div className={`flex items-center justify-between py-1.5 text-sm ${fuerte ? "mt-1 border-t border-border pt-2 font-medium" : ""}`}>
      <span className="text-muted">{label}</span>
      <span className="font-medium" style={color ? { color } : undefined}>
        {valor}
      </span>
    </div>
  );
}

function BarraProgreso({ pct, color }: { pct: number; color: string }) {
  return (
    <div style={{ height: 4, background: "var(--border)", borderRadius: 2, overflow: "hidden", marginTop: 5 }}>
      <div style={{ height: "100%", width: `${Math.max(0, Math.min(100, pct))}%`, background: color }} />
    </div>
  );
}

// Combobox con búsqueda + fila fija "Todos" arriba (2 sept 2026, pedido de
// Joel: con muchos clientes/servicios un <select> nativo se vuelve
// incómodo — calca el patrón SelectorBuscable ya usado en Nueva Factura,
// pero como aquí el filtro también tiene un valor "vacío" = todos, esa
// opción se deja fija arriba del resultado de la búsqueda en vez de ser
// solo el primer <option>).
function ComboBuscable<T extends { id: string }>({
  items,
  valorId,
  onSeleccionar,
  etiqueta,
  etiquetaTodos,
  placeholder,
}: {
  items: T[];
  valorId: string;
  onSeleccionar: (id: string) => void;
  etiqueta: (item: T) => string;
  etiquetaTodos: string;
  placeholder: string;
}) {
  const [abierto, setAbierto] = useState(false);
  const [busqueda, setBusqueda] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  const seleccionado = items.find((i) => i.id === valorId);

  useEffect(() => {
    function alHacerClicFuera(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setAbierto(false);
        setBusqueda("");
      }
    }
    document.addEventListener("mousedown", alHacerClicFuera);
    return () => document.removeEventListener("mousedown", alHacerClicFuera);
  }, []);

  const filtrados = busqueda.trim()
    ? items.filter((i) => etiqueta(i).toLowerCase().includes(busqueda.trim().toLowerCase()))
    : items;

  return (
    <div className="relative" ref={ref}>
      <input
        className="vc-input"
        style={{ fontSize: 12 }}
        placeholder={placeholder}
        value={abierto ? busqueda : seleccionado ? etiqueta(seleccionado) : etiquetaTodos}
        onFocus={() => {
          setAbierto(true);
          setBusqueda("");
        }}
        onChange={(e) => setBusqueda(e.target.value)}
      />
      {abierto && (
        <div className="absolute z-20 mt-1 max-h-56 w-full overflow-y-auto rounded-lg border border-border bg-card shadow-lg">
          <button
            type="button"
            className="block w-full border-b border-border px-3 py-2 text-left text-sm font-medium text-teal hover:bg-bg"
            onClick={() => {
              onSeleccionar("");
              setAbierto(false);
              setBusqueda("");
            }}
          >
            {etiquetaTodos}
          </button>
          {filtrados.length === 0 && <p className="p-3 text-xs text-muted">Sin resultados.</p>}
          {filtrados.map((item) => (
            <button
              key={item.id}
              type="button"
              className="block w-full px-3 py-2 text-left text-sm hover:bg-bg"
              onClick={() => {
                onSeleccionar(item.id);
                setAbierto(false);
                setBusqueda("");
              }}
            >
              {etiqueta(item)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// Combobox de selección MÚLTIPLE (24 sept 2026, pedido de Joel: "si quiero
// agrupar más clientes me deja también" — comparaba con FreshBooks, que
// permite elegir varios clientes a la vez con chips, en vez de uno solo
// como tenía nuestro filtro de "Cliente"). Igual que ComboBuscable pero
// onSeleccionar hace toggle sobre un array de ids, y muestra un chip por
// cada seleccionado (con su × para quitarlo) arriba del input.
function ComboMultiple<T extends { id: string }>({
  items,
  valoresId,
  onCambiar,
  etiqueta,
  placeholder,
}: {
  items: T[];
  valoresId: string[];
  onCambiar: (ids: string[]) => void;
  etiqueta: (item: T) => string;
  placeholder: string;
}) {
  const [abierto, setAbierto] = useState(false);
  const [busqueda, setBusqueda] = useState("");
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function alHacerClicFuera(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setAbierto(false);
        setBusqueda("");
      }
    }
    document.addEventListener("mousedown", alHacerClicFuera);
    return () => document.removeEventListener("mousedown", alHacerClicFuera);
  }, []);

  const seleccionados = items.filter((i) => valoresId.includes(i.id));
  const filtrados = busqueda.trim()
    ? items.filter((i) => etiqueta(i).toLowerCase().includes(busqueda.trim().toLowerCase()))
    : items;

  function alternar(id: string) {
    onCambiar(valoresId.includes(id) ? valoresId.filter((v) => v !== id) : [...valoresId, id]);
  }

  return (
    <div className="relative" ref={ref}>
      {seleccionados.length > 0 && (
        <div className="mb-1 flex flex-wrap gap-1">
          {seleccionados.map((s) => (
            <span key={s.id} className="flex items-center gap-1 rounded-full bg-teal/10 px-2 py-0.5 text-[11px] text-teal">
              {etiqueta(s)}
              <button type="button" onClick={() => alternar(s.id)} className="hover:opacity-70">
                ×
              </button>
            </span>
          ))}
        </div>
      )}
      <input
        className="vc-input"
        style={{ fontSize: 12 }}
        placeholder={seleccionados.length === 0 ? placeholder : "Agregar más..."}
        value={busqueda}
        onFocus={() => setAbierto(true)}
        onChange={(e) => {
          setBusqueda(e.target.value);
          setAbierto(true);
        }}
      />
      {abierto && (
        <div className="absolute z-20 mt-1 max-h-56 w-full overflow-y-auto rounded-lg border border-border bg-card shadow-lg">
          {filtrados.length === 0 && <p className="p-3 text-xs text-muted">Sin resultados.</p>}
          {filtrados.map((item) => {
            const marcado = valoresId.includes(item.id);
            return (
              <button
                key={item.id}
                type="button"
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-bg"
                onClick={() => alternar(item.id)}
              >
                <span
                  className="flex h-3.5 w-3.5 flex-shrink-0 items-center justify-center rounded border"
                  style={marcado ? { background: "#1D9E75", borderColor: "#1D9E75" } : { borderColor: "var(--border)" }}
                >
                  {marcado && <i className="ti ti-check" style={{ fontSize: 9, color: "#fff" }} />}
                </span>
                {etiqueta(item)}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

type ItemFacturado = {
  facturaId: string;
  descripcion: string;
  serviceId: string | null;
  servicioNombre: string | null;
  servicioTipo: string | null;
  subtotal_linea: number;
  // Unidades reales de la línea (columna cantidad de invoice_items) — 24
  // sept 2026, pedido de Joel: necesita saber CUÁNTOS items ha facturado
  // de un servicio (ej. "53 CHRA, 25 AHA" a un mismo Dr.), no solo cuántas
  // LÍNEAS de factura tiene. Una línea puede tener cantidad > 1 (ej. "10
  // evaluaciones" en una sola línea), así que sumar líneas subestimaría.
  cantidad: number;
  // precio_unitario y numero de factura (24 sept 2026) — para el reporte
  // "Ventas por ítem" estilo FreshBooks (Item Sales): lista cada línea con
  // su precio unitario y el # de factura, no solo el total agregado.
  precioUnitario: number;
  facturaNumero: string;
  estado: string;
  fecha_emision: string;
  clientId: string | null;
  clientNombre: string;
  clientEmail: string | null;
};

type Seguimiento = {
  id: string;
  client_id: string;
  service_id: string | null;
  entity_id: string | null;
  technician_id: string | null;
  fecha_servicio: string;
  fecha_proximo: string;
  estado: string;
  notas: string | null;
  clients: { name: string; telefono: string | null; address: string | null; email: string | null } | null;
  services: { nombre: string } | null;
};

// Mismo helper que factura-detalle.tsx — convierte cualquier formato de
// teléfono guardado en solo dígitos con código de país para el link de
// WhatsApp.
function telefonoWhatsappSeguimiento(telefono: string): string {
  const digitos = telefono.replace(/\D/g, "");
  if (digitos.length === 10) return `1${digitos}`;
  return digitos;
}

// "Seguimientos de clientes" (24 sept 2026, pedido de Joel — ver comentario
// grande en factura-detalle.tsx). Cliente-side fetch propio, calcado del
// patrón de ReportesTab, para no tener que hilar seguimientos_clientes por
// los ~11 archivos que arman basePath/ownerIdEfectivo. Solo se muestra al
// dueño (no en modoAdmin) — mismo criterio que Cotizaciones/Servicios/Reportes.
function SeguimientosTab({
  entidadId,
  tecnicos,
  addonTecnicosActivo,
}: {
  entidadId: string | null;
  tecnicos: { id: string; name: string; entity_id: string | null }[];
  addonTecnicosActivo: boolean;
}) {
  const supabase = createClient();
  const [lista, setLista] = useState<Seguimiento[] | null>(null);
  const [actualizandoId, setActualizandoId] = useState<string | null>(null);

  // Filtros (24 sept 2026, pedido de Joel: "a medida que se van acumulando
  // como se guardan o habra alguna manera de filtrarlos por fechas,
  // servicios, pueblos") — client-side sobre lo ya cargado, no hace falta
  // re-pegarle a Supabase por cada cambio de filtro con este volumen.
  const [filtroServicio, setFiltroServicio] = useState("");
  const [filtroPueblo, setFiltroPueblo] = useState("");
  const [filtroDesde, setFiltroDesde] = useState("");
  const [filtroHasta, setFiltroHasta] = useState("");
  const [filtroAsignado, setFiltroAsignado] = useState(""); // "" = todos, "sin" = sin asignar, o el id del técnico

  useEffect(() => {
    let activo = true;
    supabase
      .from("seguimientos_clientes")
      .select(
        "id, client_id, service_id, entity_id, technician_id, fecha_servicio, fecha_proximo, estado, notas, clients(name, telefono, address, email), services(nombre)"
      )
      .in("estado", ["pendiente", "contactado", "agendado"])
      .order("fecha_proximo", { ascending: true })
      .then(({ data }) => {
        if (!activo) return;
        setLista((data as any) ?? []);
      });
    return () => {
      activo = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const filtrados = useMemo(() => {
    if (!lista) return [];
    if (!entidadId) return lista;
    return lista.filter((s) => s.entity_id === entidadId);
  }, [lista, entidadId]);

  // Servicios únicos presentes en la lista actual — no hace falta traer el
  // catálogo completo, solo los que de verdad tienen algún seguimiento.
  const serviciosEnLista = useMemo(() => {
    const mapa = new Map<string, string>();
    filtrados.forEach((s) => {
      if (s.service_id && s.services?.nombre) mapa.set(s.service_id, s.services.nombre);
    });
    return Array.from(mapa.entries());
  }, [filtrados]);

  const visibles = useMemo(() => {
    return filtrados.filter((s) => {
      if (filtroServicio && s.service_id !== filtroServicio) return false;
      if (filtroPueblo.trim()) {
        const q = filtroPueblo.trim().toLowerCase();
        if (!s.clients?.address || !s.clients.address.toLowerCase().includes(q)) return false;
      }
      if (filtroDesde && s.fecha_proximo < filtroDesde) return false;
      if (filtroHasta && s.fecha_proximo > filtroHasta) return false;
      if (filtroAsignado === "sin" && s.technician_id) return false;
      if (filtroAsignado && filtroAsignado !== "sin" && s.technician_id !== filtroAsignado) return false;
      return true;
    });
  }, [filtrados, filtroServicio, filtroPueblo, filtroDesde, filtroHasta, filtroAsignado]);

  const hoy = hoyISO();
  const vencidos = visibles.filter((s) => s.fecha_proximo < hoy);
  const proximos = visibles.filter((s) => s.fecha_proximo >= hoy);
  const hayFiltrosActivos = !!(filtroServicio || filtroPueblo.trim() || filtroDesde || filtroHasta || filtroAsignado);

  const tecnicosDeEntidad = useMemo(
    () => tecnicos.filter((t) => !t.entity_id || t.entity_id === entidadId),
    [tecnicos, entidadId]
  );

  async function marcarContactado(id: string) {
    setActualizandoId(id);
    await supabase
      .from("seguimientos_clientes")
      .update({ estado: "contactado", updated_at: new Date().toISOString() })
      .eq("id", id);
    setLista((prev) => (prev ? prev.map((s) => (s.id === id ? { ...s, estado: "contactado" } : s)) : prev));
    setActualizandoId(null);
  }

  async function descartar(id: string) {
    setActualizandoId(id);
    await supabase
      .from("seguimientos_clientes")
      .update({ estado: "descartado", updated_at: new Date().toISOString() })
      .eq("id", id);
    setLista((prev) => (prev ? prev.filter((s) => s.id !== id) : prev));
    setActualizandoId(null);
  }

  // "Pendiente (nota)" (24 sept 2026, pedido de Joel: "quizas lo contactaron
  // y a lo mejor le dijeron que estan de viaje que lo llamen la proxima
  // semana... que se pueda editar") — guarda/edita la nota SIN tocar el
  // estado, para que el seguimiento se quede activo en la lista tal como
  // esté (pendiente o contactado), listo para reintentar.
  // nuevaFecha opcional (24 sept 2026, pedido de Joel: "si la fecha se
  // cambia como el ejemplo de que estaba de vacaciones... habria que abrir
  // un calendario para asignar una fecha nueva") — si se escoge, mueve
  // fecha_proximo a esa fecha, así el cron (que solo mira fecha_proximo <=
  // hoy) deja de insistirle al cliente/dueño hasta ese día, y el
  // seguimiento pasa de Vencido a Próximo automáticamente. Si se deja en
  // blanco, se comporta igual que antes (solo nota, fecha intacta).
  async function guardarNota(id: string, notas: string, nuevaFecha?: string) {
    setActualizandoId(id);
    const notasFinal = notas.trim() || null;
    await supabase
      .from("seguimientos_clientes")
      .update({
        notas: notasFinal,
        ...(nuevaFecha ? { fecha_proximo: nuevaFecha } : {}),
        updated_at: new Date().toISOString(),
      })
      .eq("id", id);
    setLista((prev) =>
      prev ? prev.map((s) => (s.id === id ? { ...s, notas: notasFinal, ...(nuevaFecha ? { fecha_proximo: nuevaFecha } : {}) } : s)) : prev
    );
    setActualizandoId(null);
  }

  async function asignarTecnico(id: string, technicianId: string) {
    setActualizandoId(id);
    await supabase
      .from("seguimientos_clientes")
      .update({ technician_id: technicianId || null, updated_at: new Date().toISOString() })
      .eq("id", id);
    setLista((prev) => (prev ? prev.map((s) => (s.id === id ? { ...s, technician_id: technicianId || null } : s)) : prev));
    setActualizandoId(null);
  }

  function linkWhatsapp(s: Seguimiento): string | null {
    if (!s.clients?.telefono) return null;
    const servicioNombre = s.services?.nombre ?? "tu servicio";
    const mensaje = `Hola ${s.clients.name}, te escribimos porque ya se acerca la fecha de tu próximo ${servicioNombre.toLowerCase()} — ¿coordinamos?`;
    return `https://wa.me/${telefonoWhatsappSeguimiento(s.clients.telefono)}?text=${encodeURIComponent(mensaje)}`;
  }

  if (lista === null) {
    return <div className="vc-card text-center text-sm text-muted">Cargando seguimientos...</div>;
  }

  if (filtrados.length === 0) {
    return (
      <Proximamente
        icono="ti-bell-ringing"
        titulo="Sin seguimientos pendientes"
        texto="Cuando factures un servicio que tenga 'Recordarle al cliente cada...' configurado en Servicios y marques la factura pagada, aquí aparece cuándo le vuelve a tocar a ese cliente — para llamarlo o coordinar la ruta antes de que se te olvide."
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="vc-card !p-3">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <select
            className="vc-input !py-2 text-xs"
            value={filtroServicio}
            onChange={(e) => setFiltroServicio(e.target.value)}
          >
            <option value="">Todos los servicios</option>
            {serviciosEnLista.map(([id, nombre]) => (
              <option key={id} value={id}>
                {nombre}
              </option>
            ))}
          </select>
          <input
            className="vc-input !py-2 text-xs"
            placeholder="Buscar pueblo/dirección..."
            value={filtroPueblo}
            onChange={(e) => setFiltroPueblo(e.target.value)}
          />
          <input
            type="date"
            className="vc-input !py-2 text-xs"
            value={filtroDesde}
            onChange={(e) => setFiltroDesde(e.target.value)}
            title="Desde"
          />
          <input
            type="date"
            className="vc-input !py-2 text-xs"
            value={filtroHasta}
            onChange={(e) => setFiltroHasta(e.target.value)}
            title="Hasta"
          />
        </div>
        {tecnicosDeEntidad.length > 0 && addonTecnicosActivo && (
          <select
            className="vc-input mt-2 !py-2 text-xs"
            value={filtroAsignado}
            onChange={(e) => setFiltroAsignado(e.target.value)}
          >
            <option value="">Asignado a: todos</option>
            <option value="sin">Sin asignar</option>
            {tecnicosDeEntidad.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        )}
        {hayFiltrosActivos && (
          <button
            onClick={() => {
              setFiltroServicio("");
              setFiltroPueblo("");
              setFiltroDesde("");
              setFiltroHasta("");
              setFiltroAsignado("");
            }}
            className="mt-2 text-xs font-medium text-teal hover:opacity-80"
          >
            Quitar filtros
          </button>
        )}
      </div>

      {visibles.length === 0 ? (
        <div className="vc-card text-center text-sm text-muted">Ningún seguimiento coincide con estos filtros.</div>
      ) : (
        <>
          {vencidos.length > 0 && (
            <div>
              <p className="mb-2 text-xs font-medium text-red">Vencidos ({vencidos.length})</p>
              <div className="space-y-2">
                {vencidos.map((s) => (
                  <FilaSeguimiento
                    key={s.id}
                    s={s}
                    vencido
                    onContactado={marcarContactado}
                    onDescartar={descartar}
                    onGuardarNota={guardarNota}
                    onAsignarTecnico={asignarTecnico}
                    cargando={actualizandoId === s.id}
                    linkWhatsapp={linkWhatsapp(s)}
                    tecnicosDeEntidad={tecnicosDeEntidad}
                    addonTecnicosActivo={addonTecnicosActivo}
                  />
                ))}
              </div>
            </div>
          )}
          {proximos.length > 0 && (
            <div>
              <p className="mb-2 text-xs font-medium text-muted">Próximos ({proximos.length})</p>
              <div className="space-y-2">
                {proximos.map((s) => (
                  <FilaSeguimiento
                    key={s.id}
                    s={s}
                    onContactado={marcarContactado}
                    onDescartar={descartar}
                    onGuardarNota={guardarNota}
                    onAsignarTecnico={asignarTecnico}
                    cargando={actualizandoId === s.id}
                    linkWhatsapp={linkWhatsapp(s)}
                    tecnicosDeEntidad={tecnicosDeEntidad}
                    addonTecnicosActivo={addonTecnicosActivo}
                  />
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function FilaSeguimiento({
  s,
  vencido = false,
  onContactado,
  onDescartar,
  onGuardarNota,
  onAsignarTecnico,
  cargando,
  linkWhatsapp,
  tecnicosDeEntidad,
  addonTecnicosActivo,
}: {
  s: Seguimiento;
  vencido?: boolean;
  onContactado: (id: string) => void;
  onDescartar: (id: string) => void;
  onGuardarNota: (id: string, notas: string, nuevaFecha?: string) => void;
  onAsignarTecnico: (id: string, technicianId: string) => void;
  cargando: boolean;
  linkWhatsapp: string | null;
  tecnicosDeEntidad: { id: string; name: string; entity_id: string | null }[];
  addonTecnicosActivo: boolean;
}) {
  const [editandoNota, setEditandoNota] = useState(false);
  const [notaTexto, setNotaTexto] = useState(s.notas ?? "");
  // Fecha nueva opcional junto a la nota (24 sept 2026, pedido de Joel) —
  // arranca vacía; si el usuario la llena, guardarNota mueve fecha_proximo.
  const [notaFecha, setNotaFecha] = useState("");
  const tecnicoAsignado = tecnicosDeEntidad.find((t) => t.id === s.technician_id);

  function guardarNota() {
    onGuardarNota(s.id, notaTexto, notaFecha || undefined);
    setEditandoNota(false);
    setNotaFecha("");
  }

  return (
    <div className="vc-card">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-sm font-medium">{s.clients?.name ?? "Cliente"}</p>
          <p className="text-xs text-muted">
            {s.services?.nombre ?? "Servicio"} · {vencido ? "Venció" : "Le toca"} el {formatFecha(s.fecha_proximo)}
          </p>
          {/* Dirección para coordinar rutas (24 sept 2026, pedido de Joel:
              "tambien seria importante tener la direccion para coordinar
              las rutas") — solo se muestra, no arma rutas automáticas. */}
          {s.clients?.address && <p className="mt-0.5 text-xs text-muted">📍 {s.clients.address}</p>}
          {/* Teléfono clickeable (24 sept 2026, pedido de Joel: "debe
              aparecer el telefono en algun lugar para que al click pueda
              contactar la persona ademas del WA") — tel: abre el marcador,
              no reemplaza el botón de WhatsApp de abajo. */}
          {s.clients?.telefono && (
            <a href={`tel:${s.clients.telefono.replace(/\D/g, "")}`} className="mt-0.5 block text-xs text-teal">
              📞 {s.clients.telefono}
            </a>
          )}
          {s.estado === "contactado" && <p className="mt-0.5 text-xs text-teal">Ya contactado</p>}
          {tecnicoAsignado && (
            <p className="mt-0.5 text-xs text-muted">
              <i className="ti ti-tool mr-1" />
              Asignado a {tecnicoAsignado.name}
            </p>
          )}
        </div>
      </div>

      {/* Nota editable (24 sept 2026, pedido de Joel: "quizas lo contactaron
          y a lo mejor le dijeron que estan de viaje que lo llamen la proxima
          semana... que se pueda editar") — no cambia el estado, solo deja
          constancia de por qué sigue pendiente. */}
      {s.notas && !editandoNota && (
        <button
          onClick={() => {
            setNotaTexto(s.notas ?? "");
            setEditandoNota(true);
          }}
          className="mt-2 w-full rounded-lg border border-yellow-500/40 bg-yellow-500/[.06] p-2 text-left text-xs text-yellow-700 dark:text-yellow-400"
        >
          <i className="ti ti-note mr-1" />
          {s.notas} <span className="opacity-70">(editar)</span>
        </button>
      )}
      {editandoNota && (
        <div className="mt-2 space-y-1.5">
          <textarea
            className="vc-input text-xs"
            rows={2}
            placeholder="Ej. De viaje, llamar la próxima semana..."
            value={notaTexto}
            onChange={(e) => setNotaTexto(e.target.value)}
            autoFocus
          />
          {/* Reprogramar fecha (opcional) — si el cliente dijo "llámame la
              semana que viene", aquí se escoge esa fecha para que el
              seguimiento se mueva a Próximos y el cron deje de insistir
              hasta entonces. Sin fecha, se comporta como antes. */}
          <div>
            <label className="text-[11px] text-muted">Reprogramar para (opcional)</label>
            <input type="date" className="vc-input text-xs" value={notaFecha} onChange={(e) => setNotaFecha(e.target.value)} />
          </div>
          <div className="flex gap-2">
            <button onClick={guardarNota} disabled={cargando} className="vc-btn-secondary flex-1 border-teal text-xs text-teal">
              Guardar nota
            </button>
            <button
              onClick={() => {
                setNotaTexto(s.notas ?? "");
                setEditandoNota(false);
              }}
              className="vc-btn-secondary flex-1 text-xs"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}

      {/* Botones de acción con borde/color propios (24 sept 2026, pedido de
          Joel: "los botones deben tener algun borde o algo que los
          resalte") — antes los 4 se veían idénticos (vc-btn-secondary
          plano). Ahora cada uno tiene su color: WhatsApp verde, Contactado
          teal sólido, Nota ámbar, Descartar rojo. */}
      <div className="mt-2 flex flex-wrap gap-2">
        {linkWhatsapp && (
          <a
            href={linkWhatsapp}
            target="_blank"
            rel="noreferrer"
            className="vc-btn-secondary flex-1 border-[#25D366] text-center text-xs text-[#128C7E] dark:text-[#25D366]"
          >
            <i className="ti ti-brand-whatsapp mr-1" />
            WhatsApp
          </a>
        )}
        {s.estado !== "contactado" && (
          <button
            onClick={() => onContactado(s.id)}
            disabled={cargando}
            className="vc-btn-secondary flex-1 border-teal text-xs text-teal"
          >
            Marcar contactado
          </button>
        )}
        {!editandoNota && (
          <button
            onClick={() => setEditandoNota(true)}
            disabled={cargando}
            className="vc-btn-secondary flex-1 border-yellow-500 text-xs text-yellow-700 dark:text-yellow-400"
          >
            {s.notas ? "Editar nota" : "Pendiente (nota)"}
          </button>
        )}
        <button
          onClick={() => onDescartar(s.id)}
          disabled={cargando}
          className="vc-btn-secondary flex-1 border-red text-xs text-red"
        >
          Descartar
        </button>
      </div>

      {/* Asignar a técnico (24 sept 2026, pedido de Joel: "asignarlo a
          tecnico como tarea pendiente") — mismo patrón y gate de addon que
          Nueva Factura/Cotización. El técnico lo ve en su app y puede
          marcarlo contactado o dejar nota él mismo. */}
      {tecnicosDeEntidad.length > 0 && addonTecnicosActivo && (
        <select
          className="vc-input mt-2 !py-1.5 text-xs"
          value={s.technician_id ?? ""}
          onChange={(e) => onAsignarTecnico(s.id, e.target.value)}
          disabled={cargando}
        >
          <option value="">Sin asignar a técnico — lo manejas tú</option>
          {tecnicosDeEntidad.map((t) => (
            <option key={t.id} value={t.id}>
              Asignar a {t.name}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

function ReportesTab({
  facturas,
  clients,
  servicios,
  entidadId,
  entidadesConAth,
  basePath = "/dashboard/facturacion",
  municipio,
}: {
  facturas: Factura[];
  clients: Cliente[];
  servicios: Servicio[];
  entidadId: string | null;
  entidadesConAth: Set<string>;
  basePath?: string;
  // Municipio de la entidad activa (1 oct 2026, #782) — para rotular a
  // quién se le debe el 1% municipal. Null en "vista global" (varias
  // entidades mezcladas, posiblemente de distintos municipios).
  municipio?: string | null;
}) {
  const supabase = createClient();
  const [periodo, setPeriodo] = useState<(typeof PERIODOS)[number]["value"]>("mes");
  const [rangoDesde, setRangoDesde] = useState(hoyISO());
  const [rangoHasta, setRangoHasta] = useState(hoyISO());
  // panelAbierto (2 sept 2026, pedido de Joel: "todo lo que se pueda abrir
  // con un click debe cerrarse con otro click") — clic en el período YA
  // activo alterna abierto/cerrado; clic en otro período cambia y abre.
  const [panelAbierto, setPanelAbierto] = useState(true);
  const [itemsFacturados, setItemsFacturados] = useState<ItemFacturado[] | null>(null);

  // Filtros avanzados: "draft" es lo que el usuario está tecleando/eligiendo,
  // "filtros" es lo que realmente se aplica al cálculo — solo se sincronizan
  // al darle a "Aplicar filtros" (calcado del botón del mockup), así una
  // búsqueda de email no recalcula todo con cada letra. "vista" es la
  // excepción: cambia la tarjeta de abajo al instante, es solo presentación.
  // draftCliente ahora es un ARRAY (24 sept 2026, pedido de Joel: "si quiero
  // agrupar más clientes me deja también" — comparando con FreshBooks, que
  // permite marcar varios clientes a la vez, no uno solo). Ver ComboMultiple.
  const [draftCliente, setDraftCliente] = useState<string[]>([]);
  const [draftServicio, setDraftServicio] = useState("");
  const [draftCategoria, setDraftCategoria] = useState("");
  const [draftEstado, setDraftEstado] = useState("");
  const [draftEmail, setDraftEmail] = useState("");
  const [vista, setVista] = useState<VistaReporte>("cliente");
  const [filtros, setFiltros] = useState<{ cliente: string[]; servicio: string; categoria: string; estado: string; email: string }>({
    cliente: [],
    servicio: "",
    categoria: "",
    estado: "",
    email: "",
  });

  function aplicarFiltros() {
    setFiltros({ cliente: draftCliente, servicio: draftServicio, categoria: draftCategoria, estado: draftEstado, email: draftEmail });
  }
  function limpiarFiltros() {
    setDraftCliente([]);
    setDraftServicio("");
    setDraftCategoria("");
    setDraftEstado("");
    setDraftEmail("");
    setFiltros({ cliente: [], servicio: "", categoria: "", estado: "", email: "" });
  }

  useEffect(() => {
    let activo = true;
    supabase
      // service_id (1 sept 2026) — referencia real al catálogo, para
      // agrupar "Ingresos por servicio" por producto de verdad y no por
      // el texto exacto de la descripción (ver migración 0044). Se trae
      // el nombre ACTUAL del servicio (services.nombre) para el label,
      // en vez del texto guardado en la línea, así una línea vieja sigue
      // agrupando bien aunque el catálogo se haya renombrado después.
      // invoice_id + client_id/email (2 sept 2026) — hacen falta para que
      // los filtros avanzados de Reportes (cliente, email, estado real
      // incluyendo "vencida") puedan cruzar cada línea con su factura.
      .from("invoice_items")
      .select(
        "invoice_id, descripcion, service_id, subtotal_linea, cantidad, precio_unitario, services(nombre, tipo), invoices(numero, estado, fecha_emision, client_id, clients(name, email))"
      )
      .then(({ data }) => {
        if (!activo) return;
        const filas: ItemFacturado[] = (data ?? []).map((it: any) => ({
          facturaId: it.invoice_id as string,
          descripcion: it.descripcion as string,
          serviceId: it.service_id ?? null,
          servicioNombre: it.services?.nombre ?? null,
          servicioTipo: it.services?.tipo ?? null,
          cantidad: Number(it.cantidad ?? 1),
          precioUnitario: Number(it.precio_unitario ?? 0),
          facturaNumero: it.invoices?.numero ?? "",
          subtotal_linea: Number(it.subtotal_linea ?? it.cantidad * it.precio_unitario),
          estado: it.invoices?.estado ?? "borrador",
          fecha_emision: it.invoices?.fecha_emision ?? "",
          clientId: it.invoices?.client_id ?? null,
          clientNombre: it.invoices?.clients?.name ?? "Sin cliente",
          clientEmail: it.invoices?.clients?.email ?? null,
        }));
        setItemsFacturados(filas);
      });
    return () => {
      activo = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const desde = periodo === "rango" ? inicioPeriodo(periodo, rangoDesde) : inicioPeriodo(periodo, "");
  const hasta = finPeriodo(periodo, rangoHasta);

  const clientePorId = useMemo(() => new Map(clients.map((c) => [c.id, c])), [clients]);
  const facturaPorId = useMemo(() => new Map(facturas.map((f) => [f.id, f])), [facturas]);

  const itemsEnRango = useMemo(() => {
    if (!itemsFacturados) return [];
    return itemsFacturados.filter((it) => {
      if (it.estado === "borrador") return false;
      if (it.fecha_emision < desde || it.fecha_emision > hasta) return false;
      if (filtros.cliente.length > 0 && !filtros.cliente.includes(it.clientId ?? "")) return false;
      if (filtros.servicio && it.serviceId !== filtros.servicio) return false;
      if (filtros.categoria && it.servicioTipo !== filtros.categoria) return false;
      if (filtros.email && !(it.clientEmail ?? "").toLowerCase().includes(filtros.email.toLowerCase())) return false;
      if (filtros.estado) {
        const f = facturaPorId.get(it.facturaId);
        if (!f || estadoMostrado(f) !== filtros.estado) return false;
      }
      return true;
    });
  }, [itemsFacturados, desde, hasta, filtros, facturaPorId]);

  // Cuando hay filtro de servicio/categoría, las facturas se restringen a
  // las que tengan al menos una línea que pase ese filtro — así "Resumen" y
  // "Por cliente" no muestran facturas que no tocan el servicio elegido.
  const idsDesdeItems = useMemo(() => {
    if (!filtros.servicio && !filtros.categoria) return null;
    return new Set(itemsEnRango.map((it) => it.facturaId));
  }, [itemsEnRango, filtros.servicio, filtros.categoria]);

  const facturasFiltradas = useMemo(() => {
    return facturas.filter((f) => {
      if (f.estado === "borrador") return false;
      if (f.fecha_emision < desde || f.fecha_emision > hasta) return false;
      if (filtros.cliente.length > 0 && !filtros.cliente.includes(f.client_id ?? "")) return false;
      if (filtros.estado && estadoMostrado(f) !== filtros.estado) return false;
      if (filtros.email) {
        const email = (f.client_id ? clientePorId.get(f.client_id)?.email : null) ?? "";
        if (!email.toLowerCase().includes(filtros.email.toLowerCase())) return false;
      }
      if (idsDesdeItems && !idsDesdeItems.has(f.id)) return false;
      return true;
    });
  }, [facturas, desde, hasta, filtros, idsDesdeItems, clientePorId]);

  // "Facturado" = Ingreso Bruto / Ventas Brutas real (subtotal, ANTES de
  // retención) — no invoices.total, que ya viene neto de retención (ver
  // nota junto a feeProcesamiento). Corrección pedida por Joel (2 sept
  // 2026, con desglose contable): "el reporte de ventas/servicios prestados
  // DEBE reflejar $100,000.00... ni la retención ni las comisiones de ATH
  // reducen tus ventas brutas o lo que facturaste, reducen únicamente tu
  // efectivo recibido en banco". invoices.total sigue siendo correcto para
  // todo lo demás (es lo que el cliente debe pagar/pagó); solo "Facturado"
  // como métrica de ingreso bruto necesitaba usar subtotal.
  const totalFacturado = facturasFiltradas.reduce((s, f) => s + Number(f.subtotal), 0);
  const facturasPagadas = useMemo(() => facturasFiltradas.filter((f) => f.estado === "pagada"), [facturasFiltradas]);
  // Pagos parciales: lo cobrado incluye abonos; lo pendiente es solo el balance.
  const totalCobrado = facturasFiltradas.reduce((s, f) => s + pagadoDe(f), 0);
  const totalPendiente = facturasFiltradas.reduce((s, f) => s + saldoDe(f), 0);
  const tasaCobro = totalFacturado > 0 ? Math.round((totalCobrado / totalFacturado) * 100) : 0;

  const porCliente = useMemo(() => {
    const mapa = new Map<string, { id: string; nombre: string; facturado: number; cobrado: number; count: number }>();
    for (const f of facturasFiltradas) {
      const key = f.client_id ?? "sin-cliente";
      const nombre = f.clients?.name ?? "Sin cliente";
      const actual = mapa.get(key) ?? { id: key, nombre, facturado: 0, cobrado: 0, count: 0 };
      actual.facturado += Number(f.subtotal);
      actual.cobrado += pagadoDe(f);
      actual.count += 1;
      mapa.set(key, actual);
    }
    return [...mapa.values()].sort((a, b) => b.facturado - a.facturado);
  }, [facturasFiltradas]);
  const maxPorCliente = Math.max(1, ...porCliente.map((c) => c.facturado));

  // Retenciones acumuladas (1 sept 2026) — pote visual pedido por Joel:
  // cuando un cliente-negocio retiene (Sección 1062.03), esa plata la
  // deposita ÉL a Hacienda a nombre de Joel, no Joel — así que solo cuenta
  // como "crédito real" cuando la factura ya está pagada (antes de eso la
  // retención todavía no ocurrió). Se agrupa por cliente para que Joel
  // pueda cuadrar cada uno contra lo que SURI le muestre al declarar, y
  // detectar si alguno no ha estado depositando lo que le retiene.
  const porRetencion = useMemo(() => {
    const mapa = new Map<string, { nombre: string; retenido: number; facturado: number; pct: number; count: number }>();
    for (const f of facturasFiltradas) {
      if (f.estado !== "pagada") continue;
      const monto = Number(f.retencion_monto || 0);
      if (monto <= 0) continue;
      const key = f.client_id ?? "sin-cliente";
      const nombre = f.clients?.name ?? "Sin cliente";
      const actual = mapa.get(key) ?? { nombre, retenido: 0, facturado: 0, pct: Number(f.retencion_pct || 0), count: 0 };
      actual.retenido += monto;
      actual.facturado += Number(f.total) + monto;
      actual.count += 1;
      mapa.set(key, actual);
    }
    return [...mapa.values()].sort((a, b) => b.retenido - a.retenido);
  }, [facturasFiltradas]);
  const totalRetenido = porRetencion.reduce((s, c) => s + c.retenido, 0);

  // Gasto de procesamiento de pagos del período (2 sept 2026, pedido de
  // Joel) — mismo cálculo que en FacturasTab, pero acotado a las facturas
  // del período/filtros activos de Reportes, para que cuadre con lo que
  // esté viendo en pantalla al declarar.
  const gastoProcesamientoPeriodo = facturasFiltradas.reduce(
    (s, f) => (f.estado === "pagada" ? s + feeProcesamiento(f, entidadesConAth) : s),
    0
  );

  // Cascada de conciliación (2 sept 2026, pedido de Joel con desglose
  // contable de experto): Facturación Bruta → Retenciones → Recaudado →
  // Comisiones → Depósito neto en banco. A diferencia de "Facturado" de
  // arriba (que incluye TODO el período, pagado o no), esta cascada solo
  // usa las facturas YA PAGADAS — es una conciliación de efectivo real, no
  // una proyección, así que solo tiene sentido sobre lo que de verdad
  // entró. brutoCobrado = subtotal de las pagadas (antes de cualquier
  // descuento); totalRetenido ya viene de porRetencion (solo pagadas);
  // totalCobrado ya es bruto-retención (invoices.total); depositoNeto le
  // resta el fee de procesamiento real.
  const brutoCobrado = facturasPagadas.reduce((s, f) => s + Number(f.subtotal), 0);
  const depositoNetoBanco = totalCobrado - gastoProcesamientoPeriodo;

  // Desglose de IVU estatal/municipal (migración 0124, 1 oct 2026, #782) —
  // son dos pasivos a dos entidades distintas (SURI vs. el municipio). Se
  // suman sobre facturas YA PAGADAS, mismo criterio de "cash real" que el
  // resto de este cuadre — no tiene sentido remesar IVU de una factura que
  // el cliente todavía no ha pagado. ivu_estatal_monto/ivu_municipal_monto
  // vienen null en facturas creadas antes de esta migración; se tratan como
  // 0 (no se puede reconstruir el desglose histórico sin el dato guardado).
  const ivuEstatalPeriodo = facturasPagadas.reduce((s, f) => s + Number(f.ivu_estatal_monto ?? 0), 0);
  const ivuMunicipalPeriodo = facturasPagadas.reduce((s, f) => s + Number(f.ivu_municipal_monto ?? 0), 0);

  const porServicio = useMemo(() => {
    const mapa = new Map<string, { descripcion: string; total: number; count: number; unidades: number }>();
    for (const it of itemsEnRango) {
      // Agrupa por service_id cuando existe (línea real del catálogo) —
      // así "Consulta inicial" y "consulta Inicial" cuentan como el mismo
      // producto. Las líneas libres (sin catálogo) siguen agrupando por
      // su texto exacto, que es lo único que tienen.
      const key = it.serviceId ?? `desc:${it.descripcion}`;
      const nombre = it.servicioNombre ?? it.descripcion;
      const actual = mapa.get(key) ?? { descripcion: nombre, total: 0, count: 0, unidades: 0 };
      actual.total += it.subtotal_linea;
      actual.count += 1;
      // unidades (24 sept 2026) — suma la columna cantidad real, no el
      // número de líneas: si Joel factura "10 CHRA" en una sola línea,
      // esa línea cuenta como 1 línea pero 10 unidades.
      actual.unidades += it.cantidad;
      mapa.set(key, actual);
    }
    return [...mapa.values()].sort((a, b) => b.total - a.total);
  }, [itemsEnRango]);
  const maxPorServicio = Math.max(1, ...porServicio.map((s) => s.total));

  // Ventas por ítem (24 sept 2026) — igual que porServicio pero sin
  // colapsar: cada línea real de factura queda visible dentro de su grupo
  // de servicio, ordenada por fecha, para que Joel pueda ver de dónde
  // sale cada unidad (ej. "53 CHRA" desglosado factura por factura) en vez
  // de solo el total agregado.
  const ventasPorItem = useMemo(() => {
    const mapa = new Map<
      string,
      {
        nombre: string;
        unidades: number;
        total: number;
        filas: {
          facturaId: string;
          facturaNumero: string;
          cliente: string;
          fecha: string;
          precioUnitario: number;
          cantidad: number;
          total: number;
        }[];
      }
    >();
    for (const it of itemsEnRango) {
      const key = it.serviceId ?? `desc:${it.descripcion}`;
      const nombre = it.servicioNombre ?? it.descripcion;
      const actual = mapa.get(key) ?? { nombre, unidades: 0, total: 0, filas: [] };
      actual.unidades += it.cantidad;
      actual.total += it.subtotal_linea;
      actual.filas.push({
        facturaId: it.facturaId,
        facturaNumero: it.facturaNumero,
        cliente: it.clientNombre,
        fecha: it.fecha_emision,
        precioUnitario: it.precioUnitario,
        cantidad: it.cantidad,
        total: it.subtotal_linea,
      });
      mapa.set(key, actual);
    }
    const grupos = [...mapa.values()].sort((a, b) => b.total - a.total);
    for (const g of grupos) g.filas.sort((a, b) => a.fecha.localeCompare(b.fecha));
    return grupos;
  }, [itemsEnRango]);
  const totalesVentasPorItem = useMemo(
    () => ({
      unidades: ventasPorItem.reduce((s, g) => s + g.unidades, 0),
      total: ventasPorItem.reduce((s, g) => s + g.total, 0),
    }),
    [ventasPorItem]
  );

  const porCategoria = useMemo(() => {
    const mapa = new Map<string, { tipo: string; total: number; count: number }>();
    for (const it of itemsEnRango) {
      const key = it.servicioTipo ?? "sin-categoria";
      const actual = mapa.get(key) ?? { tipo: key, total: 0, count: 0 };
      actual.total += it.subtotal_linea;
      actual.count += 1;
      mapa.set(key, actual);
    }
    return [...mapa.values()].sort((a, b) => b.total - a.total);
  }, [itemsEnRango]);
  const maxPorCategoria = Math.max(1, ...porCategoria.map((c) => c.total));

  const porClienteServicio = useMemo(() => {
    const mapa = new Map<string, { cliente: string; servicio: string; total: number; count: number; unidades: number }>();
    for (const it of itemsEnRango) {
      const key = `${it.clientId ?? "sin-cliente"}::${it.serviceId ?? it.descripcion}`;
      const actual = mapa.get(key) ?? { cliente: it.clientNombre, servicio: it.servicioNombre ?? it.descripcion, total: 0, count: 0, unidades: 0 };
      actual.total += it.subtotal_linea;
      actual.count += 1;
      // unidades (24 sept 2026, pedido de Joel) — cuántos ítems de este
      // servicio le ha facturado a este cliente en total (ej. "53 CHRA" a
      // un Dr.), para saber cuántos van y restar contra lo nuevo que haga.
      actual.unidades += it.cantidad;
      mapa.set(key, actual);
    }
    return [...mapa.values()].sort((a, b) => b.total - a.total);
  }, [itemsEnRango]);

  const porMes = useMemo(() => {
    const mapa = new Map<string, { mes: string; facturado: number; cobrado: number }>();
    for (const f of facturasFiltradas) {
      const mes = f.fecha_emision.slice(0, 7);
      const actual = mapa.get(mes) ?? { mes, facturado: 0, cobrado: 0 };
      actual.facturado += Number(f.subtotal);
      mapa.set(mes, actual);
    }
    // "Cobrado" se agrupa por el mes real del pago (fecha_pago), no por el
    // mes de emisión (2 sept 2026, pedido de Joel: una factura emitida el
    // día 1 pero pagada el día 2 del mes siguiente salía "cobrada" en el
    // mes equivocado). Puede caer en un mes que no tenga nada facturado —
    // por eso se crea la fila si hace falta, en vez de asumir que ya existe.
    // Facturas pagadas antes de que existiera fecha_pago no la tienen; para
    // esas se usa fecha_emision como respaldo (mismo comportamiento de antes).
    for (const f of facturasFiltradas) {
      if (f.estado !== "pagada") continue;
      const mesCobro = (f.fecha_pago ?? f.fecha_emision).slice(0, 7);
      const actual = mapa.get(mesCobro) ?? { mes: mesCobro, facturado: 0, cobrado: 0 };
      actual.cobrado += Number(f.total);
      mapa.set(mesCobro, actual);
    }
    return [...mapa.values()].sort((a, b) => a.mes.localeCompare(b.mes));
  }, [facturasFiltradas]);

  const paramsExport = useMemo(() => {
    const p = new URLSearchParams();
    p.set("desde", desde);
    p.set("hasta", hasta);
    for (const id of filtros.cliente) p.append("clienteId", id);
    if (filtros.servicio) p.set("servicioId", filtros.servicio);
    if (filtros.categoria) p.set("categoria", filtros.categoria);
    if (filtros.estado) p.set("estado", filtros.estado);
    if (filtros.email) p.set("email", filtros.email);
    if (entidadId) p.set("entityId", entidadId);
    p.set("vista", vista);
    return p.toString();
  }, [desde, hasta, filtros, entidadId, vista]);
  const excelHref = `/api/facturas/reportes/excel?${paramsExport}`;
  const pdfHref = `/api/facturas/reportes/pdf?${paramsExport}`;

  return (
    <>
      {/* Botones + lo que se despliega viven dentro de UN mismo contenedor
          con borde/fondo teal, para que "Rango" se vea visualmente pegado a
          las fechas que abren debajo (pedido de Joel, 2 sept 2026:
          "delimitar con color lo que abre abajo"). La flechita marca cuál
          botón es el que tiene algo desplegable. */}
      <div className="mb-3 rounded-xl border border-teal/30 bg-teal/[.05] p-2">
        <div className="flex gap-1.5">
          {PERIODOS.map((p) => (
            <button
              key={p.value}
              onClick={() => {
                if (periodo === p.value) {
                  setPanelAbierto((a) => !a);
                } else {
                  setPeriodo(p.value);
                  setPanelAbierto(true);
                }
              }}
              className="flex flex-1 items-center justify-center gap-1 rounded-lg px-2 py-2 text-xs font-medium"
              style={
                periodo === p.value
                  ? { background: "#1D9E75", color: "#fff" }
                  : { background: "var(--card)", color: "var(--muted)", border: "1px solid var(--border)" }
              }
            >
              {p.label}
              {p.value === "rango" && (
                <i
                  className="ti ti-chevron-down"
                  style={{ fontSize: 12, transform: periodo === p.value && panelAbierto ? "rotate(180deg)" : "none", transition: "transform .15s" }}
                />
              )}
            </button>
          ))}
        </div>

        {periodo === "rango" && panelAbierto && (
          <div className="mt-2 flex gap-1.5 border-t border-teal/20 pt-2">
            <input type="date" className="vc-input flex-1" value={rangoDesde} onChange={(e) => setRangoDesde(e.target.value)} />
            <input type="date" className="vc-input flex-1" value={rangoHasta} onChange={(e) => setRangoHasta(e.target.value)} />
          </div>
        )}
      </div>

      <div className="vc-card mb-3">
        <p className="mb-2.5 text-xs uppercase tracking-wide text-muted">Filtrar por</p>
        <div className="grid grid-cols-2 gap-2">
          <div className="col-span-2">
            <Field label="Cliente (puedes elegir varios)">
              <ComboMultiple
                items={clients}
                valoresId={draftCliente}
                onCambiar={setDraftCliente}
                etiqueta={(c) => c.name}
                placeholder="Todos los clientes — buscar para agregar..."
              />
            </Field>
          </div>
          <Field label="Servicio">
            <ComboBuscable
              items={servicios}
              valorId={draftServicio}
              onSeleccionar={setDraftServicio}
              etiqueta={(s) => s.nombre}
              etiquetaTodos="Todos los servicios"
              placeholder="Buscar servicio..."
            />
          </Field>
          <Field label="Categoría">
            <select className="vc-input" style={{ fontSize: 12 }} value={draftCategoria} onChange={(e) => setDraftCategoria(e.target.value)}>
              <option value="">Todas las categorías</option>
              {TIPOS_SERVICIO.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Estado">
            <select className="vc-input" style={{ fontSize: 12 }} value={draftEstado} onChange={(e) => setDraftEstado(e.target.value)}>
              <option value="">Todos los estados</option>
              {ESTADOS_REPORTE.map((e) => (
                <option key={e.value} value={e.value}>
                  {e.label}
                </option>
              ))}
            </select>
          </Field>
          <div className="col-span-2">
            <Field label="Email cliente">
              <input
                className="vc-input"
                style={{ fontSize: 12 }}
                placeholder="Buscar por email..."
                value={draftEmail}
                onChange={(e) => setDraftEmail(e.target.value)}
              />
            </Field>
          </div>
          <div className="col-span-2">
            <Field label="Vista del reporte">
              <select className="vc-input" style={{ fontSize: 12 }} value={vista} onChange={(e) => setVista(e.target.value as VistaReporte)}>
                {VISTAS.map((v) => (
                  <option key={v.value} value={v.value}>
                    {v.label}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        </div>
        <div className="mt-2.5 flex gap-2">
          <button className="vc-btn-primary flex-1" onClick={aplicarFiltros}>
            <i className="ti ti-search" /> Aplicar filtros
          </button>
          <button
            className="flex-shrink-0 rounded-lg border border-border px-3 text-xs text-muted hover:opacity-80"
            style={{ width: "auto" }}
            onClick={limpiarFiltros}
          >
            Limpiar
          </button>
          <a
            href={pdfHref}
            target="_blank"
            rel="noreferrer"
            className="flex flex-shrink-0 items-center gap-1 rounded-lg border border-teal px-3 text-xs font-medium text-teal hover:opacity-80"
          >
            <i className="ti ti-file-text" /> PDF
          </a>
          <a
            href={excelHref}
            className="flex flex-shrink-0 items-center gap-1 rounded-lg border border-teal px-3 text-xs font-medium text-teal hover:opacity-80"
          >
            <i className="ti ti-download" /> Excel
          </a>
        </div>
      </div>

      <SeccionColapsable titulo="Resumen">
        <FilaResumen label="Facturado" valor={formatMoney(totalFacturado)} />
        <FilaResumen label="Cobrado" valor={formatMoney(totalCobrado)} tono="g" />
        <FilaResumen label="Pendiente" valor={formatMoney(totalPendiente)} tono="a" />
        <FilaResumen label="Tasa de cobro" valor={`${tasaCobro}%`} tono="g" fuerte />
      </SeccionColapsable>

      {vista === "cliente" && (
        <SeccionColapsable titulo="Por cliente">
          {porCliente.length === 0 && <p className="text-xs text-muted">No hay datos para estos filtros.</p>}
          {porCliente.map((c) => (
            <div key={c.id} className="border-b border-border py-2.5 text-sm last:border-0">
              <div className="flex items-center justify-between">
                <span className="truncate font-medium">{c.nombre}</span>
                <span className="flex-shrink-0 font-medium text-teal">{formatMoney(c.facturado)}</span>
              </div>
              <p className="text-xs text-muted">
                {c.count} factura{c.count === 1 ? "" : "s"} · {formatMoney(c.cobrado)} cobrado
              </p>
              <BarraProgreso pct={(c.facturado / maxPorCliente) * 100} color="#1D9E75" />
            </div>
          ))}
        </SeccionColapsable>
      )}

      {vista === "servicio" && (
        <SeccionColapsable titulo="Por servicio">
          {itemsFacturados === null && <p className="text-xs text-muted">Cargando...</p>}
          {itemsFacturados !== null && porServicio.length === 0 && <p className="text-xs text-muted">No hay datos para estos filtros.</p>}
          {porServicio.map((s) => (
            <div key={s.descripcion} className="border-b border-border py-2.5 text-sm last:border-0">
              <div className="flex items-center justify-between">
                <span className="truncate font-medium">{s.descripcion}</span>
                <span className="flex-shrink-0 font-medium">{formatMoney(s.total)}</span>
              </div>
              <p className="text-xs text-muted">
                {s.unidades} unidad{s.unidades === 1 ? "" : "es"} · {s.count} línea{s.count === 1 ? "" : "s"}
              </p>
              <BarraProgreso pct={(s.total / maxPorServicio) * 100} color="#1D9E75" />
            </div>
          ))}
        </SeccionColapsable>
      )}

      {vista === "itemSales" && (
        <SeccionColapsable titulo="Ventas por ítem">
          {itemsFacturados === null && <p className="text-xs text-muted">Cargando...</p>}
          {itemsFacturados !== null && ventasPorItem.length === 0 && (
            <p className="text-xs text-muted">No hay datos para estos filtros.</p>
          )}
          {ventasPorItem.length > 0 && (
            <div className="mb-3 flex items-center justify-between rounded-lg bg-teal/[.06] px-3 py-2.5 text-sm">
              <span className="text-muted">
                Total unidades: <span className="font-medium text-text">{totalesVentasPorItem.unidades}</span>
              </span>
              <span className="font-medium text-teal">{formatMoney(totalesVentasPorItem.total)}</span>
            </div>
          )}
          {ventasPorItem.map((g, gi) => (
            <div key={gi} className="mb-3 last:mb-0">
              <div className="flex items-center justify-between border-b border-border pb-1.5">
                <span className="text-sm font-medium">{g.nombre}</span>
                <span className="text-xs text-muted">
                  {g.unidades} unidad{g.unidades === 1 ? "" : "es"} · {formatMoney(g.total)}
                </span>
              </div>
              {g.filas.map((f, fi) => (
                <Link
                  key={fi}
                  href={`${basePath}/${f.facturaId}`}
                  className="flex items-center justify-between gap-2 border-b border-border py-1.5 text-xs last:border-b-0 hover:bg-bg"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-text">{f.cliente}</p>
                    <p className="text-[11px] text-muted">
                      {f.facturaNumero ? `#${f.facturaNumero}` : "Sin #"} · {f.fecha}
                    </p>
                  </div>
                  <div className="flex-shrink-0 text-right text-muted">
                    <p>
                      {f.cantidad} × {formatMoney(f.precioUnitario)}
                    </p>
                    <p className="font-medium text-text">{formatMoney(f.total)}</p>
                  </div>
                </Link>
              ))}
            </div>
          ))}
        </SeccionColapsable>
      )}

      {vista === "categoria" && (
        <SeccionColapsable titulo="Por categoría">
          {itemsFacturados === null && <p className="text-xs text-muted">Cargando...</p>}
          {itemsFacturados !== null && porCategoria.length === 0 && <p className="text-xs text-muted">No hay datos para estos filtros.</p>}
          {porCategoria.map((c) => (
            <div key={c.tipo} className="border-b border-border py-2.5 text-sm last:border-0">
              <div className="flex items-center justify-between">
                <span className="truncate font-medium">{c.tipo === "sin-categoria" ? "Sin categoría" : labelTipo(c.tipo)}</span>
                <span className="flex-shrink-0 font-medium">{formatMoney(c.total)}</span>
              </div>
              <p className="text-xs text-muted">
                {c.count} línea{c.count === 1 ? "" : "s"}
              </p>
              <BarraProgreso pct={(c.total / maxPorCategoria) * 100} color="#1D9E75" />
            </div>
          ))}
        </SeccionColapsable>
      )}

      {vista === "clienteServicio" && (
        <SeccionColapsable titulo="Cliente + servicio">
          {itemsFacturados === null && <p className="text-xs text-muted">Cargando...</p>}
          {itemsFacturados !== null && porClienteServicio.length === 0 && (
            <p className="text-xs text-muted">No hay datos para estos filtros.</p>
          )}
          {porClienteServicio.map((r, i) => (
            <div key={i} className="flex items-center justify-between border-b border-border py-2.5 text-sm last:border-0">
              <div className="min-w-0 flex-1">
                <p className="truncate">{r.cliente}</p>
                <p className="truncate text-xs text-muted">
                  {r.servicio} · {r.unidades} unidad{r.unidades === 1 ? "" : "es"}
                </p>
              </div>
              <span className="flex-shrink-0 font-medium">{formatMoney(r.total)}</span>
            </div>
          ))}
        </SeccionColapsable>
      )}

      {vista === "retenciones" && (
        <SeccionColapsable titulo="Retenciones SURI" accionDerecha={<span className="text-sm font-medium text-teal">{formatMoney(totalRetenido)}</span>}>
          <p className="mb-2 text-xs text-muted">
            Lo que tus clientes te retuvieron y depositaron a Hacienda a tu nombre — cuadra esto contra lo que SURI te muestre al
            declarar, factura por factura.
          </p>
          {porRetencion.length === 0 && <p className="text-xs text-muted">No hay retenciones en este período.</p>}
          {porRetencion.map((c) => (
            <div key={c.nombre} className="flex items-center justify-between border-b border-border py-2.5 text-sm last:border-0">
              <div className="min-w-0 flex-1">
                <p className="truncate">{c.nombre}</p>
                <p className="truncate text-xs text-muted">
                  {c.count} factura{c.count === 1 ? "" : "s"} pagada{c.count === 1 ? "" : "s"} · {c.pct}% retenido sobre{" "}
                  {formatMoney(c.facturado)}
                </p>
              </div>
              <span className="flex-shrink-0 font-medium text-amb">{formatMoney(c.retenido)}</span>
            </div>
          ))}
        </SeccionColapsable>
      )}

      {vista === "flujo" && (
        <SeccionColapsable titulo="Flujo de cobro">
          {porMes.length === 0 && <p className="text-xs text-muted">No hay datos para estos filtros.</p>}
          {porMes.map((m) => (
            <div key={m.mes} className="border-b border-border py-2.5 text-sm last:border-0">
              <div className="flex items-center justify-between">
                <span className="truncate font-medium capitalize">{mesLabel(m.mes)}</span>
                <span className="flex-shrink-0 font-medium">{formatMoney(m.facturado)}</span>
              </div>
              <p className="text-xs text-muted">{formatMoney(m.cobrado)} cobrado</p>
              <BarraProgreso pct={m.facturado > 0 ? (m.cobrado / m.facturado) * 100 : 0} color="#1D9E75" />
            </div>
          ))}
        </SeccionColapsable>
      )}

      {/* Cuadre de recaudo (2 sept 2026, pedido de Joel con desglose contable
          de experto): Facturación Bruta → Retenciones → Recaudado →
          Comisiones → Depósito neto, calcado del asiento contable real.
          "Facturado" arriba en Resumen cubre TODO el período (pagado o no);
          esta cascada es solo sobre lo YA COBRADO, para que cuadre contra lo
          que de verdad entró al banco. */}
      {facturasPagadas.length > 0 && (
        <div className="mb-3 rounded-2xl border border-border bg-card p-4">
          <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">Cuadre de recaudo (facturas cobradas)</p>
          <FilaResumen label="Facturación bruta cobrada" valor={formatMoney(brutoCobrado)} />
          {totalRetenido > 0 && <FilaResumen label="Retenciones en la fuente" valor={`-${formatMoney(totalRetenido)}`} tono="a" />}
          <FilaResumen label="Recaudado (neto de retención)" valor={formatMoney(totalCobrado)} />
          {gastoProcesamientoPeriodo > 0 && (
            <FilaResumen label="Comisiones de pasarela (ATH/Stripe)" valor={`-${formatMoney(gastoProcesamientoPeriodo)}`} tono="a" />
          )}
          <FilaResumen label="Depósito neto en banco" valor={formatMoney(depositoNetoBanco)} tono="g" fuerte />
        </div>
      )}

      {/* Pasivo de IVU estatal/municipal (migración 0124, 1 oct 2026, #782)
          — son dos remesas distintas, a dos destinatarios distintos, cada
          una con su propio proceso. Antes el IVU de las facturas se perdía
          en el total combinado de la factura, sin mostrarse como pasivo
          separado en ningún reporte. */}
      {(ivuEstatalPeriodo > 0 || ivuMunicipalPeriodo > 0) && (
        <div className="mb-3 rounded-2xl border border-border bg-card p-4">
          <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">IVU cobrado — pendiente de remesar</p>
          <FilaResumen label="Estatal (10.5%, a Hacienda vía SURI)" valor={formatMoney(ivuEstatalPeriodo)} tono="a" />
          <FilaResumen
            label={`Municipal (1%, a ${municipio ? municipio : "tu municipio"})`}
            valor={formatMoney(ivuMunicipalPeriodo)}
            tono="a"
          />
          <p className="mt-1.5 text-[11px] text-muted">
            Son dos remesas distintas, a dos sitios distintos — no se pagan juntas.
          </p>
        </div>
      )}

      <div className="mb-3 rounded-2xl p-4" style={{ background: "#1D9E75" }}>
        <p className="text-[11px]" style={{ color: "rgba(255,255,255,.75)" }}>
          Créditos en Hacienda (retenciones acumuladas)
        </p>
        <p className="mt-1 text-2xl font-medium text-white">{formatMoney(totalRetenido)}</p>
        <p className="mt-1 text-[11px]" style={{ color: "rgba(255,255,255,.75)" }}>
          Lo que tus clientes retuvieron y depositaron a Hacienda a tu nombre en este período.
        </p>
      </div>

      {gastoProcesamientoPeriodo > 0 && (
        <div className="mb-3 rounded-2xl border border-border bg-card p-4">
          <p className="text-[11px] text-muted">Gasto procesamiento de pagos (deducible)</p>
          <p className="mt-1 text-2xl font-medium text-red">-{formatMoney(gastoProcesamientoPeriodo)}</p>
          <p className="mt-1 text-[11px] text-muted">
            Lo que se fue en fees de ATH Móvil Business y Stripe sobre las facturas pagadas de este período.
          </p>
        </div>
      )}

      {/* Resumen ejecutivo para Planilla/Hacienda (2 sept 2026) — lo que va
          en cada línea de la planilla de contribuciones: el ingreso bruto
          real facturado (subtotal, TODO el período — no solo lo cobrado,
          porque el ingreso se reporta cuando se factura/devenga, no cuando
          se cobra), el gasto deducible de comisiones, y el crédito
          contributivo acumulado por retenciones. */}
      <div className="mb-3 rounded-2xl border border-border bg-card p-4">
        <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">Resumen ejecutivo para planilla</p>
        <FilaResumen label="Ingreso reportable (planilla)" valor={formatMoney(totalFacturado)} fuerte />
        {gastoProcesamientoPeriodo > 0 && (
          <FilaResumen label="Gasto deducible (merchant fees)" valor={formatMoney(gastoProcesamientoPeriodo)} tono="a" />
        )}
        {totalRetenido > 0 && <FilaResumen label="Crédito contributivo acumulado (SURI)" valor={formatMoney(totalRetenido)} tono="g" />}
        <p className="mt-2 text-[11px] text-muted">
          Tus clientes le van a informar a Hacienda cuánto te pagaron y retuvieron en las Informativas 480.6SP/480.6A — este ingreso
          reportable debe cuadrar con eso. No sustituye asesoría de tu CPA.
        </p>
      </div>

      <div className="flex gap-2">
        <a href={pdfHref} target="_blank" rel="noreferrer" className="vc-btn-primary flex-1 text-center">
          <i className="ti ti-file-text" /> Exportar PDF
        </a>
        <a
          href={excelHref}
          className="flex-1 rounded-lg border-[1.5px] border-muted bg-card py-2.5 text-center text-xs font-medium text-muted hover:opacity-80"
        >
          Exportar Excel
        </a>
      </div>
    </>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="mb-1 block text-[11px] text-muted">{label}</label>
      {children}
    </div>
  );
}
