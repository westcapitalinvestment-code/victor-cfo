import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { aplicarVip, iniciarGraciaVip, normEmail } from "@/lib/vip-md";

// El portal de VIP MD avisa aquí cuándo un médico es (o deja de ser) cliente
// de VIP (migración 0243, 17 dic 2026). Servidor a servidor, con la clave
// compartida VIP_MD_SECRET (Authorization: Bearer ...). Sin datos de pacientes:
// solo el email con el que el médico entra a VICTOR y su nombre.
//   POST { email, nombre?, activo: true }  → Pro incluido (o cupón si ya paga Business)
//   POST { email, activo: false }          → 15 días de gracia y aviso
//   GET  ?email=...                         → estado, para que el portal lo muestre
function autorizado(req: NextRequest) {
  const secreto = process.env.VIP_MD_SECRET || "";
  const dado = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (secreto.length < 24 || dado.length !== secreto.length) return false;
  return timingSafeEqual(Buffer.from(dado), Buffer.from(secreto));
}
const emailValido = (e: unknown): e is string => typeof e === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e.trim()) && e.length <= 200;

export async function POST(req: NextRequest) {
  if (!autorizado(req)) return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  const body = await req.json().catch(() => null);
  if (!emailValido(body?.email) || typeof body?.activo !== "boolean") return NextResponse.json({ error: "Falta el email o activo." }, { status: 400 });
  const email = normEmail(body.email);
  const nombre = typeof body.nombre === "string" ? body.nombre.slice(0, 120) : null;
  const admin = createAdminClient();
  const ahora = new Date().toISOString();

  if (body.activo) {
    const { error } = await admin.from("cuentas_vip_md").upsert({ email, nombre, activo: true, baja_at: null, actualizado_at: ahora }, { onConflict: "email" });
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    const cuenta = await aplicarVip(admin, email);
    return NextResponse.json({ ok: true, cuenta });
  }
  const { error } = await admin.from("cuentas_vip_md").update({ activo: false, baja_at: ahora, actualizado_at: ahora }).eq("email", email);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const cuenta = await iniciarGraciaVip(admin, email);
  return NextResponse.json({ ok: true, cuenta });
}

export async function GET(req: NextRequest) {
  if (!autorizado(req)) return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  const email = req.nextUrl.searchParams.get("email");
  if (!emailValido(email)) return NextResponse.json({ error: "Falta el email." }, { status: 400 });
  const admin = createAdminClient();
  const [{ data: fila }, { data: u }] = await Promise.all([
    admin.from("cuentas_vip_md").select("activo, desde, baja_at").eq("email", normEmail(email)).maybeSingle(),
    admin.from("users").select("plan, plan_origen, vip_gracia_hasta").ilike("email", normEmail(email)).maybeSingle(),
  ]);
  return NextResponse.json({ ok: true, lista: fila ?? null, cuenta: u ? { plan: u.plan, incluido: u.plan_origen === "vip_md", graciaHasta: u.vip_gracia_hasta } : null });
}
