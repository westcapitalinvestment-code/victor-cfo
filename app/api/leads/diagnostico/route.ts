import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { armarCorreoLead, enviarCorreoLead } from "@/lib/email-leads";

// Diagnóstico de fugas web (4 dic 2026, Joel). La página pública
// /fugas/diagnostico manda { email, nombre?, puntos, gastos?, web? } cuando el
// dueño termina las 5 preguntas y deja su correo. Se guarda en leads_meta con
// anuncio "Fugas diagnóstico web" para que siga la serie de correos de negocio
// (correo 1 al momento; el cron /api/cron/leads-meta manda el 2 y el 3).
// Es público: campo trampa "web" contra bots y límite por IP en memoria.
const ANUNCIO = "Fugas diagnóstico web";
const RANGOS = ["<100k", "100k-250k", "250k-500k", "500k-1m", ">1m"];

const intentos = new Map<string, number[]>();
function demasiados(ip: string): boolean {
  const ahora = Date.now();
  const lista = (intentos.get(ip) || []).filter((t) => ahora - t < 10 * 60 * 1000);
  lista.push(ahora);
  intentos.set(ip, lista);
  if (intentos.size > 5000) intentos.clear();
  return lista.length > 5;
}

export async function POST(req: NextRequest) {
  const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "sin-ip";
  if (demasiados(ip)) return NextResponse.json({ error: "Intenta de nuevo en unos minutos." }, { status: 429 });

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Datos inválidos." }, { status: 400 });
  }
  const txt = (k: string, max = 120) => (typeof body[k] === "string" ? (body[k] as string).trim().slice(0, max) : "");
  // Campo trampa: una persona nunca lo llena (está escondido).
  if (txt("web")) return NextResponse.json({ ok: true });

  const email = txt("email", 200).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return NextResponse.json({ error: "Revisa tu email." }, { status: 400 });
  const puntos = Math.max(0, Math.min(5, Number(body.puntos) || 0));
  const gastos = RANGOS.includes(txt("gastos")) ? txt("gastos") : "";

  const admin = createAdminClient();
  const { data: existe } = await admin.from("leads_meta").select("id").eq("email", email).maybeSingle();
  if (existe) return NextResponse.json({ ok: true });

  const { data: usuario } = await admin.from("users").select("id").eq("email", email).maybeSingle();
  const { data: lead, error } = await admin
    .from("leads_meta")
    .insert({
      email,
      nombre: txt("nombre") || null,
      anuncio: ANUNCIO,
      formulario: `diagnostico · ${puntos}/5 en riesgo${gastos ? ` · gastos ${gastos}` : ""}`,
      detenido_razon: usuario ? "es_usuario" : null,
    })
    .select("id, nombre, anuncio")
    .single();
  if (error || !lead) return NextResponse.json({ error: "No se pudo guardar. Intenta de nuevo." }, { status: 500 });
  if (usuario) return NextResponse.json({ ok: true, ya_usuario: true });

  const { data: cfg } = await admin.from("mkt_config").select("direccion_fisica").eq("id", 1).maybeSingle();
  const msg = armarCorreoLead(1, { nombre: lead.nombre, anuncio: lead.anuncio });
  const r = await enviarCorreoLead({ to: email, leadId: lead.id, ...msg, direccionFisica: String(cfg?.direccion_fisica || "") });
  await admin
    .from("leads_meta")
    .update(r.sent ? { paso: 1, ultimo_envio_at: new Date().toISOString() } : { errores: 1, ultimo_error: r.reason ?? "Error" })
    .eq("id", lead.id);
  return NextResponse.json({ ok: true });
}
