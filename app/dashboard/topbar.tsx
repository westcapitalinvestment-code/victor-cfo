"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
// Barra superior compartida de todo el dashboard — calcada de la
// .topbar de VICTOR — Dashboard Core.html: logo + nombre + badge de plan,
// banner central para invitar al contable (gratis, para cualquier plan —
// es un loop de referidos, no un upsell de Pro), toggle día/noche
// funcional, campana, y debajo los tabs de contexto Personal/Negocio/Resumen.
// "Negocio" (selector de entidad, 1 sept 2026) solo aparece si el usuario es
// Pro y ya tiene al menos una business_entity — deja elegir cuál entidad
// queda activa (o "vista global") vía cookie, ver lib/entidad-activa.ts.
// Se monta una sola vez desde app/dashboard/layout.tsx.

const THEME_KEY = "victor_theme";

function isDarkNow(): boolean {
  if (typeof document === "undefined") return false;
  return document.documentElement.classList.contains("dark");
}

function ThemeToggle() {
  const [dark, setDark] = useState(false);

  useEffect(() => {
    setDark(isDarkNow());
  }, []);

  function toggle() {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle("dark", next);
    window.localStorage.setItem(THEME_KEY, next ? "dark" : "light");
  }

  return (
    <button type="button" onClick={toggle} className="vc-tw" title="Modo día/noche" aria-label="Cambiar modo día/noche">
      <i className="ti ti-sun" style={{ fontSize: 12, color: "var(--muted)" }} />
      <span className="vc-tt">
        <span className={`vc-tk ${dark ? "on" : ""}`} />
      </span>
      <i className="ti ti-moon" style={{ fontSize: 12, color: "var(--muted)" }} />
    </button>
  );
}

// Engranaje de la cuenta (28 oct 2026, pedido de Joel): atajos a lo personal
// de la cuenta + salir, para que nadie se pierda buscando cómo cerrar sesión.
// Los atajos llevan a secciones de /dashboard/config (ver los id="..." ahí).
function GearMenu() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const router = useRouter();

  useEffect(() => {
    function fuera(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", fuera);
    return () => document.removeEventListener("mousedown", fuera);
  }, []);

  async function salir() {
    setOpen(false);
    await createClient().auth.signOut();
    router.push("/login");
    router.refresh();
  }

  const items = [
    { icon: "ti-user", label: "Cuenta", href: "/dashboard/config#cuenta" },
    { icon: "ti-lifebuoy", label: "Soporte", href: "/dashboard/config#soporte" },
    { icon: "ti-clock-pause", label: "Inactividad", href: "/dashboard/config#inactividad" },
    { icon: "ti-credit-card", label: "Gestionar plan", href: "/dashboard/config#plan" },
  ];

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex h-8 w-8 items-center justify-center rounded-full border border-border"
        title="Mi cuenta"
        aria-label="Mi cuenta"
        aria-expanded={open}
      >
        <i className="ti ti-settings" style={{ fontSize: 16, color: "var(--muted)" }} />
      </button>
      {open && (
        <div
          className="absolute right-0 top-10 z-50 w-48 overflow-hidden rounded-xl border border-border py-1 text-sm shadow-lg"
          style={{ background: "var(--card, var(--bg, #fff))" }}
        >
          {items.map((it) => (
            <Link
              key={it.label}
              href={it.href}
              onClick={() => setOpen(false)}
              className="flex items-center gap-2.5 px-3 py-2 text-text no-underline hover:opacity-70"
            >
              <i className={`ti ${it.icon}`} style={{ fontSize: 15, color: "var(--muted)" }} />
              {it.label}
            </Link>
          ))}
          <div className="my-1 border-t border-border" />
          <button type="button" onClick={salir} className="flex w-full items-center gap-2.5 px-3 py-2 text-left hover:opacity-70" style={{ color: "#C0392B" }}>
            <i className="ti ti-logout" style={{ fontSize: 15 }} />
            Salir
          </button>
        </div>
      )}
    </div>
  );
}

// Evento simple para "abrir el chat de VICTOR" desde cualquier parte de la
// UI sin tener que subir el estado `open` (que vive local en victor-chat.tsx)
// hasta un ancestro común — victor-chat.tsx escucha este evento y hace
// setOpen(true). Mismo patrón liviano que ya usa badge-updater.tsx con
// visibilitychange, sin necesidad de un state manager nuevo.
const EVENTO_ABRIR_VICTOR = "victor:abrir";

type EntidadNegocio = { id: string; name: string };

export default function Topbar({
  fullName,
  plan,
  entidadesNegocio = [],
  entidadActivaId = null,
  vistaGlobalNegocio = false,
  firmaNombre = null,
  firmaLogoUrl = null,
  conTrading = false,
  enPrueba = false,
}: {
  fullName: string | null;
  plan: string | null;
  entidadesNegocio?: EntidadNegocio[];
  entidadActivaId?: string | null;
  vistaGlobalNegocio?: boolean;
  // Nombre del contador/firma que trajo a este cliente (6 oct 2026, pedido de
  // Joel): en vez de "Invita a tu contable" se muestra quién es su contador.
  firmaNombre?: string | null;
  // Logo que subió la firma desde su Portal CPA (si no hay, se usan iniciales).
  firmaLogoUrl?: string | null;
  // Etiqueta clara del plan (2 dic 2026, Joel): "Core + Trading" y "· Prueba".
  conTrading?: boolean;
  enPrueba?: boolean;
}) {
  const iniciales = (firmaNombre ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("");
  const esPro = plan === "pro" || plan === "proplus";
  // Badge de plan (30 agosto 2026, reportado por Joel): antes esto solo
  // distinguía Pro de "todo lo demás" (mostraba "Core" incluso para un
  // usuario en plan gratis, que nunca pagó nada) — con el plan gratis ya
  // real, hace falta un tercer estado.
  const esGratis = plan === "gratis";
  const nombreCorto = (fullName || "").split(" ")[0];
  const pathname = usePathname();
  const router = useRouter();
  // 7 sept 2026, pedido de Joel: "cuando voy a la parte de facturas, pagos
  // y equipo el tab se queda en personal y nunca debe estar en personal pq
  // eso forma parte de negocio y entidades" — Pagos y Equipo son módulos
  // EXCLUSIVAMENTE de negocio (igual que Facturación/Clientes/Entidades)
  // pero faltaban en esta lista, así que el tab "Personal" se quedaba
  // marcado "on" mientras el usuario estaba en Pagos o Equipo. Admin
  // (gestión de Admin/Secretaria) también es exclusivamente de negocio.
  const enNegocio =
    pathname.startsWith("/dashboard/negocio") ||
    pathname.startsWith("/dashboard/facturacion") ||
    pathname.startsWith("/dashboard/clientes") ||
    pathname.startsWith("/dashboard/entidades") ||
    pathname.startsWith("/dashboard/pagos") ||
    pathname.startsWith("/dashboard/equipo") ||
    pathname.startsWith("/dashboard/admin");

  const [openNegocio, setOpenNegocio] = useState(false);
  const [cambiando, setCambiando] = useState(false);
  const negocioRef = useRef<HTMLDivElement>(null);
  // Confirmación ANTES de crear una entidad adicional (19 sept 2026, pedido
  // de Joel: "preferiria que primero el usuario configurara lo del pago y
  // luego ir a crear la empresa" — antes "+ Añadir entidad" llevaba directo
  // al formulario de crear, y el cargo de $24.99/mes se sincronizaba con
  // Stripe DESPUÉS de guardar, sin que el usuario viera ningún aviso del
  // cobro (ver entidad-form.tsx guardar() → /api/stripe/addon-entidades/
  // sincronizar). No hace falta pedir tarjeta nueva — ya está en el archivo
  // por la suscripción Pro — pero sí debe quedar claro el cobro ANTES de
  // entrar al formulario, no después de ya haber llenado todo.
  const [confirmarAddEntidad, setConfirmarAddEntidad] = useState(false);

  useEffect(() => {
    function onClickFuera(e: MouseEvent) {
      if (negocioRef.current && !negocioRef.current.contains(e.target as Node)) setOpenNegocio(false);
    }
    document.addEventListener("mousedown", onClickFuera);
    return () => document.removeEventListener("mousedown", onClickFuera);
  }, []);

  const entidadActiva = entidadesNegocio.find((e) => e.id === entidadActivaId);
  const etiquetaNegocio = vistaGlobalNegocio ? "Vista global" : entidadActiva?.name || "Negocio";

  async function seleccionarEntidad(valor: string) {
    setCambiando(true);
    try {
      await fetch("/api/entidades/activa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entidadId: valor }),
      });
    } catch {
      // Si falla el guardado de la cookie no pasa nada grave — el usuario
      // simplemente sigue viendo la entidad que estaba activa antes.
    }
    setOpenNegocio(false);
    setCambiando(false);
    router.push("/dashboard/negocio");
    router.refresh();
  }

  // El "pill" de VICTOR en el topbar ERA solo decorativo (un puntito verde
  // fijo). Decisión de Joel (28 agosto 2026): en vez de agregar una
  // campanita de notificaciones tradicional (que todas las apps tienen),
  // este pill se convierte en el centro de notificaciones real — el punto
  // cambia de verde fijo a ámbar pulsante cuando hay algo pendiente
  // (gastos sin categorizar o documentos por vencer, mismo cálculo que ya
  // usa el badge de la PWA en /api/badge-count), y tocarlo abre el chat de
  // VICTOR directo — porque a diferencia de otras apps, aquí las alertas
  // las da VICTOR conversando, no una lista muda.
  const [pendientes, setPendientes] = useState(0);

  useEffect(() => {
    let activo = true;
    function revisarPendientes() {
      fetch("/api/badge-count")
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (activo && data) setPendientes(Number(data.count) || 0);
        })
        .catch(() => {
          // Silencioso — el indicador es un "nice to have", nunca debe
          // tumbar el topbar si falla el fetch.
        });
    }
    revisarPendientes();
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") revisarPendientes();
    });
    return () => {
      activo = false;
    };
  }, []);

  // Campanita SOLO del plan gratis (22 oct 2026): avisa cuántas alertas
  // inteligentes hay y lleva a la tarjeta de alertas del Inicio.
  const [alertasN, setAlertasN] = useState(0);
  useEffect(() => {
    if (!esGratis) return;
    const w = window as unknown as { __vcAlertas?: number };
    setAlertasN(w.__vcAlertas ?? 0);
    function alEvento(e: Event) {
      setAlertasN(Number((e as CustomEvent<number>).detail) || 0);
    }
    window.addEventListener("vc-alertas-count", alEvento);
    return () => window.removeEventListener("vc-alertas-count", alEvento);
  }, [esGratis]);

  function irAAlertas() {
    if (pathname === "/dashboard") {
      document.getElementById("alertas-inteligentes")?.scrollIntoView({ behavior: "smooth", block: "start" });
    } else {
      router.push("/dashboard#alertas-inteligentes");
    }
  }

  function abrirVictor() {
    window.dispatchEvent(new Event(EVENTO_ABRIR_VICTOR));
  }

  return (
    <div className="vc-topbar-wrap">
      <div className="vc-topbar">
        <div className="vc-topbar-top">
          <div className="vc-topbar-logo flex items-center gap-2.5">
            <img src="/victor-avatar.png" alt="VICTOR" className="h-9 w-9 flex-shrink-0 rounded-full object-cover" style={{ background: "#fff" }} />
            <div>
              <div className="flex items-center gap-1.5">
                <span className="vc-logo-name">VICTOR</span>
                <span className={`vc-plan-badge ${esPro ? "pro" : esGratis ? "gratis" : ""}`}>
                  {plan === "proplus" ? "Business" : esPro ? "Pro" : esGratis ? "Free" : conTrading ? "Core + Trading" : "Core"}
                  {enPrueba && !esGratis ? " · Prueba" : ""}
                </span>
              </div>
              {nombreCorto && <div className="text-[11px] text-muted">{nombreCorto}</div>}
            </div>
          </div>

          <div className="vc-topbar-icons flex items-center gap-2">
            <button
              type="button"
              className="vc-victor-pill"
              onClick={abrirVictor}
              title={pendientes > 0 ? `VICTOR tiene ${pendientes} cosa(s) pendiente(s) para ti` : "Hablar con VICTOR"}
              aria-label="Abrir VICTOR"
            >
              <span className="text-xs font-medium">VICTOR</span>
              <span className={`vc-victor-dot ${pendientes > 0 ? "alerta" : ""}`} />
            </button>
            {esGratis && (
              <button
                type="button"
                onClick={irAAlertas}
                className="relative flex h-8 w-8 items-center justify-center rounded-full border border-border"
                title={alertasN > 0 ? `Tienes ${alertasN} alerta(s)` : "Alertas"}
                aria-label="Ver alertas"
              >
                <i className="ti ti-bell" style={{ fontSize: 16, color: "var(--muted)" }} />
                {alertasN > 0 && (
                  <span
                    className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 text-[10px] font-bold text-white"
                    style={{ background: "#D97706" }}
                  >
                    {alertasN}
                  </span>
                )}
              </button>
            )}
            <ThemeToggle />
            <GearMenu />
          </div>
        </div>

        {/* Invitar al contable — REACTIVADO (1 oct 2026, pedido de Joel): se
            había escondido el 10 de septiembre porque el Portal CPA no tenía
            suficiente que ofrecer. Desde entonces se construyó el Estado de
            Resultados (ahora con su propia pestaña "Resultados" dentro del
            Portal CPA, ver app/cpa/[entityId]/cpa-tabs.tsx) más todo lo de la
            sesión con el Gem CPA (propinas, IVU estatal/municipal, SC2916,
            Relevo por contratista, alerta CBA, desglose de POS) — ya hay
            contenido real que un contador puede usar, así que se reactiva. */}
        {firmaNombre ? (
          <Link href="/dashboard/config" className="vc-invite-banner">
            {firmaLogoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={firmaLogoUrl}
                alt={firmaNombre}
                style={{ width: 22, height: 22, borderRadius: 4, objectFit: "contain", background: "#fff" }}
              />
            ) : (
              <span
                aria-hidden
                style={{
                  width: 22,
                  height: 22,
                  borderRadius: "50%",
                  background: "#1D9E75",
                  color: "#fff",
                  fontSize: 10,
                  fontWeight: 700,
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                {iniciales || "C"}
              </span>
            )}
            <span>
              <span className="vc-invite-title">{firmaNombre}</span>
              <span className="vc-invite-sub">Tu contador · plan incluido</span>
            </span>
          </Link>
        ) : (
          <Link href="/dashboard/invitar-contable" className="vc-invite-banner">
            <i className="ti ti-user-plus" style={{ fontSize: 15 }} />
            <span>
              <span className="vc-invite-title">Invita a tu contable</span>
              <span className="vc-invite-sub">Acceso gratis · sin costo adicional</span>
            </span>
          </Link>
        )}
      </div>

      {/* Tabs de contexto — Personal está disponible en Core. Negocio
          (selector de entidad) solo aparece si el usuario es Pro. El tab
          "Resumen" (consolidado Personal+Negocio) se quitó a propósito (5
          sept 2026, decisión de Joel): sumar ingreso/gasto de Personal y
          Negocio en un solo número contradice la separación que el resto
          del producto enseña activamente (draw vs. salario, Chart of
          Accounts aparte) — el ingreso bruto del negocio no es "tuyo"
          hasta que te lo retiras, así que un total mezclado podía ser
          hasta engañoso. Cada Home (Personal y cada entidad) tiene ahora
          su propia tarjeta desplegable de resumen, sin mezclar cifras. */}
      <div className="vc-ctxbar">
        <div className="vc-ctxwrap">
          <Link href="/dashboard" className={`vc-ctxtab ${!enNegocio ? "on" : ""}`}>
            Personal
          </Link>

          {esPro && entidadesNegocio.length === 0 && (
            <Link href="/dashboard/entidades/nueva" className={`vc-ctxtab ${enNegocio ? "on" : ""}`}>
              Crea tu negocio
            </Link>
          )}

          {esPro && entidadesNegocio.length > 0 && (
            <div ref={negocioRef} className={`vc-ctxtab-negocio-wrap ${enNegocio ? "on" : ""}`}>
              <Link
                href="/dashboard/negocio"
                className="vc-ctxtab-negocio-label"
                onClick={() => setOpenNegocio(false)}
                title={etiquetaNegocio}
              >
                {etiquetaNegocio}
              </Link>
              <button
                type="button"
                className="vc-ctxtab-negocio-chevron"
                onClick={() => setOpenNegocio((v) => !v)}
                aria-label="Cambiar entidad de negocio"
              >
                <i className="ti ti-chevron-down" style={{ fontSize: 12 }} />
              </button>

              {openNegocio && (
                <div className="vc-negocio-menu">
                  {!vistaGlobalNegocio && entidadActivaId && (
                    <Link
                      href={`/dashboard/entidades/${entidadActivaId}/editar`}
                      className="vc-negocio-item"
                      style={{ color: "var(--muted)" }}
                      onClick={() => setOpenNegocio(false)}
                    >
                      <i className="ti ti-settings" style={{ fontSize: 13 }} />
                      Editar {etiquetaNegocio}
                    </Link>
                  )}
                  {entidadesNegocio.map((ent) => (
                    <button
                      key={ent.id}
                      type="button"
                      disabled={cambiando}
                      className={`vc-negocio-item ${!vistaGlobalNegocio && ent.id === entidadActivaId ? "activo" : ""}`}
                      onClick={() => seleccionarEntidad(ent.id)}
                    >
                      <span className="vc-negocio-dot" />
                      {ent.name}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="vc-negocio-item vc-negocio-add"
                    onClick={() => {
                      setOpenNegocio(false);
                      setConfirmarAddEntidad(true);
                    }}
                  >
                    + Añadir entidad — $24.99/mes
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {confirmarAddEntidad && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center"
          onClick={() => setConfirmarAddEntidad(false)}
        >
          <div
            className="vc-card w-full max-w-sm rounded-b-none text-center sm:rounded-b-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <i className="ti ti-building-store mb-2 text-2xl" style={{ color: "#1D9E75" }} />
            <p className="mb-1 text-sm font-semibold">¿Añadir otra entidad de negocio?</p>
            <p className="mb-3 text-sm text-muted">
              Tu primera entidad va incluida en tu plan Pro. Esta sería una entidad adicional — se añade un cargo de{" "}
              <span className="font-medium text-text">$24.99/mes</span> a tu suscripción actual, usando la misma
              tarjeta con la que ya pagas Pro (no hace falta que la vuelvas a poner).
            </p>
            <button
              className="vc-btn-primary mb-2"
              onClick={() => {
                setConfirmarAddEntidad(false);
                router.push("/dashboard/entidades/nueva");
              }}
            >
              Sí, continuar y crear la entidad
            </button>
            <button className="vc-btn-back" onClick={() => setConfirmarAddEntidad(false)}>
              Cancelar
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
