import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { enviarBienvenidaInicial } from "@/lib/bienvenida-inicial";
import { enviarEventoCAPI } from "@/lib/meta-capi";
import { guardarOrigenRegistro } from "@/lib/origen-registro";
import { avisarNuevoRegistro } from "@/lib/aviso-registro";
import { COOKIE_TRADING } from "@/lib/trading-plan";

// Callback de OAuth (Google/Apple) — Supabase redirige aquí con ?code=...
// después de que el usuario autoriza en el proveedor (10 sept 2026, pedido
// de Joel). exchangeCodeForSession() intercambia ese code por una sesión
// real (cookies) — el trigger handle_new_user (migraciones 0002/0031/0070)
// ya creó la fila en public.users con los defaults (plan_status
// 'incomplete') apenas Supabase creó el auth.users, sin que este código
// tenga que hacer nada para eso.
//
// signInWithOAuth() (ver /registro y /login) manda el plan/ciclo/ref/socio/
// gratis elegidos como query params en el redirectTo — a diferencia de
// signUp(), no existe un options.data equivalente para OAuth (los metadatos
// los define el proveedor, no nosotros). Por eso ese "estado" viaja en la
// URL y se aplica aquí, una sola vez, vía aplicar_datos_registro_oauth
// (migración 0083), que valida todo server-side igual que el trigger.
export async function GET(req: NextRequest) {
  const { searchParams, origin } = new URL(req.url);
  const code = searchParams.get("code");
  const next = searchParams.get("next") || "/onboarding";
  const plan = searchParams.get("plan");
  const ciclo = searchParams.get("ciclo") || "mensual";
  const ref = searchParams.get("ref");
  const socio = searchParams.get("socio");
  const gratis = searchParams.get("gratis") === "true";
  // Registro simple (24 nov 2026): completar-pago arranca la prueba solo, sin
  // que la persona tenga que escoger plan ni tocar "Continuar al pago".
  const prueba = searchParams.get("prueba") === "1";

  if (!code) {
    return NextResponse.redirect(`${origin}/login?error=oauth`);
  }

  const supabase = createClient();
  const { data: sesionData, error } = await supabase.auth.exchangeCodeForSession(code);

  if (error) {
    return NextResponse.redirect(`${origin}/login?error=oauth`);
  }

  // Bienvenida al registro, pague o no (21 sept 2026) — mismo mecanismo que
  // app/registro/page.tsx, pero aquí ya hay sesión así que se llama directo
  // (sin pasar por la ruta pública). Idempotente: en un login normal de un
  // usuario que ya la recibió, esto no hace nada. Fire-and-forget.
  if (sesionData.user?.id) {
    enviarBienvenidaInicial(sesionData.user.id).catch(() => {});

    // De dónde vino (anuncio / cooperativa) — 18 nov 2026. Solo escribe si la
    // cuenta es nueva y no tiene origen todavía (ver lib/origen-registro.ts).
    await guardarOrigenRegistro(sesionData.user.id, req.cookies.get("vc_origen")?.value);

    // Meta CAPI: evento Lead para registros nuevos por Google (26 sept 2026,
    // hallazgo de Joel al revisar por qué la campaña no se movía) —
    // fbqTrack("Lead") solo vivía en app/registro/page.tsx, el camino de
    // email/contraseña. El camino de Google (ahora el botón principal desde
    // el 25 sept) nunca avisaba nada, porque el navegador se va directo a
    // Google antes de que corra ese JS del cliente — Meta quedaba ciego a
    // las conversiones reales que SÍ estaban pasando por el botón
    // principal, y sin esa señal el algoritmo no tenía con qué aprender.
    // Se manda server-side aquí, una vez que ya hay sesión confirmada.
    // Solo cuenta como Lead si la cuenta se acaba de crear (< 5 min) — un
    // login normal de un usuario viejo por Google no debe reportarse otra
    // vez como una conversión nueva.
    const creadaHaceMs = sesionData.user.created_at
      ? Date.now() - new Date(sesionData.user.created_at).getTime()
      : Infinity;
    if (creadaHaceMs < 5 * 60 * 1000) {
      enviarEventoCAPI({
        eventName: "Lead",
        email: sesionData.user.email,
        fbp: req.cookies.get("_fbp")?.value,
        fbc: req.cookies.get("_fbc")?.value,
        clientIp:
          req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || undefined,
        userAgent: req.headers.get("user-agent") || undefined,
        eventSourceUrl: `${origin}/registro`,
        customData: { plan: plan || "gratis", gratis, via: "google" },
      }).catch(() => {});
    }
  }

  // Aplica referido/socio/plan-gratis si venían en la URL — no-op si no hay
  // nada que aplicar, o si la cuenta ya no califica (ver la función).
  //
  // 13 oct 2026 (migración 0150, prospectos del vendedor): ahora también se
  // llama cuando la cuenta es nueva aunque NO venga ningún parámetro — el
  // caso típico es un vendedor que presentó VICTOR y el cliente entra por la
  // landing con Google. La función cruza su email/teléfono con los prospectos
  // del vendedor y, si coincide, le atribuye la venta. El teléfono (opcional,
  // del formulario de /registro) viaja en una cookie corta y no en la URL
  // para que no quede en logs ni en el historial.
  const tel = req.cookies.get("vc_tel")?.value || null;
  const cuentaNueva =
    !!sesionData.user?.created_at && Date.now() - new Date(sesionData.user.created_at).getTime() < 15 * 60 * 1000;
  if (ref || socio || gratis || tel || cuentaNueva) {
    await supabase.rpc("aplicar_datos_registro_oauth", {
      p_ref_id: ref,
      p_socio_codigo: socio,
      p_gratis: gratis,
      p_telefono: tel,
    });
  }
  if (cuentaNueva && sesionData.user?.id) {
    await avisarNuevoRegistro(sesionData.user.id, req.cookies.get(COOKIE_TRADING)?.value === "1").catch(() => {});
  }

  // El teléfono de la cookie ya se usó — se borra en cualquier salida de aquí.
  const limpiarTel = (res: NextResponse) => {
    if (tel) res.cookies.set("vc_tel", "", { path: "/", maxAge: 0 });
    return res;
  };

  if (gratis) {
    return limpiarTel(NextResponse.redirect(`${origin}/onboarding`));
  }

  // Camino de pago (el primario, ver /registro): si venía un plan elegido,
  // lo mandamos a completar-pago con ese plan/ciclo ya preseleccionado —
  // ahí el botón "Continuar al pago" crea el Checkout Session (con el
  // trial de 7 días, ver checkout/route.ts) a un solo tap más. Si no venía
  // plan (ej. login normal de un usuario ya pagando), sigue a `next`.
  let destino = plan ? `/registro/completar-pago?plan=${plan}&ciclo=${ciclo}${prueba ? "&auto=1" : ""}` : next;

  // Fix (2 oct 2026, hallazgo de Joel: entró con Google como CPA invitado y
  // le salió su propio /dashboard) — /login manda next=/dashboard explícito
  // para un login normal, pero este camino de OAuth nunca chequeaba
  // account_members como sí hace handleLogin() en app/login/page.tsx con el
  // login por contraseña. Resultado: un CPA/Admin-Secretaria invitado que
  // entra con "Continuar con Google" siempre caía en /dashboard (su propia
  // cuenta, si tiene una) en vez de /cpa o /admin. Mismo chequeo, mismo
  // orden de prioridad (Admin antes que CPA), solo quando es un login
  // normal (no signup/plan/gratis) para no interferir con el flujo de pago.
  if (!plan && !gratis && next === "/dashboard" && sesionData.user?.email) {
    const correo = sesionData.user.email;
    const [{ data: membresiaAdmin }, { data: membresiaCpa }] = await Promise.all([
      supabase.from("account_members").select("id").ilike("member_email", correo).eq("role", "admin").eq("active", true).limit(1).maybeSingle(),
      supabase.from("account_members").select("id").ilike("member_email", correo).eq("role", "cpa").eq("active", true).limit(1).maybeSingle(),
    ]);
    destino = membresiaAdmin ? "/admin" : membresiaCpa ? "/cpa" : destino;
  }

  // Fix (1 dic 2026, hallazgo de Joel: "se registró otro y está incompleto"):
  // quien NO tiene cuenta y le da "Continuar con Google" en /login en vez de
  // /registro también crea su cuenta, pero llegaba aquí sin plan, con
  // next=/dashboard; el gate de pago lo mandaba a completar-pago con la
  // pantalla de planes y precios, y se iba sin arrancar la prueba (pasó el
  // 30 nov y el 1 dic). Una cuenta recién creada sin plan se trata igual que el
  // registro simple: arranca la prueba de 7 días sola (Core; Core + Trading
  // si vino de /trading, por la cookie). Los invitados como CPA/Admin no se
  // tocan (su destino ya cambió arriba).
  if (cuentaNueva && !plan && !gratis && (destino === "/dashboard" || destino === "/onboarding")) {
    destino = "/registro/completar-pago?plan=core&ciclo=mensual&auto=1";
  }

  return limpiarTel(NextResponse.redirect(`${origin}${destino}`));
}
