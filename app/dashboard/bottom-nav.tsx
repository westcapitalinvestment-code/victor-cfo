"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

// Nav persistente — calcada de VICTOR — Dashboard Core.html. Las pestañas
// de negocio (Cobros/Facturas/Equipo/Admin/Técnico) se ven SIEMPRE, para
// todos los planes — el gating pasa dentro de cada página (ProPaywall si
// el usuario no es Pro/Pro+). La idea de Joel: que VICTOR pueda guiar a
// cualquier usuario hacia el upgrade en el momento que detecte actividad
// de negocio, en vez de esconder la sección por completo.
const TABS_PERSONAL = [
  { href: "/dashboard", label: "Inicio", icon: "ti-home" },
  { href: "/dashboard/metas", label: "Metas", icon: "ti-target" },
  { href: "/dashboard/mi-plan", label: "Mi plan", icon: "ti-map-2" },
  { href: "/dashboard/documentos", label: "Documentos", icon: "ti-file-text" },
  { href: "/dashboard/gastos", label: "Transacciones", icon: "ti-chart-bar" },
  { href: "/dashboard/cuentas", label: "Cuentas", icon: "ti-credit-card" },
];

// Mismos 5 íconos pero apuntando a las versiones de negocio (1 sept 2026) —
// se usan en vez de TABS_PERSONAL cuando ya estás navegando dentro de
// /dashboard/negocio/..., para que Inicio/Gastos/Metas/Documentos/Cuentas se
// queden en el contexto de la entidad activa en vez de regresarte a
// Personal. La entidad misma vive en la cookie (lib/entidad-activa.ts), no
// en la URL, así que estos hrefs no cambian por entidad.
const TABS_NEGOCIO_INICIO = [
  { href: "/dashboard/negocio", label: "Inicio", icon: "ti-home" },
  { href: "/dashboard/negocio/metas", label: "Metas", icon: "ti-target" },
  { href: "/dashboard/negocio/documentos", label: "Documentos", icon: "ti-file-text" },
  { href: "/dashboard/negocio/gastos", label: "Transacciones", icon: "ti-chart-bar" },
  { href: "/dashboard/negocio/cuentas", label: "Cuentas", icon: "ti-credit-card" },
];

// Orden y nombres calcados de VICTOR Pro — Producto Completo_FINAL.html
// (30-31 agosto 2026, corrección de Joel): "Cobros" no es un ícono propio
// del nav — vive DENTRO del portal de Facturación como pestaña. El segundo
// ícono de negocio es "Pagos" (pagarle a contratistas/técnicos con
// retención 480.6) — pantalla nueva y distinta, todavía sin construir.
// "Técnico" se quitó del nav (1 sept 2026, pedido de Joel: en su mockup
// solo hay un ícono "Equipo" — Técnico era un placeholder duplicado de la
// misma idea, /dashboard/tecnico sigue existiendo pero ya no se enlaza).
const TABS_NEGOCIO = [
  { href: "/dashboard/facturacion", label: "Facturas", icon: "ti-file-invoice" },
  // Reportes (4 nov 2026): Estado de Resultados / Self-employment. Antes esa
  // página no tenía ícono propio y el nav no marcaba dónde estabas.
  { href: "/dashboard/negocio/estado-resultados", label: "Reportes", icon: "ti-report-money" },
  { href: "/dashboard/pagos", label: "Pagos", icon: "ti-cash" },
  // Nómina (19 oct 2026, pedido de Joel): addon aparte al lado de Pagos.
  { href: "/dashboard/nomina", label: "Nómina", icon: "ti-receipt-2" },
  { href: "/dashboard/admin", label: "Admin", icon: "ti-user-cog" },
  { href: "/dashboard/equipo", label: "Equipo", icon: "ti-users" },
  // Estadísticas (3 nov 2026, pedido de Joel): justo antes de Config.
  { href: "/dashboard/estadisticas", label: "Estadísticas", icon: "ti-chart-line" },
];

const TAB_CONFIG = { href: "/dashboard/config", label: "Config", icon: "ti-settings" };

// Solo para Joel (esFounder(email) en el layout) — el Dashboard de
// Operaciones (MRR, churn, gasto de IA de TODOS los usuarios) vivía en
// /dashboard/admin, chocando con el tab de negocio "Admin" que ahora es el
// módulo real de Admin/Secretaria. Se mudó a su propio ícono aquí, oculto
// para cualquiera que no sea el founder (2 sept 2026, pedido de Joel).
const TAB_CFO = { href: "/dashboard/cfo", label: "CFO", icon: "ti-crown" };
// Brújula Económica (27 dic 2026): solo el founder mientras la prueba.
const TAB_BRUJULA = { href: "/dashboard/brujula", label: "Brújula", icon: "ti-compass" };
// Ventas (13 oct 2026, pedido de Joel): vendedores, socios y contables. Solo
// founder, penúltimo tab (justo antes de CFO).
const TAB_VENTAS = { href: "/dashboard/ventas", label: "Ventas", icon: "ti-briefcase" };
// Trading: en Core + Trading, Pro y Business, visible si el usuario lo activó
// en Configuración (19 nov 2026). El founder siempre lo ve.
const TAB_TRADING = { href: "/dashboard/trading", label: "Trading", icon: "ti-chart-candle" };

function NavLink({ tab, active }: { tab: { href: string; label: string; icon: string }; active: boolean }) {
  return (
    <Link href={tab.href} className={`vc-nb ${active ? "vc-nb-on" : ""}`} aria-current={active ? "page" : undefined}>
      <i className={`ti ${tab.icon} ${active ? "on" : ""}`} />
      <span className={`vc-nl ${active ? "on" : ""}`}>{tab.label}</span>
    </Link>
  );
}

export default function BottomNav({ esFounder = false, mostrarTrading = false, tieneNegocio = true }: { esFounder?: boolean; mostrarTrading?: boolean; tieneNegocio?: boolean }) {
  const pathname = usePathname();
  // "/dashboard" y "/dashboard/negocio" son los dos "Inicio" (Personal y de
  // negocio) — necesitan comparación exacta, si no "/dashboard/negocio"
  // quedaría marcado "on" en CUALQUIER subpágina de negocio (Gastos, Metas,
  // etc.), porque todas empiezan con ese mismo prefijo.
  const isActive = (href: string) =>
    href === "/dashboard" || href === "/dashboard/negocio" ? pathname === href : pathname.startsWith(href);

  // /dashboard/facturacion, /dashboard/pagos, /dashboard/equipo,
  // /dashboard/clientes, /dashboard/entidades y /dashboard/admin también
  // son "negocio" (exclusivamente — nunca aplican a Personal), pero no
  // cuelgan de /dashboard/negocio. 7 sept 2026, bug reportado por Joel:
  // esta comprobación solo miraba /dashboard/negocio, así que en Facturas,
  // Pagos o Equipo el primer grupo de íconos (Inicio/Transacciones/Metas/
  // Documentos/Cuentas) se quedaba mostrando las versiones de PERSONAL — el
  // usuario tocaba "Inicio" desde Pagos y caía en el Home Personal en vez
  // del de Negocio.
  // 2 dic 2026 (glitch reportado por Joel): un usuario SIN entidades de
  // negocio que tocaba Facturas/Pagos/etc. quedaba con Inicio/Cuentas
  // apuntando a /dashboard/negocio/* ("Elige una entidad…", "Crear mi
  // negocio"). Sin negocio, el primer grupo siempre es Personal.
  const enNegocio =
    tieneNegocio && (
    pathname.startsWith("/dashboard/negocio") ||
    pathname.startsWith("/dashboard/facturacion") ||
    pathname.startsWith("/dashboard/clientes") ||
    pathname.startsWith("/dashboard/entidades") ||
    pathname.startsWith("/dashboard/pagos") ||
    pathname.startsWith("/dashboard/nomina") ||
    pathname.startsWith("/dashboard/equipo") ||
    pathname.startsWith("/dashboard/estadisticas") ||
    pathname.startsWith("/dashboard/admin"));
  const tabsPrimerGrupo = enNegocio ? TABS_NEGOCIO_INICIO : TABS_PERSONAL;

  return (
    <div className="vc-bnav">
      <div className="vc-bnav-scroll">
        {tabsPrimerGrupo.map((tab) => (
          <NavLink key={tab.href} tab={tab} active={isActive(tab.href)} />
        ))}
        <div style={{ width: 2, background: "#1D9E75", margin: "4px 6px", opacity: 0.7, borderRadius: 2, flexShrink: 0 }} />
        {TABS_NEGOCIO.map((tab) => (
          <NavLink key={tab.href} tab={tab} active={isActive(tab.href)} />
        ))}
        {(esFounder || mostrarTrading) && <NavLink tab={TAB_TRADING} active={isActive(TAB_TRADING.href)} />}
        <NavLink tab={TAB_CONFIG} active={isActive(TAB_CONFIG.href)} />
        {esFounder && <NavLink tab={TAB_VENTAS}active={isActive(TAB_VENTAS.href)} />}
        {esFounder && <NavLink tab={TAB_BRUJULA} active={isActive(TAB_BRUJULA.href)} />}
        {esFounder && <NavLink tab={TAB_CFO} active={isActive(TAB_CFO.href)} />}
      </div>
    </div>
  );
}
