import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getStripe, priceIdPara, priceIdCoreTrading, esPlanValido, esCicloValido } from "@/lib/stripe";
import { COOKIE_TRADING } from "@/lib/trading-plan";
import { sendWelcomeEmail } from "@/lib/email";
import { aplicarVip, cuponVip, vipActivo, ORIGEN_VIP } from "@/lib/vip-md";

// Crea una Stripe Checkout Session y devuelve la URL a la que hay que
// mandar al usuario. Se usa en dos momentos distintos: (1) justo después
// de /registro, para el primer pago (returnTo="/onboarding"), y (2) desde
// el paywall de Pro (/dashboard/equipo) cuando un usuario Core ya
// existente quiere subir de plan (returnTo="/dashboard/equipo"). En los
// dos casos el usuario YA tiene sesión de Supabase — esta ruta nunca crea
// la cuenta, solo la conecta a un pago real.
export async function POST(req: NextRequest) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });

  const body = await req.json().catch(() => null);
  const planPedido = body?.plan;
  const ciclo = body?.ciclo;
  const returnTo = typeof body?.returnTo === "string" ? body.returnTo : "/onboarding";
  const cancelTo = typeof body?.cancelTo === "string" ? body.cancelTo : "/registro/completar-pago";

  if (!esPlanValido(planPedido) || !esCicloValido(ciclo)) {
    return NextResponse.json({ error: "Plan o ciclo inválido." }, { status: 400 });
  }
  // Core + Trading (19 nov 2026): lo pide el body o la cookie que pone la
  // página /trading. Solo aplica a Core (Pro y Business ya incluyen Trading).
  const conTrading = planPedido === "core" && (body?.trading === true || req.cookies.get(COOKIE_TRADING)?.value === "1");

  // Red de seguridad de la atribución por prospecto (13 oct 2026, migración
  // 0150): el cruce principal ocurre al registrarse, pero si por cualquier
  // razón no corrió (o el teléfono se guardó después), aquí se reintenta
  // justo antes de que haya un pago. Es idempotente y no atribuye a cuentas
  // anteriores al prospecto. Nunca debe bloquear el checkout.
  const supabaseAdmin = createAdminClient();
  try {
    await supabaseAdmin.rpc("atribuir_prospecto_a_usuario", { p_user_id: user.id });
  } catch (err) {
    console.error("No se pudo cruzar al usuario con prospectos de vendedor:", err);
  }

  const { data: perfil } = await supabase
    .from("users")
    .select("stripe_customer_id, referred_by, referido_por_socio_id, stripe_subscription_id, plan_status, billed_by_firma_id, plan, prueba_iniciada_at, prueba_hasta, plan_origen, vip_gracia_hasta")
    .eq("id", user.id)
    .maybeSingle();

  // Clientes de VIP MD (migración 0243, 17 dic 2026): VICTOR Pro incluido, sin
  // Stripe ni prueba. Si pide Business, paga solo la diferencia (cupón = Pro).
  let cuponVipMd: string | null = null;
  const esVipMd = !perfil?.billed_by_firma_id && (perfil?.plan_origen === ORIGEN_VIP ? !perfil?.vip_gracia_hasta : await vipActivo(supabaseAdmin, user.email));
  if (esVipMd) {
    if (planPedido !== "proplus") {
      if (perfil?.plan_origen !== ORIGEN_VIP) await aplicarVip(supabaseAdmin, user.email!);
      const origenVip = req.headers.get("origin") || "https://www.victorcfo.com";
      return NextResponse.json({ url: `${origenVip}${returnTo}${returnTo.includes("?") ? "&" : "?"}pago=exitoso`, directo: true, vipMd: true });
    }
    cuponVipMd = await cuponVip(ciclo);
  }

  // Cliente que ya tiene una suscripción activa (18 oct 2026): NO se crea otra
  // — eso cobraba doble. Para subir o bajar de plan se usa
  // /api/stripe/cambiar-plan, que cambia el precio dentro de la misma
  // suscripción. (El cliente de una firma sin suscripción propia sí pasa: su
  // checkout "asumir plan" crea su primera suscripción.)
  if (perfil?.stripe_subscription_id && perfil.plan_status === "active" && !perfil.billed_by_firma_id) {
    return NextResponse.json(
      { error: "Ya tienes una suscripción activa. Cambia de plan desde Configuración.", code: "usar_cambiar_plan" },
      { status: 409 }
    );
  }

  // Ya está en su prueba (sin Stripe) y esto no es un "quiero pagar" explícito:
  // p. ej. la pantalla de "Preparando tu prueba" se disparó dos veces. No se le
  // manda a pagar por error; sigue a su cuenta.
  if (
    body?.pagar !== true &&
    perfil?.prueba_iniciada_at &&
    !perfil.stripe_subscription_id &&
    perfil.prueba_hasta &&
    new Date(perfil.prueba_hasta).getTime() > Date.now()
  ) {
    const origen = req.headers.get("origin") || "https://www.victorcfo.com";
    return NextResponse.json({ url: `${origen}${returnTo}${returnTo.includes("?") ? "&" : "?"}pago=exitoso`, directo: true });
  }

  // Si lo trajo un socio, hay que saber de qué TIPO es antes de decidir el
  // trial — ver el bloque de abajo (2 oct 2026, migración 0135). Se lee con
  // el cliente admin porque socios no tiene políticas de RLS (a propósito,
  // mismo patrón que referral_rewards).
  let socioTipo: string | null = null;
  if (perfil?.referido_por_socio_id) {
    const { data: socio } = await supabaseAdmin
      .from("socios")
      .select("tipo")
      .eq("id", perfil.referido_por_socio_id)
      .maybeSingle();
    socioTipo = socio?.tipo ?? null;
  }

  // Referido (30 agosto 2026, ajustado 4 sept 2026 — pedido de Joel: "que
  // los 2 sean iguales"; extendido 5 sept 2026 al Programa de Socios —
  // pedido de Joel: "que reciba su mes gratis... para que vea que es
  // real"). Si a este usuario lo trajo el link de OTRO usuario
  // (referred_by, migración 0031) O el código de un Embajador aprobado
  // (referido_por_socio_id con tipo cpa/influencer/otro, migración 0070),
  // paga el precio NORMAL de Core o Pro, pero con 30 días de trial — mismo
  // mecanismo para los dos planes y los dos programas, sin Price ID aparte
  // ni env vars nuevas.
  //
  // EXCEPCIÓN (2 oct 2026, migración 0135, pedido explícito de Joel: "no
  // quiero ya mes gratis... que entren al link del vendedor y compren como
  // cualquiera con 7 días de prueba"): un referido de un socio tipo
  // 'vendedor' específicamente YA NO recibe el mes gratis — paga como
  // cualquier cliente nuevo, con el trial estándar de 7 días de abajo. El
  // Embajador (cpa/influencer/otro) y el referido peer-to-peer SIGUEN
  // recibiendo los 30 días exactamente igual que siempre; esto solo afecta
  // al tipo 'vendedor'.
  const esReferidoPeerOEmbajador =
    // 1 nov 2026: todos los vendedores (vendedor/influencer/otro) pagan como
    // cualquier cliente nuevo, con 7 días de prueba; solo 'cpa' conserva los 30.
    !!perfil?.referred_by || (!!perfil?.referido_por_socio_id && socioTipo === "cpa");

  // Se confirmó que checkout.session.completed escribe plan_status="active"
  // e igual customer.subscription.updated trata "trialing" como "active",
  // así que el usuario referido queda con acceso completo desde que termina
  // el checkout, sin pagar nada el primer mes. Pro+ queda fuera a propósito
  // (ya no es autoservicio).
  // 22 oct 2026 (Joel: "quita eso del primer mes gratis pq tiene mucha ventaja
  // con el que entra a Core directo"): un usuario que ya está en plan GRATIS
  // y sube a Core/Pro NO recibe los 30 días; cae al trial estándar de 7 días
  // como cualquier cliente nuevo. El mes gratis queda solo para quien entra
  // directo a pagar por un link de referido.
  const esReferidoConTrial =
    esReferidoPeerOEmbajador && perfil?.plan !== "gratis" && (planPedido === "core" || planPedido === "pro");

  // Trial de 7 días para CUALQUIER primera suscripción (10 sept 2026,
  // pedido de Joel tras comparar con la competencia — Luna Money muestra
  // "FREE for 7 days" como titular antes de pedir pago; nuestra pantalla no
  // mencionaba trial en ningún lado). Se calcula por "primera suscripción"
  // (sin stripe_customer_id todavía), NO por si el usuario ya pagó antes —
  // así un usuario Core existente que sube a Pro desde el paywall NO recibe
  // otro trial (ya es cliente, cobrarle de una vez es lo correcto). Un
  // referido de vendedor (ver arriba) cae aquí igual que cualquier cliente
  // nuevo — 7 días, nunca 30.
  // 1 dic 2026: la prueba ya no crea cliente en Stripe, así que "ya usó su
  // prueba" se marca con prueba_iniciada_at. Quien ya la usó paga desde el día 1.
  const esPrimeraSuscripcion = !perfil?.stripe_customer_id && !perfil?.prueba_iniciada_at;
  let trialDias = esReferidoConTrial ? 30 : esPrimeraSuscripcion ? 7 : 0;
  if (cuponVipMd) trialDias = 0; // VIP MD: ya tiene Pro, Business se cobra desde hoy (solo la diferencia)

  // Prueba en Pro para todos (24 nov 2026, Joel: "vamos a llevarlos a todos a
  // plan PRO"): quien entra a la prueba de 7 días sin tarjeta escogiendo Core
  // tiene acceso de Pro DURANTE la prueba, para que VICTOR vea también sus
  // cuentas de negocio (en Core se esconden). El precio en Stripe sigue siendo
  // el de Core (el checkout dice "luego $14.99"), así que nunca se le cobra Pro
  // sin escogerlo: el acceso Pro lo da la metadata prueba_pro mientras la
  // suscripción está en "trialing" (ver webhook). Al final escoge su plan con
  // /api/stripe/activar-ya. Trading y el mes gratis de referidos, igual.
  const pruebaEnPro = planPedido === "core" && !conTrading && trialDias > 0 && !esReferidoConTrial;
  const plan = planPedido;
  const priceId = conTrading ? priceIdCoreTrading(ciclo) : priceIdPara(plan, ciclo);
  if (!priceId) {
    return NextResponse.json(
      { error: `Falta configurar el Price ID de Stripe para ${conTrading ? "core+trading" : plan}/${ciclo} en las variables de entorno.` },
      { status: 500 }
    );
  }

  // Crédito de referido pendiente de activación (25 sept 2026, migración
  // 0099) — si este usuario refirió gente mientras estaba en plan gratis y
  // esos referidos ya pagaron, tiene crédito acumulado sin canjear (ver
  // procesarCreditoReferido en el webhook). Se convierte en días extra de
  // trial AQUÍ, en vez de como balance de Stripe, porque hasta este momento
  // no existía stripe_customer_id al cual aplicárselo. Se SUMA al trial que
  // ya tocara (no lo reemplaza) — un referido-con-trial que además trajo
  // gente en su época gratis se lleva los dos beneficios. Usa el cliente
  // admin porque referral_rewards no tiene políticas de RLS (a propósito,
  // ver migración 0062) — mismo patrón que app/dashboard/config/page.tsx.
  // (supabaseAdmin ya se creó arriba para leer el tipo de socio.)
  const { data: creditosPendientes } = await supabaseAdmin
    .from("referral_rewards")
    .select("id, credit_cents")
    .eq("referrer_id", user.id)
    .eq("pendiente_activacion", true)
    .is("redeemed_at", null)
    .gte("expires_at", new Date().toISOString());

  let idsCreditosCanjeados: string[] = [];
  if (creditosPendientes && creditosPendientes.length > 0) {
    const totalCreditoCentavos = creditosPendientes.reduce((sum, c) => sum + Number(c.credit_cents), 0);
    try {
      // El precio mensual real del plan elegido, sin importar si el usuario
      // escogió ciclo anual — un crédito de "un mes" siempre vale un mes,
      // nunca 1/12 de año, para que sea fácil de explicar en el correo.
      const precioMensualId = conTrading ? priceIdCoreTrading("mensual") : priceIdPara(plan, "mensual");
      if (precioMensualId) {
        const precioMensual = await getStripe().prices.retrieve(precioMensualId);
        const montoMensual = precioMensual.unit_amount ?? 0;
        if (montoMensual > 0) {
          const mesesGanados = Math.floor(totalCreditoCentavos / montoMensual);
          if (mesesGanados > 0) {
            trialDias += mesesGanados * 30;
            idsCreditosCanjeados = creditosPendientes.map((c) => c.id);
          }
        }
      }
    } catch (err) {
      console.error("No se pudo convertir el crédito de referido pendiente a días de trial:", err);
    }
  }

  const origin = req.headers.get("origin") || "https://www.victorcfo.com";
  const separadorReturn = returnTo.includes("?") ? "&" : "?";
  const separadorCancel = cancelTo.includes("?") ? "&" : "?";

  // Meta Conversions API (22 sept 2026) — se capturan aquí porque este es el
  // único momento en que hay una request real del navegador del usuario de
  // la que leer las cookies _fbp/_fbc y la IP/user-agent reales. Para
  // cuando Stripe llama al webhook de checkout.session.completed, ya no hay
  // navegador — solo el servidor de Stripe — así que sin guardar esto ahora
  // en metadata, el evento de Purchase llegaría a Meta sin poder
  // emparejarse bien con la sesión de anuncio que originó el clic.
  const fbp = req.cookies.get("_fbp")?.value;
  const fbc = req.cookies.get("_fbc")?.value;
  const metaIp = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || undefined;
  const metaUa = req.headers.get("user-agent")?.slice(0, 490) || undefined;
  const metaMetadata = {
    ...(fbp ? { fbp } : {}),
    ...(fbc ? { fbc } : {}),
    ...(metaIp ? { meta_ip: metaIp } : {}),
    ...(metaUa ? { meta_ua: metaUa } : {}),
  };

  try {
    // Prueba de 7 días SIN tarjeta para todos los planes (24 nov 2026, Joel:
    // "sera que entren gratis"; antes solo Trading). Stripe no pide tarjeta y, si
    // al terminar no la agregó, cancela solo. El mes gratis de referidos sigue
    // pidiendo tarjeta. Durante la prueba la IA tiene tope de $7 (lib/limites-ia).
    const sinTarjeta = trialDias > 0 && !esReferidoConTrial;

    // Prueba DIRECTA, sin pasar por Stripe Checkout (1 dic 2026, Joel: "se
    // supone que una persona pueda entrar de una vez con lo que se le
    // promete"). La página de Stripe era un paso más donde la gente se iba
    // (registros del 30 nov y 1 dic quedaron incompletos). Como la prueba no
    // pide tarjeta, se crea la suscripción en prueba aquí mismo y la cuenta
    // queda activa al instante, igual que haría el webhook de
    // checkout.session.completed. Al terminar la prueba sin tarjeta, Stripe la
    // cancela sola. Las altas con cobro siguen por Checkout (abajo).
    // 1 dic 2026 (Joel: "registro con nosotros (sin Stripe), luego si decide
    // pagar pues Stripe desde el momento"): la prueba ya NO crea cliente ni
    // suscripción en Stripe. Vive solo aquí (prueba_hasta); el cron
    // /api/cron/fin-pruebas la baja a Gratis al vencer, y si decide pagar,
    // /api/stripe/activar-ya lo manda a Stripe y se le cobra desde ese día.
    if (sinTarjeta) {
      const ahoraMs = Date.now();
      const hasta = new Date(ahoraMs + trialDias * 86_400_000);
      const datos: Record<string, unknown> = {
        plan_status: "active",
        plan: pruebaEnPro ? "pro" : plan,
        prueba_hasta: hasta.toISOString(),
        prueba_iniciada_at: new Date(ahoraMs).toISOString(),
        prueba_vencida_at: null,
        prueba_vencida_rec: null,
        firma_gracia_hasta: null,
        firma_liberado_de_id: null,
        ciclo_inicio: new Date(ahoraMs).toISOString().slice(0, 10),
        ciclo_fin: hasta.toISOString().slice(0, 10),
      };
      if (conTrading) {
        datos.trading_incluido = true;
        datos.trading_activo = true;
      }
      await supabaseAdmin.from("users").update(datos).eq("id", user.id);

      if (idsCreditosCanjeados.length > 0) {
        await supabaseAdmin.from("referral_rewards").update({ redeemed_at: new Date().toISOString() }).in("id", idsCreditosCanjeados);
      }

      try {
        const { data: u } = await supabaseAdmin.from("users").select("email, full_name, plan").eq("id", user.id).maybeSingle();
        if (u?.email) {
          await sendWelcomeEmail({ toEmail: u.email, toName: u.full_name, plan: (u.plan as "core" | "pro" | "proplus") ?? "core" });
        }
      } catch (err) {
        console.error("No se pudo enviar el correo de bienvenida de la prueba:", err);
      }

      return NextResponse.json({ url: `${origin}${returnTo}${separadorReturn}pago=exitoso`, directo: true });
    }

    const session = await getStripe().checkout.sessions.create({
      mode: "subscription",
      line_items: [{ price: priceId, quantity: 1 }],
      client_reference_id: user.id,
      customer: perfil?.stripe_customer_id || undefined,
      customer_email: perfil?.stripe_customer_id ? undefined : user.email,
      metadata: { supabase_user_id: user.id, plan: pruebaEnPro ? "pro" : plan, plan_elegido: planPedido, ciclo, ...(conTrading ? { trading: "1" } : {}), ...metaMetadata },
      subscription_data: {
        metadata: { supabase_user_id: user.id, plan, plan_elegido: planPedido, ciclo, ...(conTrading ? { trading: "1" } : {}), ...(pruebaEnPro ? { prueba_pro: "1" } : {}) },
        ...(trialDias > 0 ? { trial_period_days: trialDias } : {}),
        // Trading (23 nov 2026): la prueba empieza SIN tarjeta. Si al final no
        // la agregó, la suscripción se cancela sola (no se cobra nada).
        ...(sinTarjeta ? { trial_settings: { end_behavior: { missing_payment_method: "cancel" as const } } } : {}),
      },
      ...(sinTarjeta ? { payment_method_collection: "if_required" as const } : {}),
      success_url: `${origin}${returnTo}${separadorReturn}pago=exitoso`,
      cancel_url: `${origin}${cancelTo}${separadorCancel}plan=${planPedido}&ciclo=${ciclo}`,
      // Stripe no deja combinar un cupón fijo con códigos promocionales.
      ...(cuponVipMd ? { discounts: [{ coupon: cuponVipMd }] } : { allow_promotion_codes: true }),
    });

    // Marcar los créditos pendientes como canjeados AHORA que el checkout
    // se creó de verdad — si la persona abandona el checkout sin pagar, el
    // trial nunca se activa igual (Stripe no confirma nada hasta que hay
    // método de pago real), pero ya gastamos el crédito. Riesgo aceptado a
    // propósito: es el mismo comportamiento que un cupón de un solo uso en
    // cualquier tienda — si lo generas y no lo usas, se perdió. Evita el
    // caso peor (que alguien reintente el checkout una y otra vez sumando
    // el mismo crédito varias veces al trial).
    if (idsCreditosCanjeados.length > 0) {
      await supabaseAdmin
        .from("referral_rewards")
        .update({ redeemed_at: new Date().toISOString() })
        .in("id", idsCreditosCanjeados);
    }

    return NextResponse.json({ url: session.url });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "No se pudo iniciar el pago con Stripe." },
      { status: 500 }
    );
  }
}
