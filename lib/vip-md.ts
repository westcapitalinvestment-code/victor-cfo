import type Stripe from "stripe";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getStripe, priceIdPara, planDesdePriceId, type Ciclo } from "@/lib/stripe";
import { enviarAvisoVipMd } from "@/lib/email-vip-md";

// Clientes de VIP MD con VICTOR Pro incluido (migración 0243, 17 dic 2026).
// Reglas acordadas con Joel:
//   - Mientras el médico sea cliente de VIP, tiene Pro sin Stripe ni prueba.
//   - Si quiere más, paga solo la diferencia: los addons se cobran aparte
//     (lib/addon-checkout-cliente para quien no tiene suscripción propia) y
//     Business lleva un cupón igual al precio de Pro de su ciclo.
//   - Si deja de ser cliente: 15 días de gracia con avisos el día 1, 10 y 14.
//     Día 16: si no pagó su plan, baja a Gratis; si ya pagaba Business, se le
//     quita el cupón y sigue pagando su plan completo. Nunca se borran datos.

export const ORIGEN_VIP = "vip_md";
export const DIAS_GRACIA_VIP = 15;
const DIA_MS = 86_400_000;

type Admin = SupabaseClient;
export const normEmail = (e: string) => e.trim().toLowerCase();

export async function vipActivo(admin: Admin, email: string | null | undefined): Promise<boolean> {
  if (!email) return false;
  const { data } = await admin.from("cuentas_vip_md").select("activo").eq("email", normEmail(email)).maybeSingle();
  return !!data?.activo;
}

/** Cupón "Pro incluido por VIP MD" del ciclo (monto = precio de Pro). Se crea la primera vez. */
export async function cuponVip(ciclo: Ciclo): Promise<string | null> {
  const id = `VIPMD_PRO_${ciclo.toUpperCase()}`;
  const stripe = getStripe();
  try {
    await stripe.coupons.retrieve(id);
    return id;
  } catch {
    const precio = priceIdPara("pro", ciclo);
    if (!precio) return null;
    const p = await stripe.prices.retrieve(precio);
    if (!p.unit_amount) return null;
    await stripe.coupons.create({ id, amount_off: p.unit_amount, currency: p.currency || "usd", duration: "forever", name: "VICTOR Pro incluido por VIP MD" });
    return id;
  }
}

/** El item del PLAN dentro de una suscripción (no los addons), con su plan y ciclo. */
function planDeSuscripcion(sub: Stripe.Subscription) {
  for (const it of sub.items.data) {
    const p = planDesdePriceId(it.price.id);
    if (p) return p;
  }
  return null;
}

async function suscripcion(id: string | null | undefined): Promise<Stripe.Subscription | null> {
  if (!id) return null;
  try {
    const s = await getStripe().subscriptions.retrieve(id);
    return s.status === "canceled" ? null : s;
  } catch {
    return null;
  }
}

/** Activa (o mantiene) el plan incluido por VIP en la cuenta de VICTOR con ese email. Devuelve qué hizo. */
export async function aplicarVip(admin: Admin, email: string): Promise<"sin_cuenta" | "pro" | "descuento" | "ya"> {
  const { data: u } = await admin
    .from("users")
    .select("id, plan, plan_status, plan_origen, stripe_subscription_id, billed_by_firma_id, vip_gracia_hasta")
    .ilike("email", normEmail(email))
    .maybeSingle();
  if (!u) return "sin_cuenta";
  // Cliente de una firma de contadores: su plan ya lo paga la firma.
  if (u.billed_by_firma_id) return "ya";

  const limpiarGracia = { vip_gracia_hasta: null, vip_aviso_10_at: null, vip_aviso_14_at: null };
  const sub = await suscripcion(u.stripe_subscription_id as string | null);
  const planSub = sub ? planDeSuscripcion(sub) : null;

  if (sub && planSub) {
    // Ya paga su propio plan (ej. Business): se le aplica el cupón de Pro y paga solo la diferencia.
    const cupon = await cuponVip(planSub.ciclo);
    if (cupon && !(sub.discounts || []).some((d) => typeof d !== "string" && d.source?.coupon && (typeof d.source.coupon === "string" ? d.source.coupon : d.source.coupon.id) === cupon)) {
      await getStripe().subscriptions.update(sub.id, { discounts: [{ coupon: cupon }] });
    }
    await admin.from("users").update({ plan_origen: ORIGEN_VIP, ...limpiarGracia }).eq("id", u.id);
    return "descuento";
  }

  // Sin plan propio (o solo una suscripción de addons): Pro incluido, sin prueba.
  const ahora = new Date().toISOString();
  await admin
    .from("users")
    .update({
      plan: "pro",
      plan_status: "active",
      plan_origen: ORIGEN_VIP,
      prueba_hasta: null,
      prueba_iniciada_at: ahora, // ya no le toca otra prueba si algún día paga
      prueba_vencida_at: null,
      prueba_vencida_rec: null,
      ...limpiarGracia,
    })
    .eq("id", u.id);
  return u.plan === "pro" && u.plan_origen === ORIGEN_VIP && !u.vip_gracia_hasta ? "ya" : "pro";
}

/** Dejó de ser cliente de VIP: empieza la gracia de 15 días y le llega el primer aviso. */
export async function iniciarGraciaVip(admin: Admin, email: string): Promise<"sin_cuenta" | "gracia" | "no_aplica"> {
  const { data: u } = await admin
    .from("users")
    .select("id, email, full_name, plan, plan_origen, vip_gracia_hasta")
    .ilike("email", normEmail(email))
    .maybeSingle();
  if (!u) return "sin_cuenta";
  if (u.plan_origen !== ORIGEN_VIP) return "no_aplica";
  if (u.vip_gracia_hasta) return "gracia";
  const hasta = new Date(Date.now() + DIAS_GRACIA_VIP * DIA_MS).toISOString();
  await admin.from("users").update({ vip_gracia_hasta: hasta, vip_aviso_10_at: null, vip_aviso_14_at: null }).eq("id", u.id);
  if (u.email) await enviarAvisoVipMd({ email: u.email as string, nombre: (u.full_name as string | null) ?? null, hasta, diasRestantes: DIAS_GRACIA_VIP, plan: u.plan as string }).catch(() => {});
  return "gracia";
}

/** Al cancelar su suscripción propia: si sigue siendo cliente de VIP, vuelve a su Pro incluido. */
export async function restaurarVipSiAplica(admin: Admin, userId: string): Promise<boolean> {
  const { data: u } = await admin.from("users").select("id, email, plan_origen, vip_gracia_hasta").eq("id", userId).maybeSingle();
  if (!u || u.plan_origen !== ORIGEN_VIP || u.vip_gracia_hasta) return false;
  if (!(await vipActivo(admin, u.email as string | null))) return false;
  await admin.from("users").update({ plan: "pro", plan_status: "active", stripe_subscription_id: null }).eq("id", u.id);
  return true;
}

/** Cron diario: avisos del día 10 y 14, y el día 16 baja a Gratis (o quita el cupón si paga su plan). */
export async function procesarGraciaVip(admin: Admin, ahora = Date.now()) {
  const { data: filas, error } = await admin
    .from("users")
    .select("id, email, full_name, plan, plan_origen, stripe_subscription_id, vip_gracia_hasta, vip_aviso_10_at, vip_aviso_14_at")
    .not("vip_gracia_hasta", "is", null)
    .limit(500);
  if (error) throw new Error(error.message);
  const r = { revisados: 0, avisos: 0, bajados: 0, sinCupon: 0, pagaron: 0, reactivados: 0 };

  for (const u of filas ?? []) {
    r.revisados++;
    const email = u.email as string | null;
    // Volvió a ser cliente de VIP durante la gracia.
    if (await vipActivo(admin, email)) {
      await aplicarVip(admin, email!);
      r.reactivados++;
      continue;
    }
    const sub = await suscripcion(u.stripe_subscription_id as string | null);
    const planSub = sub ? planDeSuscripcion(sub) : null;
    const tieneCuponVip = !!sub && (sub.discounts || []).some((d) => typeof d !== "string" && String(typeof d.source?.coupon === "string" ? d.source.coupon : d.source?.coupon?.id || "").startsWith("VIPMD_PRO_"));

    // Pagó su propio plan sin el cupón de VIP: la gracia termina aquí.
    if (planSub && !tieneCuponVip) {
      await admin.from("users").update({ plan_origen: null, vip_gracia_hasta: null, vip_aviso_10_at: null, vip_aviso_14_at: null }).eq("id", u.id);
      r.pagaron++;
      continue;
    }

    const hasta = new Date(u.vip_gracia_hasta as string).getTime();
    const dias = Math.ceil((hasta - ahora) / DIA_MS);

    if (dias <= 0) {
      if (sub && planSub) {
        // Ya pagaba Business con el cupón: se le quita y sigue con su plan completo.
        try {
          await getStripe().subscriptions.update(sub.id, { discounts: [] });
        } catch (err) {
          console.error(`[vip-md] no se pudo quitar el cupón de ${u.id}:`, err);
          continue;
        }
        await admin.from("users").update({ plan_origen: null, vip_gracia_hasta: null, vip_aviso_10_at: null, vip_aviso_14_at: null }).eq("id", u.id);
        r.sinCupon++;
      } else {
        // No pagó: baja a Gratis. Una suscripción de solo addons se cancela (en Gratis no funcionan).
        if (sub) {
          try {
            await getStripe().subscriptions.cancel(sub.id, { prorate: true });
          } catch (err) {
            console.error(`[vip-md] no se pudo cancelar la suscripción de addons de ${u.id}:`, err);
          }
        }
        await admin
          .from("users")
          .update({
            plan: "gratis",
            plan_status: "active",
            plan_origen: null,
            stripe_subscription_id: null,
            addon_tecnicos_status: "inactivo",
            addon_tecnicos_item_id: null,
            addon_pagos_status: "inactivo",
            addon_pagos_item_id: null,
            addon_nomina_status: "inactivo",
            addon_nomina_item_id: null,
            vip_gracia_hasta: null,
            vip_aviso_10_at: null,
            vip_aviso_14_at: null,
          })
          .eq("id", u.id);
        r.bajados++;
      }
      continue;
    }

    // Avisos: día 10 (quedan 5) y día 14 (queda 1).
    const toca14 = dias <= 1 && !u.vip_aviso_14_at;
    const toca10 = !toca14 && dias <= 5 && !u.vip_aviso_10_at;
    if ((toca10 || toca14) && email) {
      const ok = await enviarAvisoVipMd({ email, nombre: (u.full_name as string | null) ?? null, hasta: u.vip_gracia_hasta as string, diasRestantes: dias, plan: u.plan as string })
        .then((x) => x.sent)
        .catch(() => false);
      if (ok) {
        await admin.from("users").update(toca14 ? { vip_aviso_14_at: new Date(ahora).toISOString() } : { vip_aviso_10_at: new Date(ahora).toISOString() }).eq("id", u.id);
        r.avisos++;
      }
    }
  }
  return r;
}
