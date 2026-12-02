"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { marcarEmbudo } from "@/lib/embudo";
import { createClient } from "@/lib/supabase/client";
import { esCicloValido, type Ciclo } from "@/lib/stripe";
import { fbqTrack } from "@/lib/fbpixel";
import { borrarCookieTradingCliente, leerCookieTradingCliente, marcarCookieTradingCliente, PRECIO_CORE_TRADING } from "@/lib/trading-plan";

// Registro real — esto es lo que faltaba para que el landing page
// (victorcfo.com) pueda mandar gente nueva a crear cuenta de verdad.
// supabase.auth.signUp() dispara el trigger 0002 (handle_new_user), que
// crea las filas en users/user_profiles con plan='core' y, desde la
// migración 0025, plan_status='incomplete' (antes 'trialing' — daba acceso
// gratis de una vez, sin cobrar nada, porque el checkout no existía).
//
// Con Stripe ya conectado (23 agosto 2026): si el signUp deja sesión
// activa de una vez (confirmación de email desactivada), se manda al
// usuario DIRECTO a pagar en Stripe Checkout — /onboarding queda para
// DESPUÉS de pagar (es el success_url del checkout). Si el proyecto tiene
// confirmación de email activada, no hay sesión todavía; en ese caso no se
// puede llamar al checkout (necesita sesión), así que el usuario confirma
// su correo, entra, y el middleware lo manda a /registro/completar-pago
// (donde puede elegir plan otra vez) la primera vez que toque /dashboard.
//
// Referidos + plan gratis (30 agosto 2026, migración 0031): esta pantalla
// ahora sirve DOS caminos, decididos por Joel — (1) alguien pagando de una
// vez (precio normal, con 30 días gratis si vino con un link ?ref=<uuid> de
// otro usuario), o (2) "Empezar gratis (limitada)" sin pasar por Stripe
// para nada — acceso completo a Documentos/Metas/Citas/CSV, pero sin conectar
// banco ni hablar con VICTOR hasta que suba de plan.
//
// Rediseño de 3 tarjetas (26 sept 2026, pedido de Joel viendo el registro
// simplificado del 25 sept: "hay que cambiar, poner lo que sí hace gratis
// y lo que todo queda automático con Core y Pro, además todos estaban con
// 'Comienza Gratis' — si una persona quiere comenzar en Core o Pro no le
// da la oportunidad de comprar"). El registro del 25 sept resolvió la
// fricción del anuncio (escoger plan+ciclo+términos antes de poder tocar
// un botón) pero se pasó al otro extremo: escondía la opción de pagar
// detrás de un toggle colapsado, y el panel izquierdo listaba cosas como
// "Banco conectado" y "VICTOR 24/7" como si el plan gratis las incluyera,
// cuando son justo lo que el gratis NO trae (mismo principio de honestidad
// de siempre — nunca implicar que algo pasa automático cuando el usuario
// tiene que hacerlo él mismo). Ahora las 3 opciones (Gratis/Core/Pro) se
// muestran lado a lado, cada una con su propio botón de "un clic" — sigue
// siendo tan fácil de usar como el 25 sept (nadie tiene que llenar un
// formulario largo para empezar), pero ahora SÍ es obvio que pagar es una
// opción real desde el primer segundo, no algo escondido.
const PRECIOS_REGISTRO = {
  core: {
    mensual: { normal: "14.99", sufijo: "/mes" },
    anual: { normal: "164", sufijo: "/año" },
  },
  pro: {
    mensual: { normal: "49.99", sufijo: "/mes" },
    anual: { normal: "549", sufijo: "/año" },
  },
  // Business (3 oct 2026, pedido de Joel: "encontre un hueco en la
  // Landing, no tiene Business" — faltaba la 4ta tarjeta aquí en /registro,
  // aunque el plan ya existe en Stripe (lib/stripe.ts, PlanId "proplus") y
  // en la landing (app/landing-pricing.tsx). "1,099" lleva coma a
  // propósito — datosPrecio() le quita la coma antes de parseFloat, así
  // que el cálculo de ahorro% no se rompe.
  proplus: {
    mensual: { normal: "99.99", sufijo: "/mes" },
    anual: { normal: "1,099", sufijo: "/año" },
  },
} as const;

// Validación básica de forma de UUID — solo para decidir qué precio
// MOSTRAR en pantalla. La validación real (que ese uuid sea de verdad un
// usuario existente) vive en el trigger de Postgres (migración 0031); si
// alguien llega con un ?ref= inventado, el trigger lo descarta en
// silencio y el checkout cobra el precio normal, sin romper nada.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Programa de Socios (migración 0070, 5 sept 2026): código corto legible
// (ej. "ANA7F3K"), no un uuid — lo comparte un CPA/influencer aprobado, no
// otro usuario. A diferencia de ?ref=, esto NO cambia el precio ni da mes
// gratis (esa es la recompensa del programa peer-to-peer); solo conecta al
// nuevo usuario con el socio para que el trigger valide el código y, si
// está aprobado, registre la comisión en efectivo cuando pague de verdad
// (ver handle_new_user en 0070 y el webhook, case "invoice.paid"). Forma
// suelta a propósito — la validación real (código existe Y está
// 'aprobado') vive en el trigger de Postgres.
const SOCIO_CODIGO_RE = /^[A-Z0-9]{4,20}$/i;

type PlanPago = "core" | "pro" | "proplus";

// Checkbox de términos repetido dentro de CADA tarjeta (26 sept 2026, pedido
// de Joel) — antes vivía una sola vez arriba de las 3 tarjetas y "casi no se
// veía", así que nadie entendía por qué los botones quedaban apagados hasta
// marcarlo. Con borde/fondo propio por tarjeta, es imposible no verlo.
function TerminosCheckbox({
  aceptaTerminos,
  setAceptaTerminos,
}: {
  aceptaTerminos: boolean;
  setAceptaTerminos: (v: boolean) => void;
}) {
  return (
    <label className="mb-2 flex items-start gap-2 rounded-lg border border-border bg-bg px-2.5 py-2 text-left text-[0.7rem] leading-snug text-text">
      <input
        type="checkbox"
        checked={aceptaTerminos}
        onChange={(e) => setAceptaTerminos(e.target.checked)}
        className="mt-0.5 h-4 w-4 shrink-0 accent-teal"
      />
      <span>
        Acepto la{" "}
        <Link href="/privacidad" target="_blank" className="font-medium text-teal underline">
          Política de Privacidad
        </Link>{" "}
        y los{" "}
        <Link href="/terminos" target="_blank" className="font-medium text-teal underline">
          Términos de Servicio
        </Link>
        .
      </span>
    </label>
  );
}

function RegistroForm() {
  const router = useRouter();
  const supabase = createClient();
  const searchParams = useSearchParams();

  const planQuery = searchParams.get("plan");
  const cicloQuery = searchParams.get("ciclo");
  const refQuery = searchParams.get("ref");
  const socioQuery = searchParams.get("socio");
  // Si alguien llega con ?plan=pro o ?plan=proplus, esa es la tarjeta que se
  // destaca — pero las 4 siempre están visibles y activas, nunca se esconde
  // ninguna. "business" se acepta como alias de "proplus" (3 oct 2026): el
  // CTA de Business en la landing, app/landing-pricing.tsx línea ~203, manda
  // ?plan=business — "business" no es un PlanId real en lib/stripe.ts (ahí
  // el identificador interno sigue siendo "proplus"), así que antes ese link
  // no resaltaba nada; con el alias aquí, si el checkout real algún día
  // también acepta "business" no hay que tocar esto de nuevo.
  const planDestacado: PlanPago =
    planQuery === "pro" ? "pro" : planQuery === "proplus" || planQuery === "business" ? "proplus" : "core";
  const cicloInicial: Ciclo = esCicloValido(cicloQuery) ? cicloQuery : "mensual";
  const refId = refQuery && UUID_RE.test(refQuery) ? refQuery : null;
  const socioCodigo = socioQuery && SOCIO_CODIGO_RE.test(socioQuery) ? socioQuery.toUpperCase() : null;
  // Mes gratis para los dos programas (5 sept 2026, extendido al Programa de
  // Socios — ver esReferido en app/api/stripe/checkout/route.ts, que es
  // quien de verdad activa el trial de 30 días; esto solo decide qué
  // mensaje MOSTRAR en pantalla).
  const esReferido = !!refId || !!socioCodigo;
  // Registro simple (24 nov 2026, Joel: "entra gratis, utilízalo y en 7 días
  // VICTOR te recomienda el plan que te conviene… sin mucha fricción"). Una
  // sola tarjeta, sin escoger plan: la prueba corre en Pro (ver checkout) y al
  // final VICTOR recomienda Core/Pro/Business. Las 4 tarjetas siguen en
  // ?planes=1 y para Trading y referidos (que tienen su propia oferta).
  const verPlanes = searchParams.get("planes") === "1";

  // Toggle Mensual/Anual compartido por las tarjetas de Core y Pro (10 sept
  // 2026, pedido de Joel tras comparar con Luna Money).
  const [ciclo, setCiclo] = useState<Ciclo>(cicloInicial);

  // Core + Trading (19 nov 2026): llega desde /trading (cookie) o con ?trading=1.
  // La tarjeta de Core pasa a mostrar Core + Trading; el checkout lee la misma cookie.
  const [esTrading, setEsTrading] = useState(false);
  // Hasta leer la cookie de Trading no se sabe si va el registro simple o el
  // de Trading — se espera para no mostrar uno y saltar al otro.
  const [cookieLeida, setCookieLeida] = useState(false);
  useEffect(() => {
    if (searchParams.get("trading") === "1") marcarCookieTradingCliente();
    if (searchParams.get("trading") === "0") borrarCookieTradingCliente();
    const t = leerCookieTradingCliente();
    setEsTrading(t);
    setCookieLeida(true);
    if (t) marcarEmbudo("vista_registro_trading");
    else marcarEmbudo("vista_registro");
  }, [searchParams]);

  function datosPrecio(planId: PlanPago) {
    const precios =
      planId === "core" && esTrading
        ? {
            mensual: { normal: PRECIO_CORE_TRADING.mensual, sufijo: "/mes" },
            anual: { normal: PRECIO_CORE_TRADING.anual, sufijo: "/año" },
          }
        : PRECIOS_REGISTRO[planId];
    const precioMostrar = precios[ciclo].normal;
    const sufijo = precios[ciclo].sufijo;
    // .replace(/,/g, "") — el anual de Business se guarda como "1,099" (con
    // coma, para mostrarlo así) pero parseFloat("1,099") da 1, no 1099. Sin
    // el replace, el % de ahorro y el "/mes" del anual salían mal.
    const mensualNum = parseFloat(precios.mensual.normal.replace(/,/g, ""));
    const anualNum = parseFloat(precios.anual.normal.replace(/,/g, ""));
    const anualPorMes = (anualNum / 12).toFixed(2);
    const ahorroPct = Math.round((1 - anualNum / (mensualNum * 12)) * 100);
    return { precioMostrar, sufijo, anualPorMes, ahorroPct };
  }

  function finePrint(planId: PlanPago) {
    const { precioMostrar, sufijo } = datosPrecio(planId);
    const nombre = planId === "pro" ? "Pro" : planId === "proplus" ? "Business" : esTrading ? "Core + Trading" : "Core";
    return esReferido
      ? `Tu primer mes de ${nombre} es gratis, luego $${precioMostrar}${sufijo}. Cancela cuando quieras.`
      : planId === "core" && esTrading
        ? `Pruébalo 7 días sin tarjeta. Si te gusta, luego $${precioMostrar}${sufijo}. Cancela cuando quieras.`
        : planId === "core"
          ? // La prueba tiene acceso Pro (24 nov 2026); se cobra Core solo si lo activa.
            `Prueba 7 días con todo Pro, sin tarjeta. Si te gusta, luego $${precioMostrar}${sufijo}. Cancela cuando quieras.`
          : `Pruébalo 7 días sin tarjeta. Si te gusta, luego $${precioMostrar}${sufijo}. Cancela cuando quieras.`;
  }

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  // "¿Te presentó un vendedor de VICTOR?" (13 oct 2026, migración 0150) —
  // campos opcionales para que el vendedor que presentó la app reciba crédito
  // aunque el cliente no haya entrado por su link: el teléfono se cruza con
  // los prospectos que el vendedor registró (por si usas otro email), y el
  // código cubre a quien no vino con ?socio= en la URL.
  const [telefono, setTelefono] = useState("");
  const [codigoManual, setCodigoManual] = useState("");
  const codigoManualValido = SOCIO_CODIGO_RE.test(codigoManual.trim()) ? codigoManual.trim().toUpperCase() : null;
  const socioEfectivo = socioCodigo ?? codigoManualValido;
  const telefonoDigitos = telefono.replace(/\D/g, "");
  const telefonoValido = telefonoDigitos.length === 10 || (telefonoDigitos.length === 11 && telefonoDigitos.startsWith("1"));
  // Términos aceptados POR TARJETA (22 oct 2026, Joel: "cuando selecciono los
  // términos para aceptar se encienden todos"). Antes las 4 tarjetas
  // compartían un solo estado, así que marcar una marcaba todas. Clave:
  // "gratis" | "core" | "pro" | "proplus" (el flujo de email usa la de la
  // tarjeta desde la que se abrió).
  const [terminos, setTerminos] = useState<Record<string, boolean>>({});
  const setTerminosDe = (clave: string) => (v: boolean) => setTerminos((prev) => ({ ...prev, [clave]: v }));
  const [loading, setLoading] = useState(false);
  const [accionEnCurso, setAccionEnCurso] = useState<"pago" | "gratis" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revisaCorreo, setRevisaCorreo] = useState(false);
  const [oauthEnCurso, setOauthEnCurso] = useState<"google" | "apple" | null>(null);
  // Email/contraseña como tarjeta colapsada (11 sept 2026, pedido de Joel).
  // Ahora se abre desde CUALQUIERA de las 3 tarjetas — emailFlujo recuerda
  // cuál escogió antes de abrir el formulario, para que el submit sepa si
  // debe crear la cuenta gratis o mandar a pagar, y con qué plan.
  const [mostrarEmailForm, setMostrarEmailForm] = useState(false);
  const [emailFlujo, setEmailFlujo] = useState<{ gratis: boolean; plan: PlanPago }>({
    gratis: true,
    plan: planDestacado,
  });

  const claveEmail = emailFlujo.gratis ? "gratis" : emailFlujo.plan;

  function abrirEmailForm(gratis: boolean, plan: PlanPago) {
    setError(null);
    setEmailFlujo({ gratis, plan });
    setMostrarEmailForm(true);
  }

  // Login/registro con Google y Apple (10 sept 2026, pedido de Joel tras
  // comparar con Luna Money). A diferencia de signUp(), signInWithOAuth()
  // no acepta options.data (los metadatos del usuario los define el
  // proveedor) — así que el plan/ciclo/ref/socio/gratis elegidos aquí
  // viajan como query params en el redirectTo y se aplican en
  // app/auth/callback/route.ts (ver migración 0083).
  async function continuarConOAuth(provider: "google" | "apple", esGratis: boolean, planEscogido: PlanPago) {
    setError(null);
    setOauthEnCurso(provider);

    const params = new URLSearchParams({ plan: planEscogido, ciclo });
    if (refId) params.set("ref", refId);
    if (socioEfectivo) params.set("socio", socioEfectivo);
    if (esGratis) params.set("gratis", "true");
    // 30 nov 2026: antes excluía Trading (!esTrading) y quien entraba por la
    // pantalla "Pruébalo 7 días" de /trading caía en completar-pago con precios
    // y "Continuar al pago" en vez de arrancar la prueba sola — así se fue el
    // primer registro de trading por Google. Ahora Trading arranca igual.
    if (!esGratis && !verPlanes && !esReferido) params.set("prueba", "1");
    // El teléfono NO va en la URL (quedaría en logs/historial): viaja en una
    // cookie de 15 min que /auth/callback lee y borra.
    if (telefonoValido) {
      document.cookie = `vc_tel=${encodeURIComponent(telefonoDigitos)}; max-age=900; path=/; SameSite=Lax${
        window.location.protocol === "https:" ? "; Secure" : ""
      }`;
    }

    const { error } = await supabase.auth.signInWithOAuth({
      provider,
      options: { redirectTo: `${window.location.origin}/auth/callback?${params.toString()}` },
    });

    if (error) {
      setError(error.message);
      setOauthEnCurso(null);
    }
    // Si no hay error, el navegador ya está siendo redirigido al proveedor
    // — no hace falta apagar el loading, la página se va a ir de aquí.
  }

  // aceptadoInline: el formulario directo de la prueba (2 dic 2026) dice "Al
  // continuar aceptas…" junto al botón, como antes el de Google.
  async function crearCuenta(esGratis: boolean, planEscogido: PlanPago, aceptadoInline = false) {
    if (!email || !password) {
      setError("Escribe tu email y una contraseña para continuar.");
      return;
    }
    if (password.length < 6) {
      setError("La contraseña necesita al menos 6 caracteres.");
      return;
    }
    if (!aceptadoInline && !terminos[esGratis ? "gratis" : planEscogido]) {
      setError("Tienes que aceptar la Política de Privacidad y los Términos de Servicio para continuar.");
      return;
    }

    setLoading(true);
    setAccionEnCurso(esGratis ? "gratis" : "pago");
    setError(null);

    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        emailRedirectTo: `${window.location.origin}/login`,
        data: {
          signup_gratis: esGratis ? "true" : "false",
          // Plan y ciclo escogidos: si el correo hay que confirmarlo (no hay
          // sesión todavía), /registro/completar-pago los lee de aquí para
          // no perder lo que la persona eligió.
          ...(esGratis ? {} : { plan_elegido: planEscogido, ciclo_elegido: ciclo }),
          ...(!esGratis && !verPlanes && !esReferido ? { prueba_simple: "true" } : {}),
          ...(refId ? { ref_id: refId } : {}),
          ...(socioEfectivo ? { socio_codigo: socioEfectivo } : {}),
          ...(telefonoValido ? { telefono: telefonoDigitos } : {}),
        },
      },
    });

    if (error) {
      setLoading(false);
      setAccionEnCurso(null);
      setError(
        /already|registered|exists/i.test(error.message)
          ? "Ya tienes cuenta con ese email. Toca «Entra aquí» abajo."
          : /password/i.test(error.message)
            ? "Esa contraseña no sirve: usa al menos 6 caracteres."
            : error.message
      );
      return;
    }

    // Cuenta creada de verdad en Supabase — este es el momento correcto
    // para "Lead" de Meta: alguien completó el formulario de registro, sin
    // importar si termina pagando o se queda en el plan gratis.
    fbqTrack("Lead", { plan: planEscogido, ciclo, gratis: esGratis });
    marcarEmbudo("registro_email_ok");

    // Bienvenida al registro, pague o no (21 sept 2026, pedido de Joel).
    if (data.user?.id) {
      fetch("/api/registro/bienvenida-inicial", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: data.user.id }),
      }).catch(() => {});
    }

    if (data.session) {
      if (esGratis) {
        setLoading(false);
        router.push("/onboarding");
        return;
      }

      const res = await fetch("/api/stripe/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          plan: planEscogido,
          ciclo,
          returnTo: "/onboarding",
          cancelTo: "/registro/completar-pago",
        }),
      });
      const json = await res.json().catch(() => null);
      setLoading(false);

      if (res.ok && json?.url) {
        window.location.href = json.url;
      } else {
        router.push("/registro/completar-pago");
      }
    } else {
      setLoading(false);
      setRevisaCorreo(true);
    }
  }

  async function handleRegistro(e: React.FormEvent) {
    e.preventDefault();
    crearCuenta(emailFlujo.gratis, emailFlujo.plan);
  }

  if (revisaCorreo) {
    return (
      <div className="flex min-h-screen items-center justify-center px-6">
        <div className="w-full max-w-sm text-center">
          <div className="mb-8 flex items-center justify-center gap-2">
            <img src="/victor-avatar.png" alt="VICTOR" className="h-9 w-9 rounded-full object-cover" style={{ background: "#fff" }} />
            <span className="text-lg font-medium">VICTOR</span>
          </div>
          <div className="vc-card">
            <p className="mb-2 text-sm font-medium">Revisa tu correo</p>
            <p className="text-sm text-muted">
              Te enviamos un link de confirmación a {email}. Confírmalo para activar tu cuenta y
              {accionEnCurso === "gratis"
                ? " comenzar. Tu plan gratis queda activo de una vez — ¡bienvenido a VICTOR!"
                : " continuar con tu pago."}
            </p>
          </div>
        </div>
      </div>
    );
  }

  const simple = !verPlanes && !esTrading && !esReferido;
  if (!cookieLeida) return null;
  // Trading sin precio (28 nov 2026, Joel): quien entra por /trading ve la misma
  // prueba simple —7 días, sin tarjeta, sin precio—, con los pasos del guardián.
  // Por dentro sigue siendo el flujo de Trading (cookie vc_trading → checkout
  // Core + Trading en prueba); el precio solo aparece en "Ver planes y precios".
  if (!verPlanes && esTrading && !esReferido && !mostrarEmailForm) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-teal/10 via-teal/5 to-transparent px-5 py-10">
        <div className="w-full max-w-md">
          <div className="mb-6 flex items-center justify-center gap-2">
            <img src="/victor-avatar.png" alt="VICTOR" className="h-9 w-9 rounded-full object-cover" style={{ background: "#fff" }} />
            <span className="text-lg font-medium">VICTOR</span>
          </div>
          <div className="vc-card flex flex-col gap-4 p-7">
            <div className="text-center">
              <h1 className="text-2xl font-semibold text-text">Pruébalo 7 días</h1>
              <p className="mt-1 text-sm text-muted">Tus reglas de trading, cumplidas. Sin tarjeta. Sin compromiso.</p>
            </div>
            <ol className="flex flex-col gap-3 text-sm">
              <li className="flex gap-3">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-teal/15 text-xs font-bold text-teal">1</span>
                <span className="text-text">Crea tu cuenta y baja el guardián para tu MetaTrader 5.</span>
              </li>
              <li className="flex gap-3">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-teal/15 text-xs font-bold text-teal">2</span>
                <span className="text-text">Pon tus reglas y arrastra la línea de Stop Loss: el lote se calcula solo.</span>
              </li>
              <li className="flex gap-3">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-teal/15 text-xs font-bold text-teal">3</span>
                <span className="text-text">El guardián te frena en tu límite y VICTOR analiza tu bitácora. Si no te sirve, no pagas nada.</span>
              </li>
            </ol>

            {error && <p className="text-center text-sm text-red">{error}</p>}

            <form
              className="flex flex-col gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                marcarEmbudo("clic_email");
                crearCuenta(false, "core", true);
              }}
            >
              <input
                className="vc-input"
                type="email"
                inputMode="email"
                placeholder="Tu email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
              <input
                className="vc-input"
                type="password"
                placeholder="Crea una contraseña (mínimo 6)"
                autoComplete="new-password"
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
              <label className="flex flex-col gap-1 text-left text-sm">
                <span className="font-medium text-text">Tu WhatsApp (opcional)</span>
                <input
                  type="tel"
                  inputMode="tel"
                  value={telefono}
                  onChange={(e) => setTelefono(e.target.value)}
                  placeholder="787-555-1234"
                  className="w-full rounded-lg border border-border p-2 text-sm"
                  autoComplete="tel"
                />
                <span className="text-[0.7rem] leading-snug text-muted">
                  Te escribimos para ayudarte a instalar el guardián. Al dejarlo aceptas que VICTOR te contacte por WhatsApp sobre tu cuenta; puedes pedir que paremos cuando quieras.
                </span>
              </label>
              <button type="submit" className="vc-btn-primary" disabled={loading}>
                {loading ? "Creando tu cuenta..." : "Comenzar ahora"}
              </button>
            </form>
            <p className="text-center text-[0.7rem] leading-snug text-muted">
              Al continuar aceptas la{" "}
              <Link href="/privacidad" target="_blank" className="text-teal underline">Política de Privacidad</Link> y los{" "}
              <Link href="/terminos" target="_blank" className="text-teal underline">Términos de Servicio</Link>.
            </p>
          </div>
          <p className="mt-5 text-center text-sm text-muted">
            <Link href="/registro?planes=1" className="underline">
              Ver planes y precios
            </Link>
            {" · "}
            ¿Ya tienes cuenta?{" "}
            <Link href="/login" className="font-medium text-teal">
              Entra aquí
            </Link>
          </p>
        </div>
      </div>
    );
  }

  if (simple && !mostrarEmailForm) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-teal/10 via-teal/5 to-transparent px-5 py-10">
        <div className="w-full max-w-md">
          <div className="mb-6 flex items-center justify-center gap-2">
            <img src="/victor-avatar.png" alt="VICTOR" className="h-9 w-9 rounded-full object-cover" style={{ background: "#fff" }} />
            <span className="text-lg font-medium">VICTOR</span>
          </div>
          <div className="vc-card flex flex-col gap-4 p-7">
            <div className="text-center">
              <h1 className="text-2xl font-semibold text-text">Pruébalo 7 días</h1>
              <p className="mt-1 text-sm text-muted">Sin tarjeta. Sin escoger plan. Sin compromiso.</p>
            </div>
            <ol className="flex flex-col gap-3 text-sm">
              <li className="flex gap-3">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-teal/15 text-xs font-bold text-teal">1</span>
                <span className="text-text">Conecta tu banco o tus tarjetas en 1 minuto.</span>
              </li>
              <li className="flex gap-3">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-teal/15 text-xs font-bold text-teal">2</span>
                <span className="text-text">VICTOR revisa tus números y te enseña lo que no estás viendo.</span>
              </li>
              <li className="flex gap-3">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-teal/15 text-xs font-bold text-teal">3</span>
                <span className="text-text">Al final, VICTOR te recomienda el plan que te conviene. Si no te sirve, no pagas nada.</span>
              </li>
            </ol>

            {error && <p className="text-center text-sm text-red">{error}</p>}

            <form
              className="flex flex-col gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                marcarEmbudo("clic_email");
                crearCuenta(false, planDestacado, true);
              }}
            >
              <input
                className="vc-input"
                type="email"
                inputMode="email"
                placeholder="Tu email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
              <input
                className="vc-input"
                type="password"
                placeholder="Crea una contraseña (mínimo 6)"
                autoComplete="new-password"
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
              <button type="submit" className="vc-btn-primary" disabled={loading}>
                {loading ? "Creando tu cuenta..." : "Comenzar ahora"}
              </button>
            </form>
            <p className="text-center text-[0.7rem] leading-snug text-muted">
              Al continuar aceptas la{" "}
              <Link href="/privacidad" target="_blank" className="text-teal underline">Política de Privacidad</Link> y los{" "}
              <Link href="/terminos" target="_blank" className="text-teal underline">Términos de Servicio</Link>.
            </p>

            <details className="rounded-lg border border-border bg-bg px-3 py-2 text-left text-xs">
              <summary className="cursor-pointer text-muted">¿Te presentó VICTOR un vendedor? (opcional)</summary>
              <div className="mt-2 flex flex-col gap-2">
                <input
                  type="tel"
                  inputMode="tel"
                  value={telefono}
                  onChange={(e) => setTelefono(e.target.value)}
                  placeholder="Tu teléfono (787-555-1234)"
                  className="w-full rounded-lg border border-border p-2 text-sm"
                  autoComplete="tel"
                />
                <input
                  type="text"
                  value={codigoManual}
                  onChange={(e) => setCodigoManual(e.target.value)}
                  placeholder="Código del vendedor"
                  className="w-full rounded-lg border border-border p-2 text-sm"
                  autoCapitalize="characters"
                />
              </div>
            </details>
          </div>
          <p className="mt-5 text-center text-sm text-muted">
            <Link href="/registro?planes=1" className="underline">
              Ver planes y precios
            </Link>
            {" · "}
            ¿Ya tienes cuenta?{" "}
            <Link href="/login" className="font-medium text-teal">
              Entra aquí
            </Link>
          </p>
        </div>
      </div>
    );
  }

  const { precioMostrar: precioCore, sufijo: sufijoCore, anualPorMes: anualPorMesCore, ahorroPct: ahorroCore } =
    datosPrecio("core");
  const { precioMostrar: precioPro, sufijo: sufijoPro, anualPorMes: anualPorMesPro, ahorroPct: ahorroPro } =
    datosPrecio("pro");
  const {
    precioMostrar: precioBusiness,
    sufijo: sufijoBusiness,
    anualPorMes: anualPorMesBusiness,
    ahorroPct: ahorroBusiness,
  } = datosPrecio("proplus");

  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      {/* Panel de explicación — ahora describe las 3 opciones de verdad, en
          vez de un checklist único genérico (26 sept 2026). Honesto a
          propósito: el gratis dice justo lo que hace, sin dar a entender
          que VICTOR o el banco están ahí cuando no lo están. */}
      <div className="flex flex-col justify-center gap-5 bg-gradient-to-br from-teal/10 via-teal/5 to-transparent px-8 py-10 md:w-[34%] md:px-12">
        <div className="flex items-center gap-2">
          <img src="/victor-avatar.png" alt="VICTOR" className="h-9 w-9 rounded-full object-cover" style={{ background: "#fff" }} />
          <span className="text-lg font-medium">VICTOR</span>
        </div>
        {esTrading ? (
          <div className="flex flex-col gap-4 text-sm">
            <div>
              <h2 className="mb-2 text-2xl font-semibold text-teal">Tus reglas de trading, cumplidas</h2>
              <p className="text-muted">
                No es un bot que promete ganar: es el guardián que te impide perder la cuenta. Tú decides las entradas; él hace la matemática y aplica tus límites.
              </p>
            </div>
            <div>
              <p className="font-semibold text-text">Qué hace</p>
              <ul className="mt-1 flex flex-col gap-1 text-muted">
                <li>✓ Calcula el lote de cada trade para arriesgar lo que tú decidas (ej. $21 al día ÷ 3 pérdidas = $7)</li>
                <li>✓ Pone el stop según lo que se mueve cada activo y tu take profit</li>
                <li>✓ Te bloquea al llegar a tu pérdida del día, tus pérdidas o tus trades</li>
                <li>✓ Cierra lo que abras fuera de tus reglas y te explica por qué</li>
                <li>✓ Bitácora automática y % ganado por día, mes y año</li>
              </ul>
            </div>
            <div>
              <p className="font-semibold text-text">Dónde funciona</p>
              <ul className="mt-1 flex flex-col gap-1 text-muted">
                <li>✓ MetaTrader 5 con cualquier broker (Axi, IC Markets, Pepperstone…)</li>
                <li>✓ Forex, oro, índices, acciones, futuros y cripto</li>
                <li>✓ Cuentas reales, demo y de fondeo en MT5</li>
                <li>✓ MT5 en Windows o en un VPS (para que corra 24/7)</li>
              </ul>
              <p className="mt-1 text-[12px] text-muted">Por ahora no funciona en MT4, cTrader ni TradingView.</p>
            </div>
            <div>
              <p className="font-semibold text-text">Incluye VICTOR Core</p>
              <p className="text-muted">Banco conectado, presupuesto, deudas y metas, y VICTOR por chat 24/7.</p>
            </div>
          </div>
        ) : (
          <>
        <div>
            <h2 className="mb-2 text-2xl font-semibold text-teal">Escoge cómo empezar</h2>
            <p className="text-sm text-muted">
              VICTOR se adapta a lo que necesites — desde organizar tus finanzas tú mismo hasta que todo quede
              automático.
            </p>
          </div>
          <div className="flex flex-col gap-4 text-sm">
            <div>
              <p className="font-semibold text-text">Gratis</p>
              <p className="text-muted">
                Tú organizas: sube tus estados de cuenta (CSV/Excel) y categoriza tus gastos, guarda documentos en la
                Documentos, anota tus Citas y pon Metas. Sin conectar banco ni hablar con VICTOR.
              </p>
            </div>
            <div>
              <p className="font-semibold text-text">Core — personal</p>
              <p className="text-muted">
                Todo automático: VICTOR conecta tu banco (Plaid) y categoriza cada transacción, contesta lo que sea de
                tu dinero 24/7, te recuerda tus citas y avisa de documentos antes de que venzan.
              </p>
            </div>
            <div>
              <p className="font-semibold text-text">Pro — negocio</p>
              <p className="text-muted">
                Todo lo de Core, más Facturación, cotizaciones, cobros con tarjeta y reportes listos para Hacienda.
              </p>
            </div>
            {/* Business (3 oct 2026) — "Pagos a contratistas" se movió aquí
                desde Pro, Joel: "tambien dice Pagos hay q quitarlo pq eso es
                de Business". Coincide con la copia real de la landing
                (app/landing-pricing.tsx / lib/victor/landing-system-prompt.ts):
                retención 480.6SP automática, depósito 480.9A y 1 acceso de
                secretaria/administrador + hasta 3 técnicos incluidos. */}
            <div>
              <p className="font-semibold text-text">Business — todo incluido</p>
              <p className="text-muted">
                Todo lo de Pro, más pagos a contratistas con retención 480.6SP automática, 1 acceso de secretaria o
                administrador y hasta 3 técnicos de campo incluidos.
              </p>
            </div>
          </div>
          </>
        )}
      </div>

      {/* Panel de las 3 tarjetas */}
      <div className="flex flex-1 items-center justify-center px-6 py-10">
        <div className={mostrarEmailForm ? "w-full max-w-md" : "w-full max-w-5xl"}>
          {/* ¿Te presentó un vendedor de VICTOR? — opcional, colapsado para no
              estorbar a quien llega solo. Ver comentario de los estados arriba. */}
          <details className="mx-auto mb-4 w-full max-w-md rounded-lg border border-border bg-bg px-3 py-2 text-left text-sm">
            <summary className="cursor-pointer font-medium text-text">¿Te presentó VICTOR un vendedor? (opcional)</summary>
            <p className="mt-2 text-muted">
              Si un vendedor te enseñó la app, déjanos el teléfono con el que te contactó o su código, para que reciba su
              crédito. No cambia tu precio.
            </p>
            <div className="mt-2 flex flex-col gap-2 sm:flex-row">
              <input
                type="tel"
                inputMode="tel"
                value={telefono}
                onChange={(e) => setTelefono(e.target.value)}
                placeholder="Tu teléfono (787-555-1234)"
                className="w-full rounded-lg border border-border p-2 text-sm"
                autoComplete="tel"
              />
              <input
                type="text"
                value={codigoManual}
                onChange={(e) => setCodigoManual(e.target.value)}
                placeholder="Código del vendedor"
                className="w-full rounded-lg border border-border p-2 text-sm"
                autoCapitalize="characters"
                disabled={!!socioCodigo}
              />
            </div>
            {socioCodigo && <p className="mt-1.5 text-xs text-teal">Ya viniste con el link de tu vendedor ✓</p>}
          </details>

          {!mostrarEmailForm ? (
            <>
              {error && <p className="mb-3 text-center text-sm text-red">{error}</p>}

              {/* Toggle Mensual/Anual, aplica a las tarjetas de Core y Pro */}
              <div className="mx-auto mb-5 flex w-fit justify-center gap-1 rounded-full bg-bg p-1 text-sm">
                <button
                  type="button"
                  onClick={() => setCiclo("mensual")}
                  className={`rounded-full px-4 py-1.5 font-medium transition-colors ${
                    ciclo === "mensual" ? "bg-teal text-white shadow-sm" : "text-muted"
                  }`}
                >
                  Mensual
                </button>
                <button
                  type="button"
                  onClick={() => setCiclo("anual")}
                  className={`rounded-full px-4 py-1.5 font-medium transition-colors ${
                    ciclo === "anual" ? "bg-teal text-white shadow-sm" : "text-muted"
                  }`}
                >
                  Anual
                </button>
              </div>

              <div className={esTrading ? "mx-auto grid max-w-sm gap-4" : "grid gap-4 md:grid-cols-2 lg:grid-cols-4"}>
                {!esTrading && (
                <>
                {/* Tarjeta Gratis */}
                <div className="vc-card flex flex-col gap-3 p-6 text-center">
                  <p className="text-lg font-semibold text-text">Gratis</p>
                  <p className="text-3xl font-bold text-teal">$0</p>
                  <ul className="flex flex-1 flex-col gap-1.5 text-left text-sm">
                    <li className="text-text">✓ Documentos</li>
                    <li className="text-text">✓ Metas y Citas</li>
                    <li className="text-text">✓ Categorizar por CSV/Excel</li>
                    <li className="text-muted">✕ Sin banco conectado</li>
                    <li className="text-muted">✕ Sin chat con VICTOR</li>
                  </ul>
                  <TerminosCheckbox aceptaTerminos={!!terminos.gratis} setAceptaTerminos={setTerminosDe("gratis")} />
                  <button
                    type="button"
                    className="vc-btn-primary flex items-center justify-center gap-2"
                    disabled={loading || !!oauthEnCurso || !terminos.gratis}
                    onClick={() => continuarConOAuth("google", true, "core")}
                  >
                    {oauthEnCurso === "google" ? "..." : "Comenzar gratis"}
                  </button>
                  <button
                    type="button"
                    className="flex items-center justify-center gap-2 rounded-lg border-2 border-teal bg-teal/10 px-4 py-2.5 text-sm font-semibold text-teal hover:bg-teal/20"
                    disabled={loading || !!oauthEnCurso}
                    onClick={() => abrirEmailForm(true, "core")}
                  >
                    ✉️ Entrar con otro email
                  </button>
                </div>

                </>
                )}
                {/* Tarjeta Core */}
                <div
                  className={`vc-card flex flex-col gap-3 p-6 text-center ${
                    planDestacado === "core" ? "border-2 border-teal" : ""
                  }`}
                >
                  <p className="text-lg font-semibold text-text">{esTrading ? "Core + Trading" : "Core"}</p>
                  <p className="text-sm text-muted">{esTrading ? "Personal + guardián de trading" : "Personal"}</p>
                  <p className="text-3xl font-bold text-teal">
                    ${precioCore}
                    <span className="text-sm font-normal">{sufijoCore}</span>
                  </p>
                  {ciclo === "anual" && (
                    <p className="-mt-2 text-[0.7rem] text-muted">
                      ${anualPorMesCore}/mes · ahorra {ahorroCore}%
                    </p>
                  )}
                  {esTrading ? (
                    <ul className="flex flex-1 flex-col gap-1.5 text-left text-sm">
                      <li className="text-text">✓ Guardián para MT5 (lote, stop y bloqueo)</li>
                      <li className="text-text">✓ Límites del día como cuenta de fondeo</li>
                      <li className="text-text">✓ Bitácora y % por día, mes y año</li>
                      <li className="text-text">✓ Forex, oro, índices, acciones y cripto</li>
                      <li className="text-text">✓ Todo VICTOR Core incluido</li>
                    </ul>
                  ) : (
                    <ul className="flex flex-1 flex-col gap-1.5 text-left text-sm">
                      <li className="text-text">✓ Banco conectado (Plaid)</li>
                      <li className="text-text">✓ VICTOR, tu asesor por chat, 24/7</li>
                      <li className="text-text">✓ Categorización automática</li>
                      <li className="text-text">✓ Metas, Documentos y Citas</li>
                      <li className="text-text">✓ Reportes listos para Hacienda</li>
                    </ul>
                  )}
                  <p className="text-sm text-muted">{finePrint("core")}</p>
                  {esTrading ? (
                    <>
                      {/* Trading (23 nov 2026): sin casilla que apague el botón,
                          Google y email al mismo nivel, y WhatsApp opcional para
                          ayudar a instalar el guardián. */}
                      <label className="flex flex-col gap-1 text-left text-sm">
                        <span className="font-medium text-text">Tu WhatsApp (opcional)</span>
                        <input
                          type="tel"
                          inputMode="tel"
                          value={telefono}
                          onChange={(e) => setTelefono(e.target.value)}
                          placeholder="787-555-1234"
                          className="w-full rounded-lg border border-border p-2 text-sm"
                          autoComplete="tel"
                        />
                        <span className="text-[0.7rem] leading-snug text-muted">Te escribimos para ayudarte a instalar el guardián. Al dejarlo aceptas que VICTOR te contacte por WhatsApp sobre tu cuenta; puedes pedir que paremos cuando quieras.</span>
                      </label>
                      <button
                        type="button"
                        className="vc-btn-primary flex items-center justify-center gap-2"
                        disabled={loading || !!oauthEnCurso}
                        onClick={() => {
                          marcarEmbudo("clic_google");
                          continuarConOAuth("google", false, "core");
                        }}
                      >
                        {oauthEnCurso === "google" ? "..." : "Comenzar ahora con Google"}
                      </button>
                      <button
                        type="button"
                        className="rounded-lg border border-[#1B3A5C] px-4 py-2 text-base font-medium text-[#1B3A5C]"
                        disabled={loading || !!oauthEnCurso}
                        onClick={() => {
                          marcarEmbudo("clic_email");
                          setTerminosDe("core")(true);
                          abrirEmailForm(false, "core");
                        }}
                      >
                        Empezar con mi email
                      </button>
                      <p className="text-[0.7rem] leading-snug text-muted">
                        Al continuar aceptas la{" "}
                        <Link href="/privacidad" target="_blank" className="text-teal underline">Política de Privacidad</Link> y los{" "}
                        <Link href="/terminos" target="_blank" className="text-teal underline">Términos de Servicio</Link>.
                      </p>
                    </>
                  ) : (
                    <>
                      <TerminosCheckbox aceptaTerminos={!!terminos.core} setAceptaTerminos={setTerminosDe("core")} />
                      <button
                        type="button"
                        className="vc-btn-primary flex items-center justify-center gap-2"
                        disabled={loading || !!oauthEnCurso || !terminos.core}
                        onClick={() => continuarConOAuth("google", false, "core")}
                      >
                        {oauthEnCurso === "google" ? "..." : esReferido ? "Activar Core — primer mes gratis" : "Activar Core"}
                      </button>
                      <button
                        type="button"
                        className="flex items-center justify-center gap-2 rounded-lg border-2 border-teal bg-teal/10 px-4 py-2.5 text-sm font-semibold text-teal hover:bg-teal/20"
                        disabled={loading || !!oauthEnCurso}
                        onClick={() => abrirEmailForm(false, "core")}
                      >
                        ✉️ Entrar con otro email
                      </button>
                    </>
                  )}
                </div>

                {!esTrading && (
                <>
                {/* Tarjeta Pro */}
                <div
                  className={`vc-card flex flex-col gap-3 p-6 text-center ${
                    planDestacado === "pro" ? "border-2 border-teal" : ""
                  }`}
                >
                  <p className="text-lg font-semibold text-text">Pro</p>
                  <p className="text-sm text-muted">Negocio</p>
                  <p className="text-3xl font-bold text-teal">
                    ${precioPro}
                    <span className="text-sm font-normal">{sufijoPro}</span>
                  </p>
                  {ciclo === "anual" && (
                    <p className="-mt-2 text-[0.7rem] text-muted">
                      ${anualPorMesPro}/mes · ahorra {ahorroPro}%
                    </p>
                  )}
                  <ul className="flex flex-1 flex-col gap-1.5 text-left text-sm">
                    <li className="text-text">✓ Todo lo de Core</li>
                    <li className="text-text">✓ Facturación y cotizaciones</li>
                    <li className="text-text">✓ Cobros con tarjeta</li>
                    <li className="text-text">✓ Reportes multi-entidad</li>
                  </ul>
                  <p className="text-sm text-muted">{finePrint("pro")}</p>
                  <TerminosCheckbox aceptaTerminos={!!terminos.pro} setAceptaTerminos={setTerminosDe("pro")} />
                  <button
                    type="button"
                    className="vc-btn-primary flex items-center justify-center gap-2"
                    disabled={loading || !!oauthEnCurso || !terminos.pro}
                    onClick={() => continuarConOAuth("google", false, "pro")}
                  >
                    {oauthEnCurso === "google" ? "..." : esReferido ? "Activar Pro — primer mes gratis" : "Activar Pro"}
                  </button>
                  <button
                    type="button"
                    className="flex items-center justify-center gap-2 rounded-lg border-2 border-teal bg-teal/10 px-4 py-2.5 text-sm font-semibold text-teal hover:bg-teal/20"
                    disabled={loading || !!oauthEnCurso}
                    onClick={() => abrirEmailForm(false, "pro")}
                  >
                    ✉️ Entrar con otro email
                  </button>
                </div>

                {/* Tarjeta Business (3 oct 2026) — faltaba en /registro, Joel:
                    "encontre un hueco en la Landing, no tiene Business".
                    "Pagos a contratistas" se movió aquí desde Pro (ver arriba,
                    "y tambien dice Pagos hay q quitarlo pq eso es de Business"). */}
                <div
                  className={`vc-card flex flex-col gap-3 p-6 text-center ${
                    planDestacado === "proplus" ? "border-2 border-teal" : ""
                  }`}
                >
                  <p className="text-lg font-semibold text-text">Business</p>
                  <p className="text-sm text-muted">Todo incluido</p>
                  <p className="text-3xl font-bold text-teal">
                    ${precioBusiness}
                    <span className="text-sm font-normal">{sufijoBusiness}</span>
                  </p>
                  {ciclo === "anual" && (
                    <p className="-mt-2 text-[0.7rem] text-muted">
                      ${anualPorMesBusiness}/mes · ahorra {ahorroBusiness}%
                    </p>
                  )}
                  <ul className="flex flex-1 flex-col gap-1.5 text-left text-sm">
                    <li className="text-text">✓ Todo lo de Pro</li>
                    <li className="text-text">✓ Pagos a contratistas (480.6SP automático)</li>
                    <li className="text-text">✓ 1 acceso de secretaria o administrador</li>
                    <li className="text-text">✓ Hasta 3 técnicos de campo</li>
                  </ul>
                  <p className="text-sm text-muted">{finePrint("proplus")}</p>
                  <TerminosCheckbox aceptaTerminos={!!terminos.proplus} setAceptaTerminos={setTerminosDe("proplus")} />
                  <button
                    type="button"
                    className="vc-btn-primary flex items-center justify-center gap-2"
                    disabled={loading || !!oauthEnCurso || !terminos.proplus}
                    onClick={() => continuarConOAuth("google", false, "proplus")}
                  >
                    {oauthEnCurso === "google"
                      ? "..."
                      : esReferido
                        ? "Activar Business — primer mes gratis"
                        : "Activar Business"}
                  </button>
                  <button
                    type="button"
                    className="flex items-center justify-center gap-2 rounded-lg border-2 border-teal bg-teal/10 px-4 py-2.5 text-sm font-semibold text-teal hover:bg-teal/20"
                    disabled={loading || !!oauthEnCurso}
                    onClick={() => abrirEmailForm(false, "proplus")}
                  >
                    ✉️ Entrar con otro email
                  </button>
                </div>
                </>
                )}
              </div>

              {esTrading && (
                <p className="mt-4 text-center text-sm text-muted">
                  ¿Tienes negocio?{" "}
                  <button
                    type="button"
                    className="font-medium text-teal underline"
                    onClick={() => {
                      document.cookie = "vc_trading=; Max-Age=0; Path=/";
                      setEsTrading(false);
                    }}
                  >
                    Ver Pro y Business (incluyen Trading)
                  </button>
                </p>
              )}

              <p className="mt-5 text-center text-sm text-muted">
                ¿Ya tienes cuenta?{" "}
                <Link href="/login" className="font-medium text-teal">
                  Entra aquí
                </Link>
              </p>
            </>
          ) : (
            <form onSubmit={handleRegistro} className="vc-card flex flex-col gap-3 p-8">
              <p className="text-center text-sm font-medium text-text">
                {simple
                  ? "Pruébalo 7 días — sin tarjeta"
                  : emailFlujo.gratis
                  ? "Creando tu cuenta gratis"
                  : `Tu cuenta ${
                      emailFlujo.plan === "proplus" ? "Business" : emailFlujo.plan === "pro" ? "Pro" : esTrading ? "Core + Trading" : "Core"
                    }${esReferido ? "" : " — prueba de 7 días, sin tarjeta"}`}
              </p>

              {error && <p className="text-center text-sm text-red">{error}</p>}

              <input
                className="vc-input"
                type="email"
                placeholder="Email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoFocus
                required
              />
              <input
                className="vc-input"
                type="password"
                placeholder="Contraseña (mínimo 6 caracteres)"
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />

              <TerminosCheckbox aceptaTerminos={!!terminos[claveEmail]} setAceptaTerminos={setTerminosDe(claveEmail)} />

              <button type="submit" className="vc-btn-primary mt-1" disabled={loading || !terminos[claveEmail]}>
                {loading
                  ? "Creando cuenta..."
                  : simple
                    ? "Comenzar ahora"
                    : emailFlujo.gratis
                    ? "Crear cuenta gratis"
                    : esReferido
                      ? "Crear mi cuenta"
                      : "Comenzar ahora"}
              </button>

              <button
                type="button"
                className="text-center text-sm text-muted hover:text-teal"
                onClick={() => {
                  setError(null);
                  setMostrarEmailForm(false);
                }}
              >
                ‹ Volver
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

export default function RegistroPage() {
  return (
    <Suspense fallback={null}>
      <RegistroForm />
    </Suspense>
  );
}
