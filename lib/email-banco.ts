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
    `Tu conexión con ${p.banco} se desconectó. Hasta que la reconectes, VICTOR no puede traer tus balances ni tus transacciones nuevas de esa cuenta. Lo que ya tenías en VICTOR no se pierde.\n\n` +
    `Cómo reconectar (1 minuto):\n` +
    `1. Entra a VICTOR → Cuentas: ${url}\n` +
    `2. En el aviso rojo, presiona "Reconectar".\n` +
    `3. Entra con tu usuario y contraseña del banco.\n` +
    `4. Escribe el código que te manda el banco por texto o email.\n` +
    `5. Listo: en unos minutos VICTOR trae lo que faltó.\n\n` +
    `Importante: usa "Reconectar", no "Conectar banco". Conectarlo de nuevo duplicaría tus cuentas.\n\n` +
    `¿Por qué se desconectó?\n` +
    `VICTOR entra a tu banco todos los días (a través de Plaid) para traer tus movimientos. Muchos bancos, como Banco Popular, a veces piden otra vez el código de verificación que te mandan por texto o email. Como nadie lo escribe en ese momento, el banco pausa la conexión. También pasa si cambiaste la contraseña del banco. No es un problema de seguridad ni de tu cuenta.\n\n` +
    `Si te llegaron códigos del banco sin que tú hubieras entrado, casi siempre es eso. Aun así, si ves algo en tu cuenta que no reconoces, llama a tu banco.\n\n— VICTOR CFO\nUn producto de West Capital Ventures LLC · ${SITE_URL}`;
  const html = `
<div style="font-family: -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 480px; margin: 0 auto; color: #1a1a1a; line-height: 1.5;">
  <div style="text-align: center; margin-bottom: 24px;">
    <img src="${SITE_URL}/victor-avatar.png" width="32" height="32" style="border-radius: 9999px; vertical-align: middle; display: inline-block;" alt="VICTOR" />
    <span style="font-size: 18px; font-weight: 600; vertical-align: middle; margin-left: 8px;">VICTOR CFO</span>
  </div>
  <p>${p.nombre ? `Hola, <strong>${esc(p.nombre)}</strong>,` : "Hola,"}</p>
  <p>Tu conexión con <strong>${esc(p.banco)}</strong> se desconectó. Hasta que la reconectes, VICTOR no puede traer tus balances ni tus transacciones nuevas de esa cuenta. Lo que ya tenías en VICTOR no se pierde.</p>
  <div style="text-align: center; margin: 24px 0;">
    <a href="${url}" style="background: #1D9E75; color: #fff; padding: 12px 28px; border-radius: 8px; text-decoration: none; font-weight: 600; display: inline-block;">Reconectar mi banco</a>
  </div>
  <p style="margin-bottom: 4px;"><strong>Cómo reconectar (1 minuto):</strong></p>
  <ol style="padding-left: 20px; margin: 0;">
    <li>Entra a VICTOR → <strong>Cuentas</strong>.</li>
    <li>En el aviso rojo, presiona <strong>Reconectar</strong>.</li>
    <li>Entra con tu usuario y contraseña del banco.</li>
    <li>Escribe el código que te manda el banco por texto o email.</li>
    <li>Listo: en unos minutos VICTOR trae lo que faltó.</li>
  </ol>
  <p style="font-size: 14px; background: #FFF7E6; border-radius: 8px; padding: 10px 12px;"><strong>Importante:</strong> usa <strong>Reconectar</strong>, no "Conectar banco". Conectarlo de nuevo duplicaría tus cuentas.</p>
  <p style="font-size: 14px; color: #555; margin-top: 20px;"><strong>¿Por qué se desconectó?</strong></p>
  <p style="font-size: 14px; color: #555;">VICTOR entra a tu banco todos los días (a través de Plaid) para traer tus movimientos. Muchos bancos, como Banco Popular, a veces piden otra vez el código de verificación que te mandan por texto o email. Como nadie lo escribe en ese momento, el banco pausa la conexión. También pasa si cambiaste la contraseña del banco. No es un problema de seguridad ni de tu cuenta.</p>
  <p style="font-size: 14px; color: #555;">Si te llegaron códigos del banco sin que tú hubieras entrado, casi siempre es eso. Aun así, si ves algo en tu cuenta que no reconoces, llama a tu banco.</p>
  <hr style="border: none; border-top: 1px solid #e5e5e5; margin: 24px 0;" />
  <p style="font-size: 12px; color: #999;">VICTOR CFO — un producto de West Capital Ventures LLC<br/><a href="${SITE_URL}" style="color: #999;">victorcfo.com</a></p>
</div>`.trim();
  try {
    const { error } = await resend.emails.send({ from: FROM, to: p.email, subject: `Tu conexión con ${p.banco} se desconectó — cómo reconectarla`, text: texto, html });
    if (error) return { sent: false, reason: error.message };
    return { sent: true };
  } catch (err) {
    return { sent: false, reason: err instanceof Error ? err.message : "Error enviando el correo." };
  }
}
