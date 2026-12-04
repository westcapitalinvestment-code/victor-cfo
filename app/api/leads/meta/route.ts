import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { armarCorreoLead, enviarCorreoLead } from "@/lib/email-leads";

// Recibe un lead de los formularios de Facebook/Instagram (Lead Ads) vía Make.com
// (4 dic 2026). Make hace POST con header "Authorization: Bearer <LEADS_SECRET>"
// y JSON { email, nombre?, telefono?, anuncio?, formulario?, lead_id? }.
// Guarda el lead en leads_meta y envía el correo 1 al momento (el resto lo hace
// el cron /api/cron/leads-meta). Si ya es usuario o ya existe, no envía nada.
function autorizado(req: NextRequest): boolean {
  const secreto = process.env.LEADS_SECRET;
  if (!secreto) return false;
  const a = Buffer.from(req.headers.get("authorization") || "");
  const b = Buffer.from(`Bearer ${secreto}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(req: NextRequest) {
  if (!autorizado(req)) return NextResponse.json({ error: "No autorizado." }, { status: 401 });

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido." }, { status: 400 });
  }
  const txt = (k: string) => (typeof body[k] === "string" ? (body[k] as string).trim() : "");
  const email = txt("email").toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return NextResponse.json({ error: "Email inválido." }, { status: 400 });

  const admin = createAdminClient();
  const { data: existe } = await admin.from("leads_meta").select("id").eq("email", email).maybeSingle();
  if (existe) return NextResponse.json({ ok: true, duplicado: true });

  const { data: usuario } = await admin.from("users").select("id").eq("email", email).maybeSingle();
  const { data: lead, error } = await admin
    .from("leads_meta")
    .insert({
      email,
      nombre: txt("nombre") || null,
      telefono: txt("telefono") || null,
      anuncio: txt("anuncio") || null,
      formulario: txt("formulario") || null,
      meta_lead_id: txt("lead_id") || null,
      detenido_razon: usuario ? "es_usuario" : null,
    })
    .select("id, nombre, anuncio")
    .single();
  if (error || !lead) return NextResponse.json({ error: error?.message ?? "No se pudo guardar." }, { status: 500 });
  if (usuario) return NextResponse.json({ ok: true, ya_usuario: true });

  const { data: cfg } = await admin.from("mkt_config").select("direccion_fisica").eq("id", 1).maybeSingle();
  const msg = armarCorreoLead(1, { nombre: lead.nombre, anuncio: lead.anuncio });
  const r = await enviarCorreoLead({ to: email, leadId: lead.id, ...msg, direccionFisica: String(cfg?.direccion_fisica || "") });
  await admin
    .from("leads_meta")
    .update(r.sent ? { paso: 1, ultimo_envio_at: new Date().toISOString() } : { errores: 1, ultimo_error: r.reason ?? "Error" })
    .eq("id", lead.id);
  return NextResponse.json({ ok: true, enviado: r.sent, ...(r.sent ? {} : { razon: r.reason }) });
}
