import Link from "next/link";
import { linkActivarTrasPrueba } from "@/lib/nurture-prueba";

// Aviso en Inicio para quien terminó su prueba de 7 días y bajó al plan Gratis
// (1 dic 2026, Joel):
//   - Trading: "Activa tu mentor financiero por $19.99".
//   - Los demás: el plan que VICTOR identificó según lo que usó en la prueba.
const NOMBRE: Record<string, string> = { core: "Core", pro: "Pro", proplus: "Business" };
const PRECIO: Record<string, string> = { core: "$14.99", pro: "$49.99", proplus: "$99.99" };

export default function PruebaTerminadaCard({
  trading,
  rec,
}: {
  trading: boolean;
  rec: { plan?: string; razon?: string } | null;
}) {
  const plan = rec?.plan && NOMBRE[rec.plan] ? rec.plan : "core";
  const href = linkActivarTrasPrueba(trading, plan);
  return (
    <div className="vc-card mb-3 border-teal" style={{ background: "rgba(29,158,117,.06)" }}>
      <p className="text-sm font-medium text-text">Terminó tu prueba de 7 días: estás en el plan Gratis</p>
      {trading ? (
        <>
          <p className="mt-1 text-sm text-text">
            <b>Activa tu mentor financiero por $19.99 al mes.</b> Vuelves a tener a VICTOR en el chat, tu panel de
            trading y el análisis de tus trades.
          </p>
        </>
      ) : (
        <>
          <p className="mt-1 text-sm text-text">
            <b>
              VICTOR te recomienda {NOMBRE[plan]} ({PRECIO[plan]} al mes).
            </b>{" "}
            {rec?.razon ?? ""}
          </p>
          <p className="mt-1 text-xs text-muted">
            En Gratis sigues anotando tus números a mano. El chat con VICTOR y tu banco conectado vuelven al activar.
          </p>
        </>
      )}
      <Link href={href} className="vc-btn-primary mt-3 inline-flex w-full items-center justify-center">
        {trading ? "Activar mi mentor financiero — $19.99/mes" : `Activar ${NOMBRE[plan]}`}
      </Link>
    </div>
  );
}
