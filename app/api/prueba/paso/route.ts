import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { PASOS_MANUALES } from "@/lib/ruta-prueba";

// Marca como hecho un paso de la guía de la prueba que no se puede detectar
// solo (preguntarle algo a VICTOR, ver el reporte de fugas). 5 dic 2026.
export async function POST(req: Request) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });

  const body = (await req.json().catch(() => ({}))) as { paso?: string };
  const paso = body.paso ?? "";
  if (!(PASOS_MANUALES as readonly string[]).includes(paso)) return NextResponse.json({ error: "Paso inválido" }, { status: 400 });

  const admin = createAdminClient();
  const { data: u } = await admin.from("users").select("prueba_guia").eq("id", user.id).maybeSingle();
  const guia = ((u?.prueba_guia ?? {}) as { hechos?: Record<string, string> } & Record<string, unknown>) || {};
  const hechos = { ...(guia.hechos ?? {}) };
  if (!hechos[paso]) hechos[paso] = new Date().toISOString();
  await admin.from("users").update({ prueba_guia: { ...guia, hechos } }).eq("id", user.id);
  return NextResponse.json({ ok: true });
}
