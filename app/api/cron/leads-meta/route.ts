import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { armarCorreoLead, enviarCorreoLead, ESPERA_DIAS, PASOS_TOTAL } from "@/lib/email-leads";

// Cron diario: correos 2 y 3 a los leads de Facebook/Instagram que todavía no
// se registraron (4 dic 2026). Se detiene si ya es usuario, se dio de baja o
// tuvo 3 errores seguidos.
export const maxDuration = 300;
const DIA = 86400000;
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function GET(req: NextRequest) {
  const secreto = process.env.CRON_SECRET;
  if (!secreto || req.headers.get("authorization") !== `Bearer ${secreto}`) {
    return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  }
  const admin = createAdminClient();
  const { data: cfg } = await admin.from("mkt_config").select("direccion_fisica").eq("id", 1).maybeSingle();
  const direccion = String(cfg?.direccion_fisica || "").trim();
  if (!direccion) return NextResponse.json({ omitido: "Falta dirección física en mkt_config." });

  const { data: candidatos } = await admin
    .from("leads_meta")
    .select("id, email, nombre, anuncio, paso, ultimo_envio_at, errores")
    .is("baja_at", null)
    .is("detenido_razon", null)
    .gte("paso", 1)
    .lt("paso", PASOS_TOTAL)
    .lt("errores", 3)
    .order("created_at")
    .limit(200);

  const ahora = Date.now();
  const toca = (candidatos ?? []).filter((c) => {
    const sig = (c.paso + 1) as 2 | 3;
    const ultimo = c.ultimo_envio_at ? new Date(c.ultimo_envio_at).getTime() : 0;
    return ahora - ultimo >= ESPERA_DIAS[sig] * DIA;
  });
  if (!toca.length) return NextResponse.json({ enviados: 0 });

  const { data: usuarios } = await admin.from("users").select("email").in("email", toca.map((c) => c.email));
  const esUsuario = new Set((usuarios ?? []).map((u) => String(u.email).toLowerCase()));

  let enviados = 0, errores = 0, detenidos = 0;
  for (const c of toca) {
    if (esUsuario.has(c.email.toLowerCase())) {
      detenidos++;
      await admin.from("leads_meta").update({ detenido_razon: "es_usuario" }).eq("id", c.id);
      continue;
    }
    const paso = (c.paso + 1) as 2 | 3;
    const msg = armarCorreoLead(paso, { nombre: c.nombre, anuncio: c.anuncio });
    const r = await enviarCorreoLead({ to: c.email, leadId: c.id, ...msg, direccionFisica: direccion });
    if (r.sent) {
      enviados++;
      await admin.from("leads_meta").update({ paso, ultimo_envio_at: new Date().toISOString(), errores: 0, ultimo_error: null }).eq("id", c.id);
    } else {
      errores++;
      const n = (c.errores ?? 0) + 1;
      await admin.from("leads_meta").update({ errores: n, ultimo_error: r.reason ?? "Error", ...(n >= 3 ? { detenido_razon: "demasiados_errores" } : {}) }).eq("id", c.id);
    }
    await espera(1500 + Math.random() * 1500);
  }
  return NextResponse.json({ enviados, errores, detenidos });
}
