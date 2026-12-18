import { Resend } from "resend";

// Aviso cuando un banco conectado por Plaid pide que el usuario vuelva a entrar (ITEM_LOGIN_REQUIRED y
// parecidos). Se manda una sola vez: el sync marca el Item "login_required" y deja de intentarlo hasta
// que el usuario reconecte en Cuentas.
const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;
const FROM = process.env.RESEND_FROM_EMAIL || "VICTOR CFO <onboarding@resend.dev>";
const SITE_URL = "https://www.victorcfo.com";
const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export async function enviarAvisoReconexion(p: { email: string; nombre: string | null; banco: string }): Promise<{ sent: boolean; reason?: string }> {
  if (!resend) return { sent: false, reason: "RESEND_API_KEY no está configurada en el servidor." };
  const url = `${SITE_URL}/dashboard/cuentas`;
  const texto =
    `${p.nombre ? `Hola ${p.nombre}` : "Hola"},\n\n` +
    `${p.banco} nos pidió que vuelvas a entrar con tu usuario del banco. Hasta que lo hagas, VICTOR no puede traer tus balances ni tus transacciones nuevas de esa cuenta.\n\n` +
    `Toma un minuto: entra a Cuentas y presiona "Reconectar".\n${url}\n\n` +
    `Cuando reconectes, VICTOR trae lo que faltó.\n\n` +
    `¿Por qué pasa? Casi siempre es algo normal de seguridad del banco:\n` +
    `- Cambiaste tu contraseña del banco.\n` +
    `- Activaste la verificación con código por texto o por app.\n` +
    `- El banco pide confirmar la conexión cada cierto tiempo.\n\n` +
    `Si te llegaron códigos del banco por texto sin que tú hubieras entrado, puede ser la conexión de VICTOR intentando actualizarse: al reconectar y poner el código una vez, deja de pasar. Aun así, si ves algo en tu cuenta que no reconoces, llama a tu banco.\n\n— VICTOR CFO\nUn producto de West Capital Ventures LLC · ${SITE_URL}`;
  const html = `
<div style="font-family: -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 480px; margin: 0 auto; color: #1a1a1a; line-height: 1.5;">
  <div style="text-align: center; margin-bottom: 24px;">
    <img src="${SITE_URL}/victor-avatar.png" width="32" height="32" style="border-radius: 9999px; vertical-align: middle; display: inline-block;" alt="VICTOR" />
    <span style="font-size: 18px; font-weight: 600; vertical-align: middle; margin-left: 8px;">VICTOR CFO</span>
  </div>
  <p>${p.nombre ? `Hola, <strong>${esc(p.nombre)}</strong>,` : "Hola,"}</p>
  <p><strong>${esc(p.banco)}</strong> nos pidió que vuelvas a entrar con tu usuario del banco. Hasta que lo hagas, VICTOR no puede traer tus balances ni tus transacciones nuevas de esa cuenta.</p>
  <p>Toma un minuto: entra a Cuentas y presiona <strong>Reconectar</strong>.</p>
  <div style="text-align: center; margin: 28px 0;">
    <a href="${url}" style="background: #1D9E75; color: #fff; padding: 12px 28px; border-radius: 8px; text-decoration: none; font-weight: 600; display: inline-block;">Reconectar mi banco</a>
  </div>
  <p style="font-size: 14px; color: #555;">Cuando reconectes, VICTOR trae lo que faltó.</p>
  <p style="font-size: 14px; color: #555; margin-top: 20px;"><strong>¿Por qué pasa?</strong> Casi siempre es algo normal de seguridad del banco:</p>
  <ul style="font-size: 14px; color: #555; padding-left: 20px; margin: 0;">
    <li>Cambiaste tu contraseña del banco.</li>
    <li>Activaste la verificación con código por texto o por app.</li>
    <li>El banco pide confirmar la conexión cada cierto tiempo.</li>
  </ul>
  <p style="font-size: 14px; color: #555;">Si te llegaron códigos del banco por texto sin que tú hubieras entrado, puede ser la conexión de VICTOR intentando actualizarse: al reconectar y poner el código una vez, deja de pasar. Aun así, si ves algo en tu cuenta que no reconoces, llama a tu banco.</p>
  <hr style="border: none; border-top: 1px solid #e5e5e5; margin: 24px 0;" />
  <p style="font-size: 12px; color: #999;">VICTOR CFO — un producto de West Capital Ventures LLC<br/><a href="${SITE_URL}" style="color: #999;">victorcfo.com</a></p>
</div>`.trim();
  try {
    const { error } = await resend.emails.send({ from: FROM, to: p.email, subject: `${p.banco} necesita que vuelvas a entrar`, text: texto, html });
    if (error) return { sent: false, reason: error.message };
    return { sent: true };
  } catch (err) {
    return { sent: false, reason: err instanceof Error ? err.message : "Error enviando el correo." };
  }
}
