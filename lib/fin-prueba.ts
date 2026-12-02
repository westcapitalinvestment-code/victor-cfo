import type Stripe from "stripe";
import type { SupabaseClient } from "@supabase/supabase-js";
import { plaidClient } from "@/lib/plaid";
import { decryptSecret } from "@/lib/crypto";
import { planRecomendado } from "@/lib/plan-recomendado";
import { enviarCorreoFinDePrueba } from "@/lib/nurture-prueba";

// Fin de la prueba de 7 días → plan Gratis (1 dic 2026, Joel: "deben bajar a
// Gratis para que sigan usando la app pero sin Chat ni banco, solo lo que nos
// sale barato"). Antes la cuenta quedaba 'cancelled' y el middleware la sacaba
// del dashboard a la pantalla de pago (y le llegaba el correo de "¿por qué
// cancelaste?" con un mes gratis TRIAL30, que no aplica a quien solo probó).
//
// La suscripción terminó dentro de su prueba (al vencer sin tarjeta o porque la
// canceló durante la prueba): nunca pagó.
export function esFinDePrueba(sub: Stripe.Subscription): boolean {
  if (sub.status !== "canceled" || !sub.trial_end) return false;
  const fin = sub.ended_at ?? sub.canceled_at;
  return !!fin && fin - sub.trial_end < 2 * 86_400;
}

// Idempotente: Stripe manda subscription.updated y subscription.deleted (y puede
// reintentar); solo la primera vez hace el cambio y manda el correo.
// subId: la suscripción de Stripe que terminó (pruebas viejas, antes del 1 dic
// 2026). null = prueba sin Stripe que venció (cron /api/cron/fin-pruebas).
export async function bajarAGratisPorFinDePrueba(admin: SupabaseClient, userId: string, subId: string | null): Promise<boolean> {
  const { data: u } = await admin
    .from("users")
    .select("id, email, full_name, plan, stripe_subscription_id, prueba_vencida_at, trading_incluido")
    .eq("id", userId)
    .maybeSingle();
  if (!u) return false;
  // Ya bajó, o ya tiene OTRA suscripción (activó un plan después): no tocar.
  if (u.prueba_vencida_at && u.plan === "gratis") return false;
  if (u.stripe_subscription_id && u.stripe_subscription_id !== subId) return false;

  // El plan que le conviene se calcula ANTES de quitar el banco (usa sus cuentas de negocio).
  const rec = await planRecomendado(admin, userId).catch(() => null);
  const trading = !!u.trading_incluido;

  // Sin banco en Gratis: se revoca en Plaid (deja de cobrarnos) y se quita la
  // conexión, igual que "Desconectar banco". El historial de movimientos se queda.
  const { data: items } = await admin.from("plaid_items").select("id, access_token").eq("owner_id", userId);
  for (const it of items ?? []) {
    try {
      await plaidClient.itemRemove({ access_token: decryptSecret(it.access_token as string) });
    } catch (err) {
      console.error(`[fin-prueba] no se pudo revocar el item ${it.id} en Plaid:`, err);
    }
    await admin.from("plaid_items").delete().eq("id", it.id).eq("owner_id", userId);
  }

  await admin
    .from("users")
    .update({
      plan: "gratis",
      plan_status: "active",
      stripe_subscription_id: null,
      prueba_hasta: null,
      prueba_vencida_at: new Date().toISOString(),
      prueba_vencida_rec: rec,
      addon_tecnicos_status: "inactivo",
      addon_tecnicos_item_id: null,
      addon_pagos_status: "inactivo",
      addon_pagos_item_id: null,
      addon_nomina_status: "inactivo",
      addon_nomina_item_id: null,
    })
    .eq("id", userId);

  try {
    await enviarCorreoFinDePrueba(u as { id: string; email: string | null; full_name: string | null }, trading, rec);
  } catch (err) {
    console.error("[fin-prueba] no se pudo enviar el correo:", err);
  }
  return true;
}
