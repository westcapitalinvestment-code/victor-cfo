import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { esFounder } from "@/lib/founder";
import { actualizarBrujula } from "@/lib/brujula/motor";

// Botón "Actualizar ahora" de la Brújula. Solo el founder. No manda pushes (ya estás mirando la
// pantalla), pero sí escribe el resumen semanal si todavía no hay uno de esta semana.
export const maxDuration = 300;

export async function POST() {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user || !esFounder(user.email)) return NextResponse.json({ error: "No autorizado." }, { status: 403 });
  try {
    const r = await actualizarBrujula({ avisos: false, forzarResumen: true });
    return NextResponse.json(r);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Error actualizando la Brújula." }, { status: 500 });
  }
}
