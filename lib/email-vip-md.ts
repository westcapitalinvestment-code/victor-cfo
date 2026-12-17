import { Resend } from "resend";

// Avisos a los médicos que dejaron de ser clientes de VIP MD (migración 0243):
// día 1, día 10 y día 14 de los 15 días de gracia de su VICTOR Pro incluido.
const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;
const FROM = process.env.RESEND_FROM_EMAIL || "VICTOR CFO <onboarding@resend.dev>";
const SITE_URL = "https://www.victorcfo.com";

const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const NOMBRE_PLAN: Record<string, string> = { core: "Core", pro: "Pro", proplus: "Business" };

export async function enviarAvisoVipMd(p: { email: string; nombre: string | null; hasta: string; diasRestantes: number; plan: string }): Promise<{ sent: boolean; reason?: string }> {
  if (!resend) return { sent: false, reason: "RESEND_API_KEY no está configurada en el servidor." };
  const fecha = new Date(p.hasta).toLocaleDateString("es-PR", { day: "numeric", month: "long", year: "numeric", timeZone: "America/Puerto_Rico" });
  const plan = NOMBRE_PLAN[p.plan] || "Pro";
  const dias = p.diasRestantes <= 1 ? "mañana" : `en ${p.diasRestantes} días`;
  const url = `${SITE_URL}/dashboard/config`;
  const negocio = p.plan === "proplus"
    ? `Tu plan Business sigue activo: a partir del ${fecha} se te cobra completo, sin el descuento de VIP MD.`
    : `Para seguir con tu plan ${plan} y tus addons, actívalo antes del ${fecha}. Si no, tu cuenta pasa al plan Gratis.`;
  const texto =
    `${p.nombre ? `Hola ${p.nombre}` : "Hola"},\n\n` +
    `Tu VICTOR Pro venía incluido por ser cliente de VIP MD. Como ya no eres cliente de VIP, ese beneficio termina ${dias} (${fecha}).\n\n` +
    `${negocio}\n\nActívalo aquí: ${url}\n\nTus datos no se borran.\n\n— VICTOR CFO\nUn producto de West Capital Ventures LLC · ${SITE_URL}`;
  const html = `
<div style="font-family: -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 480px; margin: 0 auto; color: #1a1a1a; line-height: 1.5;">
  <div style="text-align: center; margin-bottom: 24px;">
    <img src="${SITE_URL}/victor-avatar.png" width="32" height="32" style="border-radius: 9999px; vertical-align: middle; display: inline-block;" alt="VICTOR" />
    <span style="font-size: 18px; font-weight: 600; vertical-align: middle; margin-left: 8px;">VICTOR CFO</span>
  </div>
  <p>${p.nombre ? `Hola, <strong>${esc(p.nombre)}</strong>,` : "Hola,"}</p>
  <p>Tu VICTOR Pro venía incluido por ser cliente de <strong>VIP MD</strong>. Como ya no eres cliente de VIP, ese beneficio termina <strong>${dias}</strong> (${esc(fecha)}).</p>
  <p>${esc(negocio)}</p>
  <div style="text-align: center; margin: 28px 0;">
    <a href="${url}" style="background: #1D9E75; color: #fff; padding: 12px 28px; border-radius: 8px; text-decoration: none; font-weight: 600; display: inline-block;">${p.plan === "proplus" ? "Ver mi plan" : `Mantener mi plan ${plan}`}</a>
  </div>
  <p style="font-size: 14px; color: #555;">Tus datos no se borran.</p>
  <hr style="border: none; border-top: 1px solid #e5e5e5; margin: 24px 0;" />
  <p style="font-size: 12px; color: #999;">VICTOR CFO — un producto de West Capital Ventures LLC<br/><a href="${SITE_URL}" style="color: #999;">victorcfo.com</a></p>
</div>`.trim();
  try {
    const { error } = await resend.emails.send({ from: FROM, to: p.email, subject: `Tu VICTOR Pro de VIP MD termina ${dias}`, text: texto, html });
    if (error) return { sent: false, reason: error.message };
    return { sent: true };
  } catch (err) {
    return { sent: false, reason: err instanceof Error ? err.message : "Error enviando el correo." };
  }
}
