import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getStripe } from "@/lib/stripe";
import { planRecomendado } from "@/lib/plan-recomendado";

// GET /api/plan-recomendado — para la pantalla de prueba vencida (28 nov 2026).
// Devuelve el plan sugerido según el uso y si lo que se canceló fue su prueba
// de 7 días (terminó sin tarjeta). El webhook borra prueba_hasta al cancelar,
// así que se confirma con la suscripción en Stripe: terminó justo al final del trial.
export async function GET() {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });

  const admin = createAdminClient();
  const { data: perfil } = await admin.from("users").select("plan_status, stripe_subscription_id").eq("id", user.id).maybeSingle();

  let pruebaVencida = false;
  if (perfil?.plan_status === "cancelled" && perfil.stripe_subscription_id) {
    try {
      const sub = await getStripe().subscriptions.retrieve(perfil.stripe_subscription_id);
      const fin = sub.ended_at ?? sub.canceled_at;
      pruebaVencida = !!sub.trial_end && !!fin && fin >= sub.trial_end - 3600 && fin - sub.trial_end < 2 * 86_400;
    } catch {
      pruebaVencida = false;
    }
  }
  const rec = await planRecomendado(admin, user.id);
  return NextResponse.json({ ...rec, pruebaVencida });
}
