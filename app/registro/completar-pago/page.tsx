"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { esPlanValido, esCicloValido, type PlanId, type Ciclo } from "@/lib/stripe";
import { borrarCookieTradingCliente, leerCookieTradingCliente, marcarCookieTradingCliente, PRECIO_CORE_TRADING } from "@/lib/trading-plan";

// Página de respaldo del gate de pago. Un usuario cae aquí en 3 casos:
// (1) el checkout automático de /registro falló (ej. Price ID mal
// configurado) y lo mandamos aquí para que reintente; (2) canceló el
// Stripe Checkout desde el paso de pago (cancel_url apunta acá); (3) tiene
// sesión pero plan_status = 'incomplete' o 'cancelled' y el middleware lo
// interceptó al intentar entrar a /dashboard (ej. confirmó el correo días
// después y nunca había pagado, o se le canceló la suscripción).
//
// A diferencia de /registro, aquí el usuario YA tiene sesión de Supabase
// (si no la tuviera, el middleware ya lo hubiera mandado a /login antes de
// llegar a /dashboard) — así que el botón puede llamar al checkout directo.
// disponible: false → Enterprise (proplus) sigue bloqueado — no es
// autoservicio, es el nivel que Joel vende a mano por fuera. Core y Pro ya
// tienen sus Price ID reales en Stripe (Pro destapado el 3 sept 2026), así
// que ambos son comprables aquí (mismo criterio que app/landing-pricing.tsx
// y app/dashboard/pro-paywall.tsx).
// 22 oct 2026 (Joel: "salen las 3 opciones incluyendo la vieja, ni el plan
// Business sale"): "proplus" ya se llama Business y es autoservicio desde el
// 3 oct (mismo checkout que /registro), así que aquí también está disponible.
// Los precios son los mismos que muestra /registro.
const PLANES: { id: PlanId; nombre: string; precioMensual: string; precioAnual: string; disponible: boolean }[] = [
  { id: "core", nombre: "VICTOR Core", precioMensual: "$14.99/mes", precioAnual: "$164/año", disponible: true },
  { id: "pro", nombre: "VICTOR Pro", precioMensual: "$49.99/mes", precioAnual: "$549/año", disponible: true },
  { id: "proplus", nombre: "VICTOR Business", precioMensual: "$99.99/mes", precioAnual: "$1,099/año", disponible: true },
];

function CompletarPagoForm() {
  const searchParams = useSearchParams();
  const router = useRouter();

  const planQuery = searchParams.get("plan");
  const cicloQuery = searchParams.get("ciclo");
  // Registro simple (24 nov 2026, Joel: "sin mucha fricción"): si viene de la
  // prueba gratis (auto=1 desde /auth/callback, o prueba_simple en los
  // metadatos de quien confirmó su correo), la prueba arranca sola — sin
  // escoger plan ni tocar "Continuar al pago". Si cancela en Stripe vuelve con
  // ?plan= (sin auto) y ve la pantalla normal, así que no hay bucle.
  const [auto, setAuto] = useState(searchParams.get("auto") === "1");
  // "Activar" desde VICTOR, el aviso de Inicio o el correo (1 dic 2026): abre el
  // pago de Stripe de una vez, sin tocar otro botón. Se cobra desde hoy.
  const [pagarYa, setPagarYa] = useState(searchParams.get("pagar") === "1");

  // Si alguien llega con ?plan=proplus (Enterprise, no autoservicio), lo
  // dejamos en Core en vez de "seleccionado" en un plan que el botón de
  // pagar no puede procesar. Core y Pro sí pasan directo.
  const planInicial = esPlanValido(planQuery) && PLANES.find((p) => p.id === planQuery)?.disponible ? planQuery : "core";
  const [plan, setPlan] = useState<PlanId>(planInicial);
  const [ciclo, setCiclo] = useState<Ciclo>(esCicloValido(cicloQuery) ? cicloQuery : "mensual");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Core + Trading (19 nov 2026): si llegó desde /trading, Core se muestra con Trading.
  const [esTrading, setEsTrading] = useState(false);
  useEffect(() => {
    // Desde el aviso de fin de prueba (plan Gratis, 1 dic 2026): ?trading=1 o 0.
    const t = searchParams.get("trading");
    if (t === "1") marcarCookieTradingCliente();
    if (t === "0") borrarCookieTradingCliente();
    setEsTrading(leerCookieTradingCliente());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Prueba vencida (28 nov 2026, Joel): si lo cancelado fue su prueba de 7 días,
  // se le dice claro que terminó (sin cobro), y se le preselecciona el plan que
  // le conviene según lo que usó (lib/plan-recomendado).
  const [rec, setRec] = useState<{ plan: PlanId; trading: boolean; razon: string; pruebaVencida: boolean; enGratis?: boolean } | null>(null);
  useEffect(() => {
    if (auto) return;
    fetch("/api/plan-recomendado")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!j || !esPlanValido(j.plan)) return;
        setRec(j);
        if (!esPlanValido(planQuery)) setPlan(j.plan);
        if (j.trading && j.plan === "core" && searchParams.get("trading") !== "0") {
          marcarCookieTradingCliente();
          setEsTrading(true);
        }
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto]);
  const planes = PLANES.map((p) =>
    p.id === "core" && esTrading
      ? { ...p, nombre: "VICTOR Core + Trading", precioMensual: `$${PRECIO_CORE_TRADING.mensual}/mes`, precioAnual: `$${PRECIO_CORE_TRADING.anual}/año` }
      : p
  );

  // Si la persona escogió un plan al registrarse con email pero tuvo que
  // confirmar el correo primero, el plan quedó guardado en los metadatos del
  // usuario (plan_elegido/ciclo_elegido, ver app/registro/page.tsx). Se usa
  // para preseleccionarlo, salvo que la URL ya traiga ?plan= / ?ciclo=.
  useEffect(() => {
    if (esPlanValido(planQuery) && esCicloValido(cicloQuery)) return;
    createClient()
      .auth.getUser()
      .then(({ data }) => {
        const meta = data.user?.user_metadata as { plan_elegido?: string; ciclo_elegido?: string; prueba_simple?: string } | undefined;
        if (!planQuery && meta?.prueba_simple === "true") setAuto(true);
        if (!esPlanValido(planQuery) && esPlanValido(meta?.plan_elegido ?? null)) setPlan(meta!.plan_elegido as PlanId);
        if (!esCicloValido(cicloQuery) && esCicloValido(meta?.ciclo_elegido ?? null)) setCiclo(meta!.ciclo_elegido as Ciclo);
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (pagarYa && !auto) pagar(plan);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (auto) pagar(plan);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto]);

  async function pagar(planElegido: PlanId = plan) {
    setLoading(true);
    setError(null);

    const res = await fetch("/api/stripe/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        plan: planElegido,
        ciclo,
        // auto = arrancar la prueba; cualquier otro clic aquí es "quiero pagar".
        pagar: !auto,
        trading: planElegido === "core" && leerCookieTradingCliente(),
        returnTo: auto ? "/onboarding" : "/dashboard",
        cancelTo: "/registro/completar-pago",
      }),
    });
    const json = await res.json().catch(() => null);

    if (res.ok && json?.url) {
      window.location.href = json.url;
      return;
    }

    setLoading(false);
    setAuto(false);
    setPagarYa(false);
    setError(json?.error || "No se pudo iniciar el pago. Intenta de nuevo en un momento.");
  }

  if (auto) {
    return (
      <div className="flex min-h-screen items-center justify-center px-6">
        <div className="w-full max-w-sm text-center">
          <img src="/victor-avatar.png" alt="VICTOR" className="mx-auto mb-4 h-12 w-12 rounded-full object-cover" style={{ background: "#fff" }} />
          <p className="text-base font-medium text-text">Preparando tu prueba de 7 días…</p>
          <p className="mt-1 text-sm text-muted">Sin tarjeta. En un momento entras.</p>
        </div>
      </div>
    );
  }

  if (pagarYa) {
    return (
      <div className="flex min-h-screen items-center justify-center px-6">
        <div className="w-full max-w-sm text-center">
          <img src="/victor-avatar.png" alt="VICTOR" className="mx-auto mb-4 h-12 w-12 rounded-full object-cover" style={{ background: "#fff" }} />
          <p className="text-base font-medium text-text">Abriendo el pago seguro…</p>
          <p className="mt-1 text-sm text-muted">Te llevamos a Stripe para activar tu plan.</p>
        </div>
      </div>
    );
  }

  async function cerrarSesion() {
    router.push("/login");
  }

  return (
    <div className="flex min-h-screen items-center justify-center px-6">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex items-center justify-center gap-2">
          <img src="/victor-avatar.png" alt="VICTOR" className="h-9 w-9 rounded-full object-cover" style={{ background: "#fff" }} />
          <span className="text-lg font-medium">VICTOR</span>
        </div>

        <div className="vc-card flex flex-col gap-3">
          {rec?.pruebaVencida ? (
            <>
              <h1 className="mb-1 text-base font-medium">Tu prueba de 7 días terminó</h1>
              <p className="mb-1 text-sm text-muted">
                {rec.enGratis
                  ? "No se te cobró nada. Sigues en el plan Gratis; activa tu plan para volver a tener el chat con VICTOR y tu banco conectado."
                  : "No se te cobró nada y tus datos siguen aquí. Para seguir con VICTOR, activa tu plan."}
              </p>
            </>
          ) : (
            <>
              <h1 className="mb-1 text-base font-medium">Completa tu pago para entrar</h1>
              <p className="mb-1 text-sm text-muted">
                Tu cuenta ya existe — solo falta activar tu plan para desbloquear el dashboard.
              </p>
            </>
          )}
          {rec && (
            <p className="rounded-lg border border-teal bg-teal/[.06] px-3 py-2 text-sm text-text">
              <b>Te recomendamos {planes.find((p) => p.id === rec.plan)?.nombre ?? "VICTOR"}.</b> {rec.razon}
            </p>
          )}

          <div className="flex flex-col gap-2">
            {planes.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => p.disponible && setPlan(p.id)}
                disabled={!p.disponible}
                className={`rounded-lg border p-3 text-left text-sm ${
                  !p.disponible
                    ? "cursor-not-allowed border-border opacity-50"
                    : plan === p.id
                      ? "border-teal bg-teal/[.06]"
                      : "border-border"
                }`}
              >
                <p className="font-medium text-text">
                  {p.nombre} {!p.disponible && <span className="text-sm text-muted">(Próximamente)</span>}
                  {rec?.plan === p.id && <span className="ml-1 rounded-full bg-teal/15 px-2 py-0.5 text-xs text-teal">Recomendado</span>}
                </p>
                <p className="text-sm text-muted">{ciclo === "mensual" ? p.precioMensual : p.precioAnual}</p>
              </button>
            ))}
          </div>

          <div className="flex gap-2 text-sm">
            <button
              type="button"
              onClick={() => setCiclo("mensual")}
              className={`flex-1 rounded-lg border p-2 ${ciclo === "mensual" ? "border-teal text-teal" : "border-border text-muted"}`}
            >
              Mensual
            </button>
            <button
              type="button"
              onClick={() => setCiclo("anual")}
              className={`flex-1 rounded-lg border p-2 ${ciclo === "anual" ? "border-teal text-teal" : "border-border text-muted"}`}
            >
              Anual (1 mes gratis)
            </button>
          </div>

          {error && <p className="text-sm text-red">{error}</p>}

          <button type="button" onClick={() => pagar()} className="vc-btn-primary mt-2" disabled={loading}>
            {loading ? "Conectando con Stripe..." : rec?.pruebaVencida ? `Activar ${planes.find((p) => p.id === plan)?.nombre ?? "mi plan"}` : "Continuar al pago"}
          </button>
          {rec?.enGratis ? (
            <button type="button" onClick={() => router.push("/dashboard")} className="text-center text-sm text-muted">
              Seguir en el plan Gratis
            </button>
          ) : (
            <button type="button" onClick={cerrarSesion} className="text-center text-sm text-muted">
              Prefiero salir por ahora
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export default function CompletarPagoPage() {
  return (
    <Suspense fallback={null}>
      <CompletarPagoForm />
    </Suspense>
  );
}
