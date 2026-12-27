import { NextRequest, NextResponse } from "next/server";
import { actualizarBrujula } from "@/lib/brujula/motor";

// Cron diario de la Brújula Económica (27 dic 2026) — 10:45 AM en PR (14:45 UTC), después de que
// salen los datos de las 8:30 AM del Este (9:30 AM PR) y FRED los publica. Los lunes además escribe el
// resumen de la semana. Misma protección que los demás crons: Authorization con CRON_SECRET.
export const maxDuration = 300;

export async function GET(req: NextRequest) {
  const secreto = process.env.CRON_SECRET;
  if (!secreto || req.headers.get("authorization") !== `Bearer ${secreto}`) {
    return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  }
  try {
    const r = await actualizarBrujula({ avisos: true });
    return NextResponse.json(r);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Error actualizando la Brújula." }, { status: 500 });
  }
}
