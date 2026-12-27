// Brújula Económica (27 dic 2026) — de dónde salen los números.
//
// Todo viene de fuentes públicas SIN clave:
//  - FRED (Reserva Federal de St. Louis), CSV directo: inflación, empleo, tasa de la Fed, bonos,
//    petróleo, S&P 500, dólar y curva de rendimientos.
//  - Yahoo Finance (chart API) solo para el oro, que FRED ya no publica.
// Si una fuente falla, ese indicador queda en null y la página/cron siguen con lo demás: nunca debe
// tumbarse la Brújula entera porque Yahoo devolvió un 429.

export type Punto = { fecha: string; valor: number };

export type Tendencia = "subiendo" | "bajando" | "estable";

export type Indicador = {
  clave: ClaveIndicador;
  valor: number | null; // el número que se muestra (ya transformado: % anual, miles de empleos, etc.)
  anterior: number | null; // el mismo número en el periodo de comparación
  tendencia: Tendencia;
  fecha: string | null; // fecha del último dato
  unidad: string;
  serie: Punto[]; // para la mini gráfica (ya transformada)
  nota?: string; // detalle corto calculado (ej. "por encima de su promedio de 200 días")
};

export type ClaveIndicador =
  | "inflacion"
  | "inflacion_subyacente"
  | "tasa_fed"
  | "desempleo"
  | "empleos"
  | "bono10"
  | "curva"
  | "petroleo"
  | "oro"
  | "sp500"
  | "dolar";

const UA = "Mozilla/5.0 (compatible; VICTOR-CFO/1.0; +https://www.victorcfo.com)";

async function conTimeout(url: string, ms = 12000): Promise<Response | null> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: { "user-agent": UA }, cache: "no-store" });
    return r.ok ? r : null;
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

export async function serieFred(id: string, desde: string): Promise<Punto[]> {
  const r = await conTimeout(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${id}&cosd=${desde}`);
  if (!r) return [];
  const texto = await r.text();
  return texto
    .trim()
    .split("\n")
    .slice(1)
    .map((l) => {
      const [fecha, v] = l.split(",");
      // FRED deja la celda vacía (o ".") cuando no hubo dato — p.ej. octubre 2025 por el cierre del
      // gobierno. Number("") es 0, así que hay que descartarlas antes o el desempleo "cae" a 0%.
      const limpio = (v ?? "").trim();
      return { fecha, valor: limpio === "" || limpio === "." ? NaN : Number(limpio) };
    })
    .filter((p) => p.fecha && Number.isFinite(p.valor));
}

async function serieYahoo(simbolo: string): Promise<Punto[]> {
  const r = await conTimeout(
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(simbolo)}?range=2y&interval=1d`
  );
  if (!r) return [];
  try {
    const j = await r.json();
    const res = j?.chart?.result?.[0];
    const ts: number[] = res?.timestamp ?? [];
    const cierres: (number | null)[] = res?.indicators?.quote?.[0]?.close ?? [];
    return ts
      .map((t, i) => ({ fecha: new Date(t * 1000).toISOString().slice(0, 10), valor: Number(cierres[i]) }))
      .filter((p) => Number.isFinite(p.valor) && p.valor > 0);
  } catch {
    return [];
  }
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const r2 = (n: number) => Math.round(n * 100) / 100;

function tendencia(actual: number | null, antes: number | null, umbral: number): Tendencia {
  if (actual == null || antes == null) return "estable";
  if (actual - antes > umbral) return "subiendo";
  if (antes - actual > umbral) return "bajando";
  return "estable";
}

/** Serie mensual de índice → % de cambio anual (12 meses). */
function anual(serie: Punto[]): Punto[] {
  // Por fecha, no por posición: si falta un mes (oct 2025, cierre del gobierno), contar 12 filas
  // atrás compararía contra 13 meses.
  const porFecha = new Map(serie.map((p) => [p.fecha, p.valor]));
  const out: Punto[] = [];
  for (const p of serie) {
    const [a, m, d] = p.fecha.split("-");
    const antes = porFecha.get(`${Number(a) - 1}-${m}-${d}`);
    if (antes) out.push({ fecha: p.fecha, valor: r1((p.valor / antes - 1) * 100) });
  }
  return out;
}

/** Serie mensual de nivel → cambio mes a mes (para empleos: miles de empleos nuevos). */
function cambioMensual(serie: Punto[]): Punto[] {
  const out: Punto[] = [];
  for (let i = 1; i < serie.length; i++) out.push({ fecha: serie[i].fecha, valor: Math.round(serie[i].valor - serie[i - 1].valor) });
  return out;
}

/** Diaria → un punto por semana (el último de cada semana), para que la mini gráfica no pese. */
function semanal(serie: Punto[]): Punto[] {
  const out: Punto[] = [];
  for (let i = 0; i < serie.length; i++) {
    const d = new Date(serie[i].fecha + "T12:00:00Z");
    const sig = serie[i + 1] ? new Date(serie[i + 1].fecha + "T12:00:00Z") : null;
    if (!sig || sig.getUTCDay() < d.getUTCDay() || (sig.getTime() - d.getTime()) / 864e5 >= 7) out.push(serie[i]);
  }
  return out;
}

function ultimo(serie: Punto[]): Punto | null {
  return serie.length ? serie[serie.length - 1] : null;
}

/** El valor de la serie N días (calendario) antes de su último dato. */
function haceDias(serie: Punto[], dias: number): Punto | null {
  const u = ultimo(serie);
  if (!u) return null;
  const limite = new Date(new Date(u.fecha + "T12:00:00Z").getTime() - dias * 864e5).toISOString().slice(0, 10);
  for (let i = serie.length - 1; i >= 0; i--) if (serie[i].fecha <= limite) return serie[i];
  return serie[0] ?? null;
}

function promedio(nums: number[]): number | null {
  return nums.length ? nums.reduce((s, n) => s + n, 0) / nums.length : null;
}

function mercado(clave: ClaveIndicador, unidad: string, diaria: Punto[], umbralPct: number): Indicador {
  const u = ultimo(diaria);
  const antes = haceDias(diaria, 91); // ~3 meses
  const ultimos200 = diaria.slice(-200).map((p) => p.valor);
  const prom200 = promedio(ultimos200);
  const cambioPct = u && antes ? ((u.valor - antes.valor) / antes.valor) * 100 : null;
  let nota: string | undefined;
  if (u && prom200) {
    const diff = ((u.valor - prom200) / prom200) * 100;
    nota = `${diff >= 0 ? "Por encima" : "Por debajo"} de su promedio de 200 días (${diff >= 0 ? "+" : ""}${r1(diff)}%)`;
  }
  return {
    clave,
    valor: u ? r2(u.valor) : null,
    anterior: antes ? r2(antes.valor) : null,
    tendencia: cambioPct == null ? "estable" : cambioPct > umbralPct ? "subiendo" : cambioPct < -umbralPct ? "bajando" : "estable",
    fecha: u?.fecha ?? null,
    unidad,
    serie: semanal(diaria.slice(-260)),
    nota,
  };
}

/** Busca todo y devuelve los indicadores listos para mostrar y para calcular la fase. */
export async function obtenerIndicadores(): Promise<Record<ClaveIndicador, Indicador>> {
  const hoy = new Date();
  const desdeMensual = new Date(Date.UTC(hoy.getUTCFullYear() - 4, 0, 1)).toISOString().slice(0, 10);
  const desdeDiaria = new Date(hoy.getTime() - 400 * 864e5).toISOString().slice(0, 10);
  const desdeFed = new Date(Date.UTC(hoy.getUTCFullYear() - 3, 0, 1)).toISOString().slice(0, 10);

  const [cpi, core, unrate, payems, fed, dgs10, curva, wti, sp, dolar, oro] = await Promise.all([
    serieFred("CPIAUCSL", desdeMensual),
    serieFred("CPILFESL", desdeMensual),
    serieFred("UNRATE", desdeMensual),
    serieFred("PAYEMS", desdeMensual),
    serieFred("DFEDTARU", desdeFed),
    serieFred("DGS10", desdeDiaria),
    serieFred("T10Y2Y", desdeDiaria),
    serieFred("DCOILWTICO", desdeDiaria),
    serieFred("SP500", desdeDiaria),
    serieFred("DTWEXBGS", desdeDiaria),
    serieYahoo("GC=F"),
  ]);

  // Inflación: % anual; tendencia contra hace 3 meses.
  const cpiA = anual(cpi);
  const coreA = anual(core);
  const mensualInd = (clave: ClaveIndicador, unidad: string, serie: Punto[], umbral: number, atras = 3): Indicador => {
    const u = ultimo(serie);
    const antes = serie.length > atras ? serie[serie.length - 1 - atras] : null;
    return {
      clave,
      valor: u?.valor ?? null,
      anterior: antes?.valor ?? null,
      tendencia: tendencia(u?.valor ?? null, antes?.valor ?? null, umbral),
      fecha: u?.fecha ?? null,
      unidad,
      serie: serie.slice(-36),
    };
  };

  // Empleos: miles nuevos por mes; se compara el promedio de 3 meses con el de los 3 anteriores.
  const empleos = cambioMensual(payems);
  const prom3 = promedio(empleos.slice(-3).map((p) => p.valor));
  const prom3Antes = promedio(empleos.slice(-6, -3).map((p) => p.valor));
  const indEmpleos: Indicador = {
    clave: "empleos",
    valor: ultimo(empleos)?.valor ?? null,
    anterior: prom3 != null ? Math.round(prom3) : null,
    tendencia: tendencia(prom3, prom3Antes, 25),
    fecha: ultimo(empleos)?.fecha ?? null,
    unidad: "mil",
    serie: empleos.slice(-36),
    nota: prom3 != null ? `Promedio de los últimos 3 meses: ${Math.round(prom3)} mil` : undefined,
  };

  // Desempleo + regla de Sahm (sube 0.5 puntos sobre el mínimo del último año = señal de recesión).
  const indDesempleo = mensualInd("desempleo", "%", unrate, 0.15);
  const prom3Un = unrate.map((_, i) => (i >= 2 ? (unrate[i].valor + unrate[i - 1].valor + unrate[i - 2].valor) / 3 : null));
  const actual3 = prom3Un[prom3Un.length - 1];
  const min12 = Math.min(...(prom3Un.slice(-13, -1).filter((v) => v != null) as number[]));
  const sahm = actual3 != null && Number.isFinite(min12) ? r2(actual3 - min12) : null;
  if (sahm != null) indDesempleo.nota = `Regla de Sahm: ${sahm >= 0 ? "+" : ""}${sahm} (0.5 o más = señal de recesión)`;

  // Tasa de la Fed: dirección = comparar con hace 6 meses; última vez que cambió.
  const fedU = ultimo(fed);
  const fed6 = haceDias(fed, 182);
  let ultimoCambio: string | null = null;
  for (let i = fed.length - 1; i > 0; i--) {
    if (fed[i].valor !== fed[i - 1].valor) {
      ultimoCambio = `${fed[i].valor > fed[i - 1].valor ? "Subió" : "Bajó"} el ${fed[i].fecha}`;
      break;
    }
  }
  const indFed: Indicador = {
    clave: "tasa_fed",
    valor: fedU?.valor ?? null,
    anterior: fed6?.valor ?? null,
    tendencia: tendencia(fedU?.valor ?? null, fed6?.valor ?? null, 0.01),
    fecha: fedU?.fecha ?? null,
    unidad: "%",
    serie: semanal(fed).slice(-160),
    nota: ultimoCambio ?? undefined,
  };

  const indCurva = mercado("curva", "pts", curva, 0); // tendencia la decide abajo con puntos
  const cU = ultimo(curva);
  const c3 = haceDias(curva, 91);
  indCurva.tendencia = tendencia(cU?.valor ?? null, c3?.valor ?? null, 0.1);
  indCurva.nota = cU ? (cU.valor < 0 ? "Invertida: los bonos de 2 años pagan más que los de 10 (alerta clásica de recesión)" : "Normal (positiva)") : undefined;

  const indBono = mercado("bono10", "%", dgs10, 0);
  const b3 = haceDias(dgs10, 91);
  indBono.tendencia = tendencia(ultimo(dgs10)?.valor ?? null, b3?.valor ?? null, 0.15);

  return {
    inflacion: mensualInd("inflacion", "%", cpiA, 0.2),
    inflacion_subyacente: mensualInd("inflacion_subyacente", "%", coreA, 0.2),
    tasa_fed: indFed,
    desempleo: indDesempleo,
    empleos: indEmpleos,
    bono10: indBono,
    curva: indCurva,
    petroleo: mercado("petroleo", "$", wti, 7),
    oro: mercado("oro", "$", oro, 5),
    sp500: mercado("sp500", "pts", sp, 4),
    dolar: mercado("dolar", "pts", dolar, 2),
  };
}
