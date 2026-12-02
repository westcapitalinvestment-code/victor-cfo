// Texto del plan a activar al final de la prueba (2 dic 2026, Joel). Lo usan la
// cuenta regresiva (últimos 2 días), el aviso en Gratis y el correo de fin de prueba.
//   - Trading con solo cuenta personal → Core + Trading $19.99, dicho como
//     "seguir con el mismo VICTOR" (no algo adicional ni otro mentor).
//   - Trading y VICTOR vio una cuenta o negocio → Pro o Business: ambos incluyen
//     Trading y ya lo tiene activo, solo paga y sigue.
//   - Los demás → el plan que VICTOR identificó.
const NOMBRE: Record<string, string> = { core: "Core", pro: "Pro", proplus: "Business" };
const PRECIO: Record<string, string> = { core: "$14.99", pro: "$49.99", proplus: "$99.99" };

export type RecPrueba = { plan?: string; razon?: string } | null | undefined;

export function textoPlanPrueba(trading: boolean, rec: RecPrueba, terminada: boolean) {
  const negocio = rec?.plan === "pro" || rec?.plan === "proplus";
  if (trading && !negocio)
    return {
      plan: "core",
      soloTrading: true,
      titulo: terminada
        ? "Sigue con VICTOR, tu mentor financiero, por $19.99 al mes"
        : "Si quieres seguir con VICTOR, tu mentor financiero, son $19.99 al mes",
      texto: terminada
        ? "Es el mismo VICTOR que usaste en la prueba: el chat, tu panel de trading y tu guardián. No es nada adicional, solo sigues con él."
        : "Es el mismo VICTOR que ya estás usando: el chat, tu panel de trading y tu guardián. No es nada adicional, solo sigues con él.",
      cta: "Seguir con VICTOR — $19.99/mes",
    };
  const plan = rec?.plan && NOMBRE[rec.plan] ? rec.plan : "core";
  if (trading && negocio)
    return {
      plan,
      soloTrading: false,
      titulo: `VICTOR te recomienda ${NOMBRE[plan]} (${PRECIO[plan]} al mes) porque tienes un negocio activo`,
      texto:
        `${NOMBRE[plan]} incluye Trading, y como ya lo tienes activo no tienes que activar nada: solo pagas y sigues donde estás.` +
        (plan === "proplus" && rec?.razon ? " " + rec.razon : ""),
      cta: `Seguir con ${NOMBRE[plan]}`,
    };
  return {
    plan,
    soloTrading: false,
    titulo: `VICTOR te recomienda ${NOMBRE[plan]} (${PRECIO[plan]} al mes)`,
    texto: rec?.razon ?? "",
    cta: `Activar ${NOMBRE[plan]}`,
  };
}
