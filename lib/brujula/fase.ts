// Brújula Económica — en qué fase del ciclo estamos, con reglas simples y explicables.
//
// No es una predicción: es una clasificación con datos de hoy. Cada regla está escrita para que Joel
// vea POR QUÉ salió esa fase (lista "razones") y QUÉ tendría que pasar para cambiar ("señales").

import type { ClaveIndicador, Indicador } from "./indicadores";

export type Fase = "recuperacion" | "expansion" | "sobrecalentamiento" | "contraccion";

export type ResultadoFase = {
  fase: Fase;
  razones: string[];
  senales: string[]; // qué vigilar para el cambio a la siguiente fase
  riesgoRecesion: "bajo" | "medio" | "alto";
};

export function calcularFase(ind: Record<ClaveIndicador, Indicador>): ResultadoFase {
  const inf = ind.inflacion;
  const fed = ind.tasa_fed;
  const des = ind.desempleo;
  const emp = ind.empleos;
  const curva = ind.curva;

  const sahm = (() => {
    const m = des.nota?.match(/Sahm: \+?(-?[\d.]+)/);
    return m ? Number(m[1]) : null;
  })();
  const prom3Empleos = emp.anterior; // en "anterior" guardamos el promedio de 3 meses
  const inflacionAlta = inf.valor != null && inf.valor >= 3;
  const curvaInvertida = curva.valor != null && curva.valor < 0;

  // Riesgo de recesión: cuenta de alertas clásicas.
  let alertas = 0;
  if (sahm != null && sahm >= 0.3) alertas++;
  if (sahm != null && sahm >= 0.5) alertas++;
  if (prom3Empleos != null && prom3Empleos < 50) alertas++;
  if (curvaInvertida) alertas++;
  if (des.tendencia === "subiendo") alertas++;
  const riesgoRecesion = alertas >= 3 ? "alto" : alertas >= 1 ? "medio" : "bajo";

  const razones: string[] = [];
  let fase: Fase;

  if ((sahm != null && sahm >= 0.5) || (prom3Empleos != null && prom3Empleos < 0)) {
    fase = "contraccion";
    if (sahm != null && sahm >= 0.5) razones.push(`El desempleo subió ${sahm} puntos sobre su mínimo del último año (regla de Sahm activada).`);
    if (prom3Empleos != null && prom3Empleos < 0) razones.push(`Se están perdiendo empleos: promedio de ${prom3Empleos} mil al mes en los últimos 3 meses.`);
  } else if (inflacionAlta && (inf.tendencia !== "bajando" || fed.tendencia === "subiendo")) {
    fase = "sobrecalentamiento";
    razones.push(`La inflación está en ${inf.valor}% anual, por encima de la meta de 2% de la Fed${inf.tendencia === "subiendo" ? " y subiendo" : inf.tendencia === "estable" ? " y no baja" : ""}.`);
    if (fed.tendencia === "subiendo") razones.push(`La Fed está subiendo tasas (ahora ${fed.valor}%) para frenarla.`);
    else if (fed.tendencia === "estable") razones.push(`La Fed tiene las tasas en pausa en ${fed.valor}%, esperando a ver si la inflación cede.`);
  } else if (fed.tendencia === "bajando" && (des.tendencia !== "bajando" || (sahm != null && sahm > 0.2))) {
    fase = "recuperacion";
    razones.push(`La Fed está bajando tasas (ahora ${fed.valor}%) para reactivar la economía.`);
    razones.push(`El desempleo todavía está ${des.tendencia === "subiendo" ? "subiendo" : "alto respecto a su mínimo"} (${des.valor}%), típico del inicio de una recuperación.`);
  } else {
    fase = "expansion";
    razones.push(`La inflación está ${inflacionAlta ? "alta pero bajando" : "controlada"} (${inf.valor}%).`);
    razones.push(`El empleo aguanta: desempleo en ${des.valor}%${prom3Empleos != null ? ` y ${prom3Empleos} mil empleos nuevos al mes en promedio` : ""}.`);
  }

  if (curvaInvertida) razones.push("La curva de rendimientos está invertida: históricamente aparece antes de las recesiones.");

  const senales: Record<Fase, string[]> = {
    sobrecalentamiento: [
      "Que la inflación baje 3 meses seguidos y se acerque a 3%: la Fed podría pausar y luego bajar tasas.",
      "Que la Fed anuncie una pausa o hable de recortes: suele ser el inicio de un buen momento para acciones y oro.",
      "Que el desempleo empiece a subir (regla de Sahm cerca de 0.5): riesgo de pasar directo a contracción.",
      "Que el petróleo suba fuerte (guerra o Hormuz): alarga esta fase.",
    ],
    contraccion: [
      "Que la Fed empiece a bajar tasas rápido: el mercado suele tocar fondo antes de que la economía mejore.",
      "Que los empleos dejen de caer: señal de que lo peor pasó.",
      "Que la curva vuelva a ser positiva después de estar invertida.",
    ],
    recuperacion: [
      "Que el empleo vuelva a crecer de forma sostenida: entramos en expansión.",
      "Que la inflación empiece a subir otra vez: la Fed dejaría de bajar tasas.",
    ],
    expansion: [
      "Que la inflación pase de 3% y siga subiendo: entramos en sobrecalentamiento.",
      "Que la Fed empiece a subir tasas.",
      "Que el desempleo suba 0.3 puntos o más sobre su mínimo: posible enfriamiento.",
    ],
  };

  return { fase, razones, senales: senales[fase], riesgoRecesion };
}
