import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { esFounder } from "@/lib/founder";
import { enviar, type Correo } from "@/lib/nurture-prueba";

// Reenganche manual de usuarios que se registraron y no usaron VICTOR
// (5 dic 2026, Joel). Solo el founder. Dos acciones, una persona por llamada:
//   - "activar": ya tenía acceso (plan Gratis) → se le abre la prueba de Pro de
//     7 días (igual que un registro nuevo) y se le avisa por correo. Desde ahí
//     le llegan solos los correos diarios de la guía y al vencer baja a Gratis.
//   - "invitar": nunca llegó a entrar → solo un correo para que entre; al entrar,
//     el middleware le arranca su prueba (Pro, o Core + Trading si vino por Trading).
//     No se toca su cuenta (Joel: activársela sin que entre sería invadir).
const DIA = 86_400_000;

const BENEFICIOS = [
  "Tus tarjetas: sube el estado de cuenta en PDF o conéctalas (es de solo lectura, VICTOR no puede mover tu dinero). VICTOR te dice en qué fecha sales de la deuda y cuál pagar primero.",
  "Tus metas: un fondo de emergencia, un viaje o salir de una tarjeta, con cuánto separar cada mes.",
  "Tus documentos y citas: licencia, marbete y seguros, con aviso antes de que venzan.",
];

function correo(tipo: "activar" | "invitar" | "trading", nombre: string): Correo {
  if (tipo === "activar")
    return {
      asunto: `${nombre}, te activamos VICTOR Pro por 7 días`,
      titulo: "Tienes 7 días de VICTOR Pro",
      parrafos: [
        "Hace un tiempo creaste tu cuenta en VICTOR y queremos que veas todo lo que puede hacer por ti. Desde hoy tienes 7 días de VICTOR Pro, sin tarjeta y sin compromiso.",
        "Tres cosas para probar esta semana:",
        ...BENEFICIOS.map((b) => "• " + b),
        "Pregúntale lo que quieras en el chat: es tu director financiero personal.",
        "Si al final de los 7 días no activas un plan, tu cuenta sigue en el plan básico sin ningún cargo.",
      ],
      cta: "Entrar a VICTOR",
      path: "/dashboard",
    };
  if (tipo === "invitar")
    return {
      asunto: `${nombre}, tu VICTOR te está esperando`,
      titulo: "Empieza tus 7 días de VICTOR Pro",
      parrafos: [
        "Creaste tu cuenta en VICTOR pero no llegaste a entrar. Entra con tu correo y contraseña y empiezan tus 7 días de VICTOR Pro, sin tarjeta y sin compromiso.",
        "Tres cosas para probar esta semana:",
        ...BENEFICIOS.map((b) => "• " + b),
        "Si no recuerdas tu contraseña, en la pantalla de entrar dale “¿Olvidaste tu contraseña?”.",
        "Si al final de los 7 días no activas un plan, tu cuenta sigue en el plan básico sin ningún cargo.",
      ],
      cta: "Entrar a VICTOR",
      path: "/login",
    };
  return {
    asunto: `${nombre}, activa tu guardián de trading por 7 días`,
    titulo: "Empieza tus 7 días de VICTOR Trading",
    parrafos: [
      "Te registraste para VICTOR Trading pero no llegaste a entrar. Entra con tu correo y contraseña y empiezan tus 7 días, sin tarjeta y sin compromiso.",
      "Lo que vas a tener:",
      "• El guardián en MetaTrader 5: tus reglas (pérdida máxima del día, lote, cantidad de trades y horario) se cumplen solas, aunque el mercado te tiente.",
      "• Tu bitácora y estadísticas, que se llenan solas con cada operación.",
      "• VICTOR en el chat, que analiza tus resultados contigo y te ayuda a ajustar tus reglas.",
      "VICTOR no da consejos de inversión ni promete ganancias: te ayuda a proteger tu capital con disciplina.",
      "Si no recuerdas tu contraseña, en la pantalla de entrar dale “¿Olvidaste tu contraseña?”. Si al final de los 7 días no activas tu plan, tu cuenta sigue en el plan básico sin ningún cargo.",
    ],
    cta: "Entrar a VICTOR",
    path: "/login",
  };
}

export async function POST(req: Request) {
  const { data: { user } } = await createClient().auth.getUser();
  if (!user || !esFounder(user.email)) return NextResponse.json({ error: "No autorizado." }, { status: 403 });

  const body = (await req.json().catch(() => null)) as { email?: string; accion?: string; enviar?: boolean } | null;
  const email = (body?.email || "").trim().toLowerCase();
  const accion = body?.accion;
  if (!email || (accion !== "activar" && accion !== "invitar")) return NextResponse.json({ error: "Falta email o acción (activar | invitar)." }, { status: 400 });

  const admin = createAdminClient();
  const { data: u } = await admin
    .from("users")
    .select("id, email, full_name, plan, plan_status, prueba_hasta, prueba_vencida_at, stripe_subscription_id, registro_trading")
    .ilike("email", email)
    .maybeSingle();
  if (!u) return NextResponse.json({ error: "No existe ese usuario." }, { status: 404 });

  const nombre = (u.full_name || "").trim().split(/\s+/)[0] || "Hola";
  const nombreBonito = nombre.charAt(0).toUpperCase() + nombre.slice(1).toLowerCase();

  if (accion === "activar") {
    if (u.plan !== "gratis" || u.stripe_subscription_id) return NextResponse.json({ error: `No está en plan Gratis (plan=${u.plan}).` }, { status: 409 });
    if (u.prueba_hasta && new Date(u.prueba_hasta as string).getTime() > Date.now()) return NextResponse.json({ error: "Ya está en prueba." }, { status: 409 });
    const ahora = Date.now();
    const hasta = new Date(ahora + 7 * DIA);
    const { error } = await admin
      .from("users")
      .update({
        plan: "pro",
        plan_status: "active",
        prueba_hasta: hasta.toISOString(),
        prueba_iniciada_at: new Date(ahora).toISOString(),
        prueba_vencida_at: null,
        prueba_vencida_rec: null,
        ciclo_inicio: new Date(ahora).toISOString().slice(0, 10),
        ciclo_fin: hasta.toISOString().slice(0, 10),
        ruta_prueba: "personal",
      })
      .eq("id", u.id);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const tipo = accion === "activar" ? "activar" : u.registro_trading ? "trading" : "invitar";
  const c = correo(tipo, nombreBonito);
  if (body?.enviar === false) return NextResponse.json({ ok: true, tipo, correo: c });
  const r = await enviar({ id: u.id, email: u.email, full_name: u.full_name, plan: u.plan, prueba_hasta: null }, c);
  return NextResponse.json({ ok: r.sent, tipo, razon: r.reason ?? null });
}
