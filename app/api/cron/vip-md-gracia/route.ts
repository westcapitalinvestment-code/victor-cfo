import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { procesarGraciaVip } from "@/lib/vip-md";

// Cron diario (17 dic 2026): médicos que dejaron de ser clientes de VIP MD.
// Avisos del día 10 y 14; el día 16 baja a Gratis si no pagó su plan, o le
// quita el cupón de VIP si ya pagaba Business. Ver lib/vip-md.ts.
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const secreto = process.env.CRON_SECRET;
  if (!secreto || req.headers.get("authorization") !== `Bearer ${secreto}`) {
    return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  }
  try {
    const r = await procesarGraciaVip(createAdminClient());
    console.log("[vip-md-gracia]", JSON.stringify(r));
    return NextResponse.json({ ok: true, ...r });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Error" }, { status: 500 });
  }
}
