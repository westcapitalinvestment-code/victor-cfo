// Brújula Económica — la parte educativa. Todo el texto vive aquí para poder afinarlo sin tocar la
// lógica, y para que mañana, si se abre a clientes, solo haya que ajustar el tono en un solo lugar.

import type { ClaveIndicador } from "./indicadores";
import type { Fase } from "./fase";

export type InfoIndicador = {
  nombre: string;
  grupo: "Economía" | "La Fed y los bonos" | "Mercados";
  que: string;
  porque: string;
  siSube: string;
  siBaja: string;
  // Qué tendencia es "buena" para la economía (para el color). null = depende.
  buena: "subiendo" | "bajando" | null;
};

export const INFO: Record<ClaveIndicador, InfoIndicador> = {
  inflacion: {
    nombre: "Inflación (CPI)",
    grupo: "Economía",
    que: "Cuánto subieron los precios en los últimos 12 meses. La meta de la Fed es 2%.",
    porque: "Es lo que más mueve a la Fed. Si está alta, la Fed sube tasas; si baja, las recorta.",
    siSube: "La Fed se pone más dura → préstamos más caros, presión sobre acciones de tecnología y sobre el oro.",
    siBaja: "Abre la puerta a recortes de tasas → suele ser bueno para acciones, bonos y oro.",
    buena: "bajando",
  },
  inflacion_subyacente: {
    nombre: "Inflación subyacente",
    grupo: "Economía",
    que: "La inflación sin comida ni energía, que son lo más volátil.",
    porque: "Muestra si la inflación es de fondo o solo un brinco del petróleo. La Fed la mira mucho.",
    siSube: "La inflación se está pegando a toda la economía: la Fed tardará más en bajar tasas.",
    siBaja: "La inflación de fondo cede: los recortes de tasas se acercan.",
    buena: "bajando",
  },
  tasa_fed: {
    nombre: "Tasa de la Fed",
    grupo: "La Fed y los bonos",
    que: "El tope del rango de la tasa de interés que fija la Reserva Federal.",
    porque: "Es el freno y el acelerador de la economía. Todo lo demás (hipotecas, préstamos, tarjetas) se mueve con ella.",
    siSube: "Dinero más caro → la economía se enfría, el dólar sube, el oro y las acciones sufren.",
    siBaja: "Dinero más barato → la economía se activa, suelen subir acciones, oro y bienes raíces.",
    buena: null,
  },
  desempleo: {
    nombre: "Desempleo",
    grupo: "Economía",
    que: "El porcentaje de personas que buscan trabajo y no lo encuentran.",
    porque: "Si sube rápido, es la señal más confiable de recesión. Ojo: sube tarde, cuando el mercado ya cayó.",
    siSube: "La economía se enfría; la Fed tiende a bajar tasas pronto.",
    siBaja: "La economía está fuerte; si además hay inflación, la Fed no baja tasas.",
    buena: "bajando",
  },
  empleos: {
    nombre: "Empleos nuevos",
    grupo: "Economía",
    que: "Cuántos miles de empleos se crearon (o perdieron) el último mes. Sale el primer viernes de cada mes.",
    porque: "Es el pulso de la economía mes a mes. Mueve mucho el mercado el día que sale.",
    siSube: "Economía fuerte: bueno para ganancias de empresas, pero puede retrasar recortes de la Fed.",
    siBaja: "Economía débil: acerca los recortes de tasas, pero si cae bajo cero es señal de recesión.",
    buena: "subiendo",
  },
  bono10: {
    nombre: "Bono del Tesoro a 10 años",
    grupo: "La Fed y los bonos",
    que: "Lo que paga el gobierno de EE.UU. por prestarle dinero a 10 años.",
    porque: "Marca el precio de las hipotecas y compite con las acciones: si paga mucho, hay menos razón para arriesgarse.",
    siSube: "Hipotecas más caras, presión sobre acciones (sobre todo tecnología) y bienes raíces.",
    siBaja: "Alivio para hipotecas, bienes raíces y acciones de crecimiento.",
    buena: "bajando",
  },
  curva: {
    nombre: "Curva de rendimientos (10 años − 2 años)",
    grupo: "La Fed y los bonos",
    que: "La diferencia entre lo que pagan los bonos a 10 años y a 2 años.",
    porque: "Cuando se invierte (negativa) ha anunciado casi todas las recesiones, con 6 a 18 meses de adelanto.",
    siSube: "Se normaliza: menos riesgo de recesión (aunque a veces se normaliza justo cuando la recesión empieza).",
    siBaja: "Si pasa a negativa, alerta de recesión en los próximos meses.",
    buena: "subiendo",
  },
  petroleo: {
    nombre: "Petróleo (WTI)",
    grupo: "Mercados",
    que: "El precio del barril de crudo en EE.UU.",
    porque: "Es el canal por donde las guerras llegan a tu bolsillo: gasolina, transporte, comida, luz.",
    siSube: "Más inflación → la Fed no puede bajar tasas. Ganan las acciones de energía.",
    siBaja: "Menos inflación, alivio para consumidores y empresas.",
    buena: "bajando",
  },
  oro: {
    nombre: "Oro",
    grupo: "Mercados",
    que: "El precio de la onza de oro (futuros COMEX).",
    porque: "Refugio en crisis, pero no paga intereses: le va mal cuando las tasas suben y bien cuando bajan.",
    siSube: "Miedo, dólar débil o expectativa de tasas más bajas.",
    siBaja: "Tasas altas y dólar fuerte le quitan atractivo, aunque haya guerras.",
    buena: null,
  },
  sp500: {
    nombre: "S&P 500",
    grupo: "Mercados",
    que: "Las 500 empresas más grandes de EE.UU. Es el termómetro del mercado de acciones.",
    porque: "Se adelanta a la economía unos 6 meses: suele caer antes de una recesión y subir antes de la recuperación.",
    siSube: "El mercado espera mejores ganancias o tasas más bajas.",
    siBaja: "El mercado teme menos ganancias, tasas más altas o una recesión.",
    buena: "subiendo",
  },
  dolar: {
    nombre: "Dólar (índice amplio)",
    grupo: "Mercados",
    que: "Cuánto vale el dólar contra las monedas de los socios comerciales de EE.UU.",
    porque: "Sube con tasas altas y en crisis (refugio). Un dólar fuerte abarata lo importado pero pesa sobre el oro.",
    siSube: "Presión sobre el oro, las materias primas y los mercados emergentes.",
    siBaja: "Ayuda al oro, al petróleo y a las exportaciones.",
    buena: null,
  },
};

export type InfoFase = {
  nombre: string;
  emoji: string;
  resumen: string;
  // Lo que históricamente suele pasar en esta fase (tendencia general, no garantía).
  activos: { activo: string; tendencia: "↑↑" | "↑" | "→" | "↓" | "↓↓" | "↕"; nota: string }[];
  negocio: string[];
};

export const FASES: Record<Fase, InfoFase> = {
  recuperacion: {
    nombre: "Recuperación",
    emoji: "🌱",
    resumen: "La economía sale de un bache. La Fed baja tasas, el dinero se abarata y las empresas vuelven a crecer poco a poco. El desempleo todavía está alto.",
    activos: [
      { activo: "Acciones", tendencia: "↑↑", nota: "Suele ser la mejor fase: el mercado se adelanta a la mejora (empresas pequeñas, bancos, consumo, tecnología)." },
      { activo: "Bonos", tendencia: "↑", nota: "Las tasas bajando suben el precio de los bonos que ya existen." },
      { activo: "Oro", tendencia: "↑", nota: "Tasas bajas y dólar débil lo ayudan." },
      { activo: "Dólar", tendencia: "↓", nota: "Tasas más bajas le quitan atractivo." },
      { activo: "Bienes raíces", tendencia: "↑", nota: "Hipotecas más baratas reactivan la compra." },
      { activo: "Petróleo", tendencia: "↑", nota: "La demanda vuelve poco a poco." },
    ],
    negocio: [
      "Buen momento para financiar crecimiento: equipo, contratar, abrir servicios nuevos.",
      "Refinanciar deudas caras a tasas más bajas.",
      "Salir a vender: los clientes vuelven a tener presupuesto.",
    ],
  },
  expansion: {
    nombre: "Expansión",
    emoji: "☀️",
    resumen: "La economía crece con inflación controlada y buen empleo. Es la fase más larga y tranquila del ciclo.",
    activos: [
      { activo: "Acciones", tendencia: "↑", nota: "Suben con las ganancias de las empresas; tecnología y consumo suelen liderar." },
      { activo: "Bonos", tendencia: "→", nota: "Sin grandes cambios." },
      { activo: "Oro", tendencia: "→", nota: "Sin catalizador claro; se mueve por geopolítica." },
      { activo: "Dólar", tendencia: "→", nota: "Estable." },
      { activo: "Bienes raíces", tendencia: "↑", nota: "Demanda sana." },
      { activo: "Petróleo", tendencia: "↑", nota: "La demanda crece con la economía." },
    ],
    negocio: [
      "Crecer, pero ir guardando reservas para la siguiente fase.",
      "Fijar tasas de préstamos ahora (fijas, no variables) antes de que suban.",
      "Subir precios con calma: los clientes lo aceptan mejor cuando la economía va bien.",
    ],
  },
  sobrecalentamiento: {
    nombre: "Sobrecalentamiento (inflación)",
    emoji: "🔥",
    resumen: "La economía corre más rápido de lo sano y los precios suben. La Fed frena con tasas altas. Es la fase más volátil: las guerras y el petróleo la empeoran.",
    activos: [
      { activo: "Acciones", tendencia: "↕", nota: "Volátiles. Les va mejor a energía, materiales y empresas 'de valor'; la tecnología sufre con tasas altas." },
      { activo: "Bonos", tendencia: "↓", nota: "Tasas subiendo bajan el precio de los bonos viejos (los nuevos pagan más)." },
      { activo: "Oro", tendencia: "↕", nota: "Baja si la Fed sube tasas con fuerza (2026); sube si la inflación se sale de control." },
      { activo: "Dólar", tendencia: "↑", nota: "Tasas altas atraen dinero al dólar." },
      { activo: "Bienes raíces", tendencia: "↓", nota: "Hipotecas caras frenan la compra." },
      { activo: "Petróleo", tendencia: "↑", nota: "Muchas veces es la causa de la inflación." },
    ],
    negocio: [
      "Evitar deudas a tasa variable; pagar primero las más caras.",
      "Guardar efectivo: rinde bien en cuentas de ahorro de alto interés y protege para la siguiente fase.",
      "Revisar precios: tus costos están subiendo.",
      "Posponer compras grandes financiadas hasta que la Fed empiece a bajar tasas.",
    ],
  },
  contraccion: {
    nombre: "Enfriamiento / recesión",
    emoji: "❄️",
    resumen: "La economía se frena: menos ventas, despidos, desempleo subiendo. La Fed empieza a bajar tasas para rescatarla. El mercado suele tocar fondo ANTES de que la economía mejore.",
    activos: [
      { activo: "Acciones", tendencia: "↓", nota: "Caen al principio; resisten mejor salud, consumo básico y servicios públicos. El fondo llega antes que las buenas noticias." },
      { activo: "Bonos", tendencia: "↑↑", nota: "Los bonos largos suelen ser lo mejor: la Fed baja tasas." },
      { activo: "Oro", tendencia: "↑", nota: "Refugio y tasas bajando." },
      { activo: "Dólar", tendencia: "↑", nota: "Sube al principio como refugio, luego baja con los recortes." },
      { activo: "Bienes raíces", tendencia: "↓", nota: "Precios se ajustan; buenas oportunidades al final de la fase." },
      { activo: "Petróleo", tendencia: "↓", nota: "Menos demanda." },
    ],
    negocio: [
      "Cuidar el flujo de caja: cobrar a tiempo, recortar gastos que no producen.",
      "Tener 6 meses de gastos en reserva.",
      "Al final de la fase: oportunidades para comprar equipo, contratar talento o adquirir clientes más barato.",
    ],
  },
};

export type TipoEvento = "fed" | "cpi" | "empleo";

export type Evento = { fecha: string; tipo: TipoEvento; titulo: string; hora: string; decision?: boolean };

// Calendario oficial 2027 (verificado el 26-27 dic 2026):
//  - Fed: calendario revisado del 12 nov 2026 (federalreserve.gov). La reunión de octubre es solo de
//    estrategia, sin decisión de tasas; la de diciembre se movió a noviembre 16-17.
//  - CPI y Empleo: calendario de la BLS (bls.gov/schedule). 8:30 AM hora del Este = 9:30 AM en PR.
// Hora PR: la Fed anuncia a las 2:00 PM del Este = 3:00 PM en PR (EST, invierno) / 2:00 PM PR (EDT).
const FED_2027: [string, boolean][] = [
  ["2027-01-27", true],
  ["2027-03-17", true],
  ["2027-04-28", true],
  ["2027-06-09", true],
  ["2027-07-28", true],
  ["2027-09-15", true],
  ["2027-10-27", false],
  ["2027-11-17", true],
];
const CPI_2027: [string, string][] = [
  ["2027-01-13", "diciembre 2026"],
  ["2027-02-11", "enero"],
  ["2027-03-10", "febrero"],
  ["2027-04-13", "marzo"],
  ["2027-05-12", "abril"],
  ["2027-06-10", "mayo"],
  ["2027-07-14", "junio"],
  ["2027-08-11", "julio"],
  ["2027-09-14", "agosto"],
  ["2027-10-14", "septiembre"],
  ["2027-11-10", "octubre"],
  ["2027-12-10", "noviembre"],
];
const EMPLEO_2027: [string, string][] = [
  ["2027-01-08", "diciembre 2026"],
  ["2027-02-05", "enero"],
  ["2027-03-05", "febrero"],
  ["2027-04-02", "marzo"],
  ["2027-05-07", "abril"],
  ["2027-06-04", "mayo"],
  ["2027-07-02", "junio"],
  ["2027-08-06", "julio"],
  ["2027-09-03", "agosto"],
  ["2027-10-08", "septiembre"],
  ["2027-11-05", "octubre"],
  ["2027-12-03", "noviembre"],
];

export const CALENDARIO: Evento[] = [
  ...FED_2027.map(([fecha, decision]) => ({
    fecha,
    tipo: "fed" as const,
    titulo: decision ? "Decisión de tasas de la Fed" : "Reunión de la Fed (solo estrategia, sin decisión de tasas)",
    hora: "2:00 PM hora del Este",
    decision,
  })),
  ...CPI_2027.map(([fecha, mes]) => ({ fecha, tipo: "cpi" as const, titulo: `Inflación (CPI) de ${mes}`, hora: "8:30 AM hora del Este" })),
  ...EMPLEO_2027.map(([fecha, mes]) => ({ fecha, tipo: "empleo" as const, titulo: `Reporte de empleos de ${mes}`, hora: "8:30 AM hora del Este" })),
].sort((a, b) => a.fecha.localeCompare(b.fecha));

/** Qué significaría cada resultado, para el aviso del día antes. */
export function queEsperar(tipo: TipoEvento, ctx: { inflacion: number | null; tasa: number | null; desempleo: number | null }): string {
  if (tipo === "cpi") {
    const base = ctx.inflacion != null ? `Viene de ${ctx.inflacion}%.` : "";
    return `${base} Si sube, la Fed tiene razones para seguir dura (presión al oro y la tecnología). Si baja, se acercan los recortes de tasas (bueno para acciones y oro).`.trim();
  }
  if (tipo === "empleo") {
    const base = ctx.desempleo != null ? `El desempleo está en ${ctx.desempleo}%.` : "";
    return `${base} Muchos empleos = economía fuerte pero la Fed no baja tasas. Pocos o negativos = la Fed se acerca a recortar, pero sube el riesgo de recesión.`.trim();
  }
  const base = ctx.tasa != null ? `La tasa está en ${ctx.tasa}%.` : "";
  return `${base} Lo importante no es solo la decisión sino lo que diga el presidente de la Fed sobre los próximos meses: si habla de recortes, suele subir el mercado; si habla de más alzas, baja.`.trim();
}
