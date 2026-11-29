import type { SupabaseClient } from "@supabase/supabase-js";

// Plan recomendado según lo que la persona USÓ en VICTOR (28 nov 2026, Joel:
// "cuando vuelva… el plan que se le recomienda por lo que se pudo saber del
// tiempo que lo utilizó"). Lo usan la pantalla de prueba vencida
// (/registro/completar-pago) y "Gestionar mi plan" durante la prueba.
//   - Business: no por cuántos negocios, sino por lo que usaría de UN negocio
//     (Joel, 28 nov): si Pro + los addons que ya usó (Pagos a suplidores,
//     Administrador) cuesta lo mismo o más que Business.
//     Las preguntas finas (nómina, técnicos…) las hace VICTOR en el chat.
//   - cuenta o negocio registrado       → Pro (incluye Trading)
//   - usó el guardián de trading        → Core + Trading
//   - solo lo personal                  → Core
export type PlanRecomendado = {
  plan: "core" | "pro" | "proplus";
  trading: boolean;
  razon: string;
};

export async function planRecomendado(admin: SupabaseClient, userId: string): Promise<PlanRecomendado> {
  const contar = async (tabla: string, extra?: (q: any) => any) => {
    let q = admin.from(tabla).select("owner_id", { count: "exact", head: true }).eq("owner_id", userId);
    if (extra) q = extra(q);
    const { count } = await q;
    return count ?? 0;
  };
  const [negocios, plaidNeg, manualNeg, cuentasTrading, perfil, suplidores, admins] = await Promise.all([
    contar("business_entities"),
    contar("plaid_accounts", (q) => q.eq("es_negocio", true)),
    contar("manual_accounts", (q) => q.eq("es_negocio", true)),
    contar("trading_accounts"),
    admin.from("users").select("trading_activo").eq("id", userId).maybeSingle(),
    contar("vendors"),
    contar("admin_invitations"),
  ]).catch(() => [0, 0, 0, 0, { data: null }, 0, 0] as const);

  const usaTrading = cuentasTrading > 0;
  const trading = usaTrading || !!(perfil as { data: { trading_activo?: boolean } | null })?.data?.trading_activo;

  // Precios de lista (confirmados en el manual, 28 nov 2026).
  const PRO = 49.99, BUSINESS = 99.99;
  const addons: string[] = [];
  let costo = PRO;
  if (suplidores > 0) { costo += 24.99; addons.push("Pagos a suplidores"); }
  if (admins > 0) { costo += 20; addons.push("Administrador"); }
  if (costo >= BUSINESS - 10) // casi lo mismo: Business trae además nómina y técnicos
    return {
      plan: "proplus",
      trading: false,
      razon: `Usaste ${addons.join(", ")}: con Pro + addons serían ~$${costo.toFixed(2)}/mes, y Business ($99.99) ya los incluye junto con nómina y técnicos.`,
    };
  if (negocios > 0 || plaidNeg + manualNeg > 0)
    return {
      plan: "pro",
      trading: false,
      razon: "Usaste VICTOR con tu negocio además de lo personal: Pro separa los dos" + (trading ? " e incluye Trading." : "."),
    };
  if (usaTrading)
    return { plan: "core", trading: true, razon: "Usaste el guardián de trading: Core + Trading es lo tuyo." };
  return { plan: "core", trading: false, razon: "Usaste VICTOR para tus finanzas personales: Core es lo que necesitas." };
}
