import Link from "next/link";
import { linkActivarTrasPrueba } from "@/lib/nurture-prueba";
import { textoPlanPrueba } from "@/lib/mensaje-prueba";

// Aviso en Inicio para quien terminó su prueba de 7 días y bajó al plan Gratis
// (1 dic 2026, Joel). Texto según lib/mensaje-prueba.ts: Trading personal →
// seguir con VICTOR por $19.99; con negocio → Pro/Business (incluyen Trading);
// los demás → el plan que VICTOR identificó.
export default function PruebaTerminadaCard({
  trading,
  rec,
}: {
  trading: boolean;
  rec: { plan?: string; razon?: string } | null;
}) {
  const t = textoPlanPrueba(trading, rec, true);
  const href = linkActivarTrasPrueba(t.soloTrading, t.plan);
  return (
    <div className="vc-card mb-3 border-teal" style={{ background: "rgba(29,158,117,.06)" }}>
      <p className="text-sm font-medium text-text">Terminó tu prueba de 7 días: estás en el plan Gratis</p>
      <p className="mt-1 text-sm text-text">
        <b>{t.titulo}.</b> {t.texto}
      </p>
      {!t.soloTrading && (
        <p className="mt-1 text-xs text-muted">
          En Gratis sigues anotando tus números a mano. El chat con VICTOR y tu banco conectado vuelven al activar.
        </p>
      )}
      <Link href={href} className="vc-btn-primary mt-3 inline-flex w-full items-center justify-center">
        {t.cta}
      </Link>
    </div>
  );
}
