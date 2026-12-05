import { textoPlanPrueba } from "@/lib/mensaje-prueba";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Resend } from "resend";
import { urlBajaCorreos } from "./email-baja";
import { pasosPrueba, type Paso, type Ruta } from "./ruta-prueba";

// Correos de la prueba gratis de 7 días sin tarjeta (24 nov 2026, pedido de
// Joel: "no soy de trabajar mucho, quisiera todo en automático"). Los manda el
// cron diario /api/cron/nurture-emails. Solo a quien está en prueba
// (users.prueba_hasta en el futuro) y no es de Trading (esos tienen su serie).
//   d1 — conecta tu banco / pregúntale qué te cobran cada mes
//   d3 — ¿cuándo sales de tus tarjetas?
//   d5 — te quedan 2 días: VICTOR te recomienda plan en el chat y lo activas con un clic
// 5 dic 2026 (Joel): d1 y d3 se reemplazan por un correo DIARIO con el próximo
// paso de su guía (lib/ruta-prueba.ts): personal (tarjetas) o negocio (fugas).
// Si ya hizo todos los pasos, le llega un consejo de algo más que puede hacer.
const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;
const FROM = process.env.RESEND_FROM_EMAIL || "VICTOR CFO <onboarding@resend.dev>";
const SITE_URL = "https://www.victorcfo.com";
const DIA = 86_400_000;

export type Usuario = { id: string; email: string | null; full_name: string | null; plan: string | null; prueba_hasta: string | null };
export type Correo = { asunto: string; titulo: string; parrafos: string[]; cta: string; path: string };

function esc(t: string): string {
  return t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function correoD5(dias: number): Correo {
  return {
    asunto: dias <= 1 ? "Tu prueba termina mañana" : `Te quedan ${dias} días de prueba`,
    titulo: "¿Seguimos?",
    parrafos: [
      "Tu prueba está por terminar. ¿Qué plan te conviene? Pregúntale a VICTOR en el chat: ya conoce tus números (personales y de negocio) y te dice cuál, con el enlace para activarlo en un clic.",
      "Core es para tus finanzas personales; Pro suma tu negocio; Business, si tienes empleados o varias cuentas de negocio.",
      "Si no activas ninguno, pasas al plan Gratis sin cargos: sigues anotando tus números a mano, sin el chat con VICTOR ni tu banco conectado.",
    ],
    cta: "Preguntarle a VICTOR",
    path: "/dashboard",
  };
}

export async function enviar(u: Usuario, c: Correo): Promise<{ sent: boolean; reason?: string }> {
  if (!resend) return { sent: false, reason: "sin-resend" };
  if (!u.email) return { sent: false, reason: "sin-email" };
  const hola = u.full_name ? `Hola ${esc(u.full_name.split(" ")[0])},` : "Hola,";
  const url = `${SITE_URL}${c.path}`;
  const baja = urlBajaCorreos(SITE_URL, u.id);
  const html = `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#1B3A5C;line-height:1.5">
<p>${hola}</p>
<h2 style="margin:0 0 12px">${esc(c.titulo)}</h2>
${c.parrafos.map((p) => `<p>${esc(p)}</p>`).join("")}
<p style="margin:24px 0"><a href="${url}" style="display:inline-block;background:#1B3A5C;color:#fff;padding:12px 22px;border-radius:999px;font-weight:bold;text-decoration:none">${esc(c.cta)}</a></p>
<p style="font-size:12px;color:#888">VICTOR CFO · West Capital Ventures LLC · <a href="${baja}" style="color:#888">No quiero más correos</a></p>
</div>`;
  const text = `${hola.replace(/&[a-z]+;/g, "")}\n\n${c.titulo}\n\n${c.parrafos.join("\n\n")}\n\n${c.cta}: ${url}\n\nNo quiero más correos: ${baja}`;
  const r = await resend.emails.send({ from: FROM, to: u.email, subject: c.asunto, html, text });
  return r.error ? { sent: false, reason: r.error.message } : { sent: true };
}

const ASUNTO_PASO: Record<string, string> = {
  tarjetas: "Primer paso: conecta tus tarjetas",
  banco: "Conecta tu banco y VICTOR hace las cuentas",
  salida: "¿Ya sabes en qué fecha sales de tus tarjetas?",
  cobros: "¿Qué te cobran cada mes sin que te des cuenta?",
  meta: "Ponte una meta y VICTOR te dice cuánto separar",
  negocio: "Primer paso: crea tu negocio en VICTOR",
  cuenta_comercial: "Conecta tu cuenta comercial (solo lectura)",
  ano_completo: "Completa el año para ver todas tus fugas",
  fugas: "Tu reporte de fugas está listo",
};

const CONSEJOS: Record<Ruta, { id: string; asunto: string; titulo: string; pregunta: string; texto: string }[]> = {
  personal: [
    { id: "c_mes", asunto: "Pregúntale esto a VICTOR hoy", titulo: "¿En qué gasté más este mes?", pregunta: "¿En qué gasté más este mes comparado con el mes pasado?", texto: "Te lo compara categoría por categoría para que veas dónde se te fue el dinero." },
    { id: "c_5030", asunto: "¿Cuánto deberías gastar en cada cosa?", titulo: "Tu regla 50/30/20", pregunta: "¿Cómo voy con la regla 50/30/20?", texto: "VICTOR te dice si lo necesario, lo que quieres y el ahorro están en balance con lo que ganas." },
    { id: "c_extra", asunto: "¿Y si le pagas $50 más a la tarjeta?", titulo: "Cuánto te ahorras pagando un poco más", pregunta: "Si le pago $50 más al mes a mis tarjetas, ¿cuánto me ahorro en intereses y cuándo salgo?", texto: "Te dice cuántos meses y cuánto dinero en intereses te ahorras." },
  ],
  negocio: [
    { id: "c_margen", asunto: "¿Cuánto te queda de verdad?", titulo: "Tu margen real", pregunta: "¿Cuál fue el margen real de mi negocio en los últimos 3 meses?", texto: "Ingresos menos gastos, mes por mes, para que veas cuánto le queda de verdad al negocio." },
    { id: "c_cobrar", asunto: "¿Quién te debe?", titulo: "Lo que tienes por cobrar", pregunta: "¿Qué facturas tengo sin cobrar y de quién?", texto: "VICTOR te enseña lo pendiente y te ayuda a cobrarlo." },
    { id: "c_suben", asunto: "Gastos que suben sin avisar", titulo: "Lo que sube mes a mes", pregunta: "¿Qué gastos de mi negocio han subido en los últimos meses?", texto: "Suplidores, servicios y cargos que aumentaron sin que lo notaras." },
  ],
};

function correoDePaso(p: Paso, dias: number): Correo {
  const quedan = `Te quedan ${dias} días de prueba.`;
  return {
    asunto: ASUNTO_PASO[p.id] ?? p.titulo,
    titulo: p.titulo,
    parrafos: p.preguntar ? [p.texto, `Escríbele a VICTOR: "${p.preguntar}"`, quedan] : [p.texto, quedan],
    cta: p.cta,
    path: p.path ?? "/dashboard",
  };
}

type Guia = { correos?: Record<string, string>; ultimo_correo?: string; hechos?: Record<string, string> };

async function correoGuia(
  supabase: SupabaseClient,
  u: { id: string; ruta_prueba?: string | null; origen?: unknown; prueba_guia?: unknown },
  dias: number,
): Promise<{ id: string; correo: Correo } | null> {
  const guia = (u.prueba_guia ?? {}) as Guia;
  const correos = guia.correos ?? {};
  const { ruta, pasos } = await pasosPrueba(supabase, u.id, u);
  const paso = pasos.find((p) => !p.hecho && !correos[p.id]);
  if (paso) return { id: paso.id, correo: correoDePaso(paso, dias) };
  // Ya se le mandó cada paso pendiente (o los hizo todos): un consejo nuevo.
  const consejo = CONSEJOS[ruta].find((c) => !correos[c.id]);
  if (!consejo) return null;
  return {
    id: consejo.id,
    correo: {
      asunto: consejo.asunto,
      titulo: consejo.titulo,
      parrafos: [`Escríbele a VICTOR: "${consejo.pregunta}"`, consejo.texto, `Te quedan ${dias} días de prueba.`],
      cta: "Preguntarle a VICTOR",
      path: "/dashboard",
    },
  };
}

export async function procesarNurturePrueba(supabase: SupabaseClient): Promise<{ enviados: number; resultados: Record<string, unknown> }> {
  const ahora = Date.now();
  const resultados: Record<string, unknown> = {};
  let enviados = 0;

  const { data: enPrueba, error } = await supabase
    .from("users")
    .select("id, email, full_name, plan, prueba_hasta, created_at, trading_incluido, prueba_d1_at, prueba_d3_at, prueba_d5_at, ruta_prueba, origen, prueba_guia")
    .gt("prueba_hasta", new Date(ahora).toISOString())
    .is("email_marketing_baja_at", null);
  if (error) return { enviados, resultados: { error: error.message } };

  for (const u of enPrueba ?? []) {
    if (u.trading_incluido) continue;
    const inicio = new Date(u.prueba_hasta as string).getTime() - 7 * DIA;
    const diasDentro = (ahora - Math.max(inicio, new Date(u.created_at as string).getTime())) / DIA;
    const diasQuedan = Math.ceil((new Date(u.prueba_hasta as string).getTime() - ahora) / DIA);

    let col: string | null = null;
    let correo: Correo | null = null;
    if (!u.prueba_d5_at && diasQuedan <= 2) {
      col = "prueba_d5_at";
      correo = correoD5(diasQuedan);
    } else if (diasDentro >= 1 && diasQuedan > 2) {
      // Correo diario de la guía (uno al día como máximo).
      const guia = (u.prueba_guia ?? {}) as Guia;
      if (guia.ultimo_correo && ahora - new Date(guia.ultimo_correo).getTime() < 20 * 3_600_000) continue;
      const g = await correoGuia(supabase, u, diasQuedan).catch(() => null);
      if (!g) continue;
      try {
        const r = await enviar(u as Usuario, g.correo);
        if (r.sent || r.reason === "sin-resend" || r.reason === "sin-email") {
          const marca = new Date().toISOString();
          await supabase
            .from("users")
            .update({
              prueba_guia: { ...guia, correos: { ...(guia.correos ?? {}), [g.id]: marca }, ultimo_correo: marca },
              ...(u.prueba_d1_at ? {} : { prueba_d1_at: marca }),
            })
            .eq("id", u.id);
        }
        if (r.sent) enviados++;
        resultados[`guia-${g.id}:${u.id}`] = { enviado: r.sent, razon: r.reason };
      } catch (err) {
        resultados[`guia-${g.id}:${u.id}`] = { enviado: false, error: err instanceof Error ? err.message : "Error" };
      }
      continue;
    }
    if (!col || !correo) continue;
    try {
      const r = await enviar(u as Usuario, correo);
      if (r.sent || r.reason === "sin-resend" || r.reason === "sin-email") {
        // Al mandar el d5, los anteriores que no salieron ya no tienen sentido.
        const marca = new Date().toISOString();
        const upd: Record<string, string> = { [col]: marca };
        if (col === "prueba_d5_at") {
          if (!u.prueba_d3_at) upd.prueba_d3_at = marca;
          if (!u.prueba_d1_at) upd.prueba_d1_at = marca;
        }
        await supabase.from("users").update(upd).eq("id", u.id);
      }
      if (r.sent) enviados++;
      resultados[`prueba-${col}:${u.id}`] = { enviado: r.sent, razon: r.reason };
    } catch (err) {
      resultados[`prueba-${col}:${u.id}`] = { enviado: false, error: err instanceof Error ? err.message : "Error" };
    }
  }
  return { enviados, resultados };
}

// Fin de la prueba → plan Gratis (1 dic 2026, Joel). Lo manda el webhook de
// Stripe una sola vez, cuando la prueba termina sin tarjeta.
//   - Trading: "activa tu mentor financiero por $19.99".
//   - Los demás (la prueba corre en Pro): el plan que VICTOR identificó según lo que usó.
const NOMBRE_PLAN: Record<string, string> = { core: "Core", pro: "Pro", proplus: "Business" };

export function linkActivarTrasPrueba(trading: boolean, plan: string | null | undefined): string {
  // /api/stripe/activar-ya lleva directo al pago de Stripe (cobra desde hoy).
  if (trading) return "/api/stripe/activar-ya?plan=core";
  const pl = plan && NOMBRE_PLAN[plan] ? plan : "core";
  return `/api/stripe/activar-ya?plan=${pl}`;
}

export async function enviarCorreoFinDePrueba(
  u: { id: string; email: string | null; full_name: string | null },
  trading: boolean,
  rec: { plan: string; razon: string } | null,
): Promise<{ sent: boolean; reason?: string }> {
  const gratis =
    "Tu cuenta sigue activa en el plan Gratis, sin costo: anotas tus números a mano y ves tu resumen. No se te cobró nada y tus datos siguen ahí.";
  // Texto según lib/mensaje-prueba.ts (2 dic 2026): Trading personal → seguir con
  // VICTOR por $19.99; Trading con negocio → Pro/Business (incluyen Trading).
  const t = textoPlanPrueba(trading, rec, true);
  const correo: Correo = t.soloTrading
    ? {
        asunto: "Terminó tu prueba: sigue con VICTOR",
        titulo: t.titulo,
        parrafos: [
          "Terminó tu prueba de 7 días. " + gratis,
          "Lo que se pausó: el chat con VICTOR, tu panel de trading y tu guardián. " + t.texto,
        ],
        cta: t.cta,
        path: linkActivarTrasPrueba(true, "core"),
      }
    : {
        asunto: "Terminó tu prueba: este es el plan que te conviene",
        titulo: rec ? t.titulo : "¿Seguimos?",
        parrafos: [
          "Terminó tu prueba de 7 días. " + gratis + " Lo que se pausó: el chat con VICTOR y tu banco conectado.",
          rec ? t.texto || "Lo activas con un clic." : "Activa tu plan y sigues donde lo dejaste.",
        ],
        cta: rec ? t.cta : "Activar mi plan",
        path: linkActivarTrasPrueba(false, rec?.plan),
      };
  return enviar({ ...u, plan: "gratis", prueba_hasta: null }, correo);
}
