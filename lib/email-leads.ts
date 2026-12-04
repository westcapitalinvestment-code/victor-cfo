import { Resend } from "resend";
import { createHmac, timingSafeEqual } from "crypto";

// Correos automáticos a quien pidió información de VICTOR en un formulario de
// Facebook/Instagram (Lead Ads, 4 dic 2026). Make.com recibe el lead de Meta y
// lo manda a /api/leads/meta, que envía el correo 1 al momento; el cron
// /api/cron/leads-meta envía el 2 (día 2) y el 3 (día 5) solo si todavía no se
// registró. Mismo remitente de mercadeo para no tocar el dominio principal.
// Reglas de Joel: no decir "gratis" para la prueba, no prometer resultados.
const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;
const SITE_URL = "https://www.victorcfo.com";

export const PASOS_TOTAL = 3;
// Días mínimos desde el correo anterior para los pasos 2 y 3.
export const ESPERA_DIAS = { 2: 2, 3: 3 } as const;

function firmar(id: string): string {
  return createHmac("sha256", process.env.CRON_SECRET || "").update(`lead:${id}`).digest("hex").slice(0, 32);
}
export function urlBajaLead(id: string): string {
  return `${SITE_URL}/api/leads/baja?l=${encodeURIComponent(id)}&t=${firmar(id)}`;
}
export function tokenBajaLeadValido(id: string, token: string): boolean {
  if (!process.env.CRON_SECRET) return false;
  const a = Buffer.from(firmar(id));
  const b = Buffer.from(token || "");
  return a.length === b.length && timingSafeEqual(a, b);
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// 5 dic 2026: los leads del anuncio de fugas (negocio) reciben su propia serie.
// Se reconocen por el nombre del anuncio (Make manda "anuncio" = Ad name).
export function esLeadFugas(anuncio?: string | null): boolean {
  return !!anuncio && anuncio.toLowerCase().includes("fuga");
}

// 4 dic 2026: leads del diagnóstico web (/fugas/diagnostico). Entran con
// anuncio "Fugas diagnóstico web", así que también siguen la serie de fugas,
// pero el correo 1 habla del diagnóstico y el aviso legal dice que vino de la web.
export function esLeadDiagnostico(anuncio?: string | null): boolean {
  return !!anuncio && anuncio.toLowerCase().includes("diagn");
}
const MOTIVO_WEB =
  "Recibes este mensaje porque hiciste el diagnóstico de fugas en victorcfo.com y nos dejaste tu correo. " +
  "Es un mensaje comercial de VICTOR CFO, un producto de West Capital Ventures LLC.";

function correoLeadFugas(paso: 1 | 2 | 3, hola: string, diagnostico = false): { asunto: string; lineas: string[]; boton: { texto: string; url: string } } {
  const registro = diagnostico
    ? `${SITE_URL}/registro?plan=pro&ciclo=mensual&trading=0&origen=diagnostico&utm_source=web&utm_medium=diagnostico&utm_campaign=fugas-diagnostico`
    : `${SITE_URL}/registro?plan=pro&ciclo=mensual&trading=0&origen=lead_meta&utm_source=meta&utm_medium=formulario&utm_campaign=fugas-form`;
  if (paso === 1 && diagnostico)
    return {
      asunto: "Tu diagnóstico de fugas: cómo VICTOR lo hace por ti",
      lineas: [
        hola,
        "Gracias por hacer el diagnóstico. Las 5 preguntas son cosas que casi ningún dueño de negocio hace, y no es por descuido: no hay tiempo.",
        "VICTOR las hace por ti. Revisa línea por línea los movimientos de tu cuenta comercial, encuentra suscripciones y cobros que se repiten, te avisa cuando algo sube de precio, sigue las facturas sin cobrar y organiza los 12 meses en un solo lugar.",
        "Son 3 pasos: creas tu negocio, conectas la cuenta comercial (solo lectura) y subes en PDF o CSV los meses que falten. Al final ves tu reporte de fugas. Pruébalo 7 días, sin tarjeta.",
      ],
      boton: { texto: "Ver las fugas de mi negocio", url: registro },
    };
  if (paso === 1)
    return {
      asunto: "Tu reporte de fugas está listo para empezar",
      lineas: [
        hola,
        "Gracias por pedir tu reporte de fugas de VICTOR CFO.",
        "VICTOR revisa los movimientos de tu negocio y te enseña lo que se está yendo sin que te des cuenta: cargos del banco, suscripciones que ya nadie usa, cobros duplicados, gastos que suben y facturas sin cobrar.",
        "Son 3 pasos: creas tu negocio, conectas la cuenta comercial (solo lectura) y subes en PDF o CSV los estados de los meses que falten para completar el año. Pruébalo 7 días, sin tarjeta.",
      ],
      boton: { texto: "Ver las fugas de mi negocio", url: registro },
    };
  if (paso === 2)
    return {
      asunto: "¿Cuándo fue la última vez que revisaste tus estados línea por línea?",
      lineas: [
        hola,
        "Casi ningún dueño de negocio tiene tiempo de revisar sus estados de cuenta línea por línea. Ahí es donde se esconden los cobros que se repiten y los cargos del banco.",
        "A un dueño de negocio le apareció un cobro de $38 al mes que creía cancelado: $456 al año por nada. VICTOR los encuentra por ti en minutos.",
        "Tu acceso de 7 días sigue disponible.",
      ],
      boton: { texto: "Hacer mi reporte", url: registro },
    };
  return {
    asunto: "Último mensaje de nuestra parte",
    lineas: [
      hola,
      "Este es el último correo de esta serie. Si quieres ver tu reporte de fugas, tu acceso de 7 días sin tarjeta sigue listo para cuando lo necesites.",
      "Si no es el momento, no hay problema: no te escribiremos más sobre esto.",
    ],
    boton: { texto: "Empezar ahora", url: registro },
  };
}

export function armarCorreoLead(
  paso: 1 | 2 | 3,
  v: { nombre?: string | null; anuncio?: string | null }
): { asunto: string; lineas: string[]; boton: { texto: string; url: string }; motivo?: string } {
  const nombre = (v.nombre || "").trim().split(/\s+/)[0];
  const hola = nombre ? `Hola ${nombre},` : "Hola,";
  if (esLeadDiagnostico(v.anuncio)) return { ...correoLeadFugas(paso, hola, true), motivo: MOTIVO_WEB };
  if (esLeadFugas(v.anuncio)) return correoLeadFugas(paso, hola);
  const registro = `${SITE_URL}/registro?origen=lead_meta&utm_source=meta&utm_medium=formulario&utm_campaign=tarjetas-form`;

  if (paso === 1)
    return {
      asunto: "Tu acceso a VICTOR está listo",
      lineas: [
        hola,
        "Gracias por pedir información de VICTOR CFO.",
        "VICTOR es tu CFO personal: ve a dónde se va tu dinero, te muestra cuánto te están costando tus tarjetas y arma contigo un plan para salir de ellas, paso a paso y sin juzgarte.",
        "Pruébalo 7 días, sin tarjeta de crédito. Creas tu cuenta en un minuto con tu correo o con Google.",
      ],
      boton: { texto: "Comenzar mi prueba", url: registro },
    };
  if (paso === 2)
    return {
      asunto: "¿Sabes cuánto te cuestan tus tarjetas al mes?",
      lineas: [
        hola,
        "La mayoría de la gente sabe cuánto debe, pero no cuánto le está costando en intereses cada mes, ni qué tarjeta conviene pagar primero.",
        "VICTOR lo calcula con tus propios números y te dice el orden que más dinero te ahorra. Tú decides; VICTOR te acompaña.",
        "Tu acceso de 7 días sigue disponible.",
      ],
      boton: { texto: "Haz tu prueba", url: registro },
    };
  return {
    asunto: "Último mensaje de nuestra parte",
    lineas: [
      hola,
      "Este es el último correo de esta serie. Si quieres probar VICTOR, tu acceso de 7 días sin tarjeta sigue listo para cuando lo necesites.",
      "Si no es el momento, no hay problema: no te escribiremos más sobre esto.",
    ],
    boton: { texto: "Comenzar ahora", url: registro },
  };
}

export async function enviarCorreoLead(p: {
  to: string;
  leadId: string;
  asunto: string;
  lineas: string[];
  boton: { texto: string; url: string };
  direccionFisica: string;
  motivo?: string;
}): Promise<{ sent: boolean; reason?: string }> {
  if (!resend) return { sent: false, reason: "RESEND_API_KEY no está configurada." };
  const from = process.env.CONTACTOS_FROM_EMAIL || process.env.MKT_FROM_EMAIL || process.env.RESEND_FROM_EMAIL;
  if (!from) return { sent: false, reason: "Falta CONTACTOS_FROM_EMAIL, MKT_FROM_EMAIL o RESEND_FROM_EMAIL." };
  if (!p.direccionFisica.trim()) return { sent: false, reason: "Falta la dirección física (obligatoria por ley en correos comerciales)." };

  const baja = urlBajaLead(p.leadId);
  const motivo =
    p.motivo ||
    "Recibes este mensaje porque pediste información de VICTOR CFO en un formulario de Facebook o Instagram. " +
    "Es un mensaje comercial de VICTOR CFO, un producto de West Capital Ventures LLC.";
  const texto = [...p.lineas, `${p.boton.texto}: ${p.boton.url}`, `— VICTOR CFO\nUn producto de West Capital Ventures LLC · ${SITE_URL}`].join("\n\n");

  const html = `
<div style="font-family: -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 480px; margin: 0 auto; color: #1a1a1a; line-height: 1.5;">
  <div style="text-align: center; margin-bottom: 24px;">
    <img src="${SITE_URL}/victor-avatar.png" width="32" height="32" style="border-radius: 9999px; vertical-align: middle; display: inline-block;" alt="VICTOR" />
    <span style="font-size: 18px; font-weight: 600; vertical-align: middle; margin-left: 8px;">VICTOR CFO</span>
  </div>
  ${p.lineas.map((l) => `<p>${esc(l)}</p>`).join("")}
  <p style="text-align: center; margin: 24px 0;"><a href="${esc(p.boton.url)}" style="background: #0F766E; color: #fff; padding: 10px 20px; border-radius: 8px; text-decoration: none; font-weight: 600;">${esc(p.boton.texto)}</a></p>
  <p style="font-size: 14px; margin-top: 20px;">— VICTOR</p>
  <hr style="border: none; border-top: 1px solid #e5e5e5; margin: 24px 0;" />
  <p style="font-size: 12px; color: #999;">VICTOR CFO — un producto de West Capital Ventures LLC<br/><a href="${SITE_URL}" style="color: #999;">victorcfo.com</a></p>
  <p style="font-size: 11px; color: #999;">${esc(motivo)}<br/>${esc(p.direccionFisica.trim())}<br/><a href="${baja}" style="color: #999;">No quiero recibir más correos</a></p>
</div>`.trim();

  try {
    const { error } = await resend.emails.send({
      from,
      to: p.to,
      replyTo: process.env.MKT_REPLY_TO || undefined,
      subject: p.asunto,
      text: `${texto}\n\n--\n${motivo}\n${p.direccionFisica.trim()}\nNo quiero recibir más correos: ${baja}`,
      html,
      headers: {
        "List-Unsubscribe": `<${baja}>`,
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      },
    });
    if (error) return { sent: false, reason: error.message };
    return { sent: true };
  } catch (e) {
    return { sent: false, reason: e instanceof Error ? e.message : "Error enviando." };
  }
}
