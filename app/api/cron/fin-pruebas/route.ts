import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { bajarAGratisPorFinDePrueba } from "@/lib/fin-prueba";

// Fin de las pruebas de 7 días sin Stripe (1 dic 2026, Joel). Cada hora: quien
// tiene la prueba vencida y no pagó (sin suscripción) baja al plan Gratis, se
// apaga su guardián y le llega el correo con el plan recomendado.
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const secreto = process.env.CRON_SECRET;
  if (!secreto || req.headers.get("authorization") !== `Bearer ${secreto}`) {
    return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  }
  const admin = createAdminClient();
  const { data: vencidos, error } = await admin
    .from("users")
    .select("id")
    .lt("prueba_hasta", new Date().toISOString())
    .not("prueba_iniciada_at", "is", null)
    .is("stripe_subscription_id", null)
    .neq("plan", "gratis")
    .limit(200);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  let bajados = 0;
  const fallos: Record<string, string> = {};
  for (const u of vencidos ?? []) {
    try {
      if (await bajarAGratisPorFinDePrueba(admin, u.id as string, null)) bajados++;
    } catch (err) {
      fallos[u.id as string] = err instanceof Error ? err.message : "Error";
    }
  }
  console.log("[fin-pruebas]", JSON.stringify({ revisados: vencidos?.length ?? 0, bajados, fallos }));
  return NextResponse.json({ ok: true, revisados: vencidos?.length ?? 0, bajados, fallos });
}
