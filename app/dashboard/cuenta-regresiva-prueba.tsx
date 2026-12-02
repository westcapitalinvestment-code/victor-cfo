import Link from "next/link";
import { textoPlanPrueba } from "@/lib/mensaje-prueba";

// Cuenta regresiva de la prueba de 7 días, de parte de VICTOR (1 dic 2026, Joel:
// "se le envían mensajes por Victor mismo con el countdown"). 2 dic 2026: sale
// solo los últimos 2 días (antes, con VICTOR ya en el chat, el aviso de $19.99
// daba la impresión de que pagando se tenía "otro mentor"). "Seguir/Activar"
// lleva directo al pago de Stripe (se cobra desde hoy). Si no activa, al
// terminar pasa al plan Gratis sin cargos.
export default function CuentaRegresivaPrueba({
  dias,
  trading,
  rec,
}: {
  dias: number;
  trading: boolean;
  rec: { plan: string; razon: string } | null;
}) {
  const t = textoPlanPrueba(trading, rec, false);
  const urgente = dias <= 1;
  const cuando = dias <= 1 ? "Hoy es el último día de tu prueba" : `Te quedan ${dias} días de prueba`;
  return (
    <div
      className="mx-4 mb-3 mt-2 flex items-start gap-3 rounded-xl border p-3"
      style={{
        borderColor: urgente ? "#D97706" : "rgba(29,158,117,.5)",
        background: urgente ? "rgba(217,119,6,.08)" : "rgba(29,158,117,.06)",
      }}
    >
      <img src="/victor-avatar.png" alt="VICTOR" className="h-8 w-8 shrink-0 rounded-full object-cover" style={{ background: "#fff" }} />
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-medium text-text">{cuando}</p>
        <p className="mt-0.5 text-text">
          {t.titulo}.{t.texto ? " " + t.texto : ""}
        </p>
        <p className="mt-0.5 text-xs text-muted">Si no activas, pasas al plan Gratis sin cargos{trading ? " y tu guardián se apaga" : ", sin chat ni banco conectado"}.</p>
        <Link
          href={`/api/stripe/activar-ya?plan=${t.plan}`}
          prefetch={false}
          className="mt-2 inline-block rounded-full bg-teal px-4 py-1.5 text-xs font-semibold text-white"
        >
          {t.cta}
        </Link>
      </div>
    </div>
  );
}
