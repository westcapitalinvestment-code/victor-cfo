import type Anthropic from "@anthropic-ai/sdk";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { buscarEstrategia } from "@/lib/victor/estrategias-financieras";
import { buscarConocimiento } from "@/lib/victor/conocimiento-financiero";
import { buscarIdentidadCultural } from "@/lib/victor/identidad-cultural";
import { direccionCategoriaValida } from "@/lib/direccion-categoria";
import { fechaHoyPR, diasHastaPR } from "@/lib/hora-pr";
import { claveCicloUso, progresoCicloUso } from "@/lib/ciclo-uso";
import { limiteMensualIaCentavos, centavosAMicrotokens } from "@/lib/limites-ia";
import { esFounder } from "@/lib/founder";
import { obtenerEstimadoImpuestos } from "@/lib/impuestos-estimados-server";
import { evaluarIncentivosEntidad } from "@/lib/incentivos-server";
import { INDUSTRIAS, PREGUNTA_DATO, nombreIndustria } from "@/lib/incentivos";
import { nominaIncluidaEnPlan } from "@/lib/stripe";
import { cargarParametros, cargarConfigEntidad } from "@/lib/nomina-server";
import { calcularEmpleado, PERIODOS_POR_ANIO, type EmpleadoNomina, type Frecuencia } from "@/lib/nomina";
import { aHoraPR, evaluarCumplimiento, NOMBRE_REGLA, REGLAS_POR_DEFECTO, type ReglasRiesgo, type Trade, type TradeEvaluado } from "@/lib/trading";
import {
  clasificarCambios,
  columnasDeGrupo,
  cuandoLocal,
  describirBloqueos,
  estadoHorario,
  ETIQUETA_CAMPO,
  fechaLocal,
  normalizarBloqueos,
  offsetMin,
  sesionDeInstante,
  zonaValida,
  type FilaReglas,
} from "@/lib/trading-bloqueos";
import { aplicarPendientes, guardarReglas, listarPendientes, textoValor } from "@/lib/trading-reglas-server";
import { CFO_TOOLS, CFO_TOOL_NAMES, executeCfoTool } from "@/lib/victor/cfo-finanzas";

// ---------- Cambios de reglas de trading desde el chat (22 nov 2026) ----------
const DIA_NUM: Record<string, number> = { domingo: 0, lunes: 1, martes: 2, "miércoles": 3, miercoles: 3, jueves: 4, viernes: 5, "sábado": 6, sabado: 6 };

function cambiosTradingDesdeInput(input: Record<string, unknown>, actual: FilaReglas): { cambios: FilaReglas; reiniciar: boolean; diasPrueba: number; error?: string } {
  const c: FilaReglas = {};
  const def = (k: string) => input[k] !== undefined && input[k] !== null;
  const entero = (k: string, min: number) => {
    const v = Math.round(Number(input[k]));
    return Number.isFinite(v) && v >= min ? v : null;
  };
  const fail = (error: string) => ({ cambios: {}, reiniciar: false, diasPrueba: 14, error });
  if (def("perdida_max_dia_usd")) {
    const v = Number(input.perdida_max_dia_usd);
    if (!(v > 0)) return fail("La pérdida máxima del día tiene que ser mayor que $0.");
    c.guard_daily_loss_usd = Math.round(v * 100) / 100;
  }
  if (def("max_perdedores_dia")) {
    const v = entero("max_perdedores_dia", 1);
    if (v === null) return fail("Las pérdidas permitidas al día tienen que ser 1 o más.");
    c.max_perdedores_dia = v;
  }
  if (def("max_trades_dia")) {
    const v = entero("max_trades_dia", 0);
    if (v === null) return fail("Los trades al día tienen que ser 0 (sin límite) o más.");
    c.max_trades_dia = v;
  }
  if (def("max_abiertos")) {
    const v = entero("max_abiertos", 1);
    if (v === null) return fail("Los trades abiertos a la vez tienen que ser 1 o más.");
    c.guard_max_open = v;
  }
  if (def("espera_tras_perdida_min")) {
    const v = entero("espera_tras_perdida_min", 0);
    if (v === null) return fail("La espera después de perder tiene que ser 0 o más minutos.");
    c.espera_tras_perdida_min = v;
  }
  if (def("riesgo_por_trade_pct")) {
    const v = Number(input.riesgo_por_trade_pct);
    if (!(v > 0 && v <= 100)) return fail("El riesgo por trade tiene que estar entre 0 y 100%.");
    c.riesgo_por_trade_pct = v;
  }
  if (def("activos_prohibidos")) {
    c.guard_blocked_symbols = String(input.activos_prohibidos).toUpperCase().replace(/[^A-Z0-9._,#-]/g, "").split(",").filter(Boolean).join(",");
  }
  if (def("horario_horas")) c.horario_ventanas = Array.isArray(input.horario_horas) ? input.horario_horas : [];
  if (def("horario_sesiones")) c.horario_sesiones = Array.isArray(input.horario_sesiones) ? input.horario_sesiones : [];
  if (def("dias_bloqueados")) {
    const l = Array.isArray(input.dias_bloqueados) ? input.dias_bloqueados : [];
    c.dias_bloqueados = l.map((d) => DIA_NUM[String(d).toLowerCase().trim()]).filter((d) => d !== undefined);
  }
  if (input.quitar_pausas === true || def("agregar_pausa")) {
    let pausas = input.quitar_pausas === true ? [] : normalizarBloqueos(actual).pausas;
    const p = input.agregar_pausa as Record<string, unknown> | undefined;
    if (p && typeof p === "object") {
      const re = /^\d{4}-\d{2}-\d{2}$/;
      if (!re.test(String(p.desde ?? "")) || !re.test(String(p.hasta ?? ""))) return fail("Las fechas de la pausa tienen que ser YYYY-MM-DD.");
      pausas = [...pausas, { desde: String(p.desde), hasta: String(p.hasta), ...(typeof p.motivo === "string" && p.motivo.trim() ? { motivo: p.motivo.trim().slice(0, 60) } : {}) }];
    }
    c.pausas = pausas;
  }
  if (def("noticias_min")) {
    const v = entero("noticias_min", 0);
    if (v === null || ![0, 15, 30, 60].includes(v)) return fail("El bloqueo por noticias es 0, 15, 30 o 60 minutos.");
    c.noticias_min = v;
  }
  if (def("zona_horaria")) {
    const z = zonaValida(input.zona_horaria);
    if (z !== String(input.zona_horaria)) return fail(`No reconozco la zona horaria "${String(input.zona_horaria)}". Usa una como America/Puerto_Rico o Europe/Madrid.`);
    c.zona_horaria = z;
  }
  const diasPrueba = Math.min(90, Math.max(14, Math.round(Number(input.prueba_dias ?? 14)) || 14));
  return { cambios: c, reiniciar: input.reiniciar_prueba === true, diasPrueba };
}

function resumenCambiosTrading(actual: FilaReglas, cambios: FilaReglas): { lineas: string[]; afloja: boolean } {
  const clas = clasificarCambios(actual, cambios);
  const lineas: string[] = [];
  const linea = (g: string, cuando: string) => {
    if (g === "horario") {
      const a = describirBloqueos({ ...normalizarBloqueos(actual), pausas: [], noticiasMin: 0 }).join(" ") || "sin límite de horario";
      const d = describirBloqueos({ ...normalizarBloqueos({ ...actual, ...cambios }), pausas: [], noticiasMin: 0 }).join(" ") || "sin límite de horario";
      lineas.push(`• Horario: antes "${a}" → ahora "${d}" — ${cuando}`);
      return;
    }
    const cols = columnasDeGrupo(g);
    const antes = cols.map((k) => textoValor(k, actual[k])).join(", ");
    const despues = cols.map((k) => textoValor(k, cambios[k])).join(", ");
    lineas.push(`• ${ETIQUETA_CAMPO[g] ?? g}: ${antes} → ${despues} — ${cuando}`);
  };
  for (const g of clas.aprieta) linea(g, "aplica AL INSTANTE (aprieta)");
  for (const g of clas.afloja) linea(g, "aplica DESDE MAÑANA a medianoche en su hora (afloja)");
  return { lineas, afloja: clas.afloja.length > 0 };
}

// El texto real del banco (description_raw) casi nunca coincide palabra
// por palabra con cómo el usuario describe una transacción en el chat —
// ej. el usuario dice "la ATH Móvil de $100 de Martín Mercado" pero el
// banco guarda "TRANF ATHM MARTIN MERCADO 8610 ON 08/15/26" (sin la
// palabra "Móvil", sin acentos, sin "de"). Antes categorizarUna armaba UN
// solo ILIKE con la frase completa tal cual venía — si el modelo pasaba
// más de una palabra que no calzara exacto en el texto del banco, la
// búsqueda entera fallaba con "no encontrada" aunque la transacción
// correcta sí estuviera ahí. Esta función parte la frase en palabras
// sueltas, bota conectores/palabras de una letra y tokens que son solo
// números (el monto ya se compara aparte con `monto`), y esas palabras se
// usan luego con OR (cualquiera que aparezca) en vez de exigir la frase
// completa — así "Martín Mercado" sigue encontrando la transacción aunque
// "ATH Móvil" no aparezca literalmente en el texto del banco.
const CONECTORES_BUSQUEDA = new Set([
  "de", "del", "la", "el", "los", "las", "un", "una", "unos", "unas",
  "con", "por", "para", "en", "y", "o", "a", "al",
]);
// Si entre varias categorías parecidas hay UNA cuyo nombre es exactamente
// el que se pidió (sin importar mayúsculas/acentos), esa gana. Bug real 29
// nov 2026: "Nómina" chocaba con "Nómina (externa) - ..." por el ilike
// %Nómina% y VICTOR no podía categorizar nada como "Nómina" a secas.
function normCategoria(t: string): string {
  return t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}
function preferirExacta<T extends { nombre: string }>(lista: T[], buscado: string): T[] {
  if (lista.length <= 1) return lista;
  const b = normCategoria(buscado);
  const exactas = lista.filter((c) => normCategoria(c.nombre) === b);
  return exactas.length === 1 ? exactas : lista;
}
function palabrasClave(descripcion: string): string[] {
  return Array.from(
    new Set(
      descripcion
        .normalize("NFD")
        .replace(/[̀-ͯ]/g, "") // quita acentos: "Móvil" → "Movil"
        .replace(/[^\p{L}\p{N}\s]/gu, " ") // quita $, comas, etc.
        .toLowerCase()
        .split(/\s+/)
        .filter((p) => p.length >= 3 && !CONECTORES_BUSQUEDA.has(p) && !/^\d+$/.test(p))
    )
  );
}
// Arma el filtro OR de Supabase/PostgREST a partir de las palabras clave;
// si no queda ninguna palabra útil (frase muy corta o solo conectores),
// vuelve al comportamiento anterior (la frase completa tal cual) para no
// dejar la búsqueda sin ningún filtro.
function filtroDescripcion(descripcion: string): { or?: string; ilikeCompleta?: string } {
  const palabras = palabrasClave(descripcion);
  if (palabras.length === 0) return { ilikeCompleta: descripcion };
  return { or: palabras.map((p) => `description_raw.ilike.%${p}%`).join(",") };
}

// Las "manos" de VICTOR — acciones reales que puede ejecutar dentro de la
// app, no solo hablar de ellas. Alcance Core únicamente por ahora (metas,
// documentos/alertas). Cuando Pro esté listo, se añaden más tools aquí
// (facturas, clientes) siguiendo el mismo patrón — no hay que tocar la
// ruta que las llama.
//
// Seguridad: cada ejecución usa el cliente de Supabase de la petición
// actual (el del usuario logueado, con su cookie de sesión), así que RLS
// aplica exactamente igual que si el usuario lo hiciera desde la UI —
// VICTOR nunca puede tocar filas de otro usuario, sin importar lo que el
// modelo "decida" hacer.

export const VICTOR_TOOLS: Anthropic.Tool[] = [
  {
    name: "crear_meta",
    description:
      "Crea una nueva meta de ahorro personal para el usuario (aparece en la card 'Metas' de su Inicio). " +
      "Úsalo cuando el usuario te diga que quiere ahorrar para algo concreto y te dé (o puedas confirmar con " +
      "él) un nombre y un monto objetivo.",
    input_schema: {
      type: "object",
      properties: {
        nombre: { type: "string", description: "Nombre corto de la meta, ej. 'Fondo de emergencia' o 'Vacaciones diciembre'." },
        monto_objetivo: { type: "number", description: "Monto total que el usuario quiere ahorrar." },
        monto_actual: { type: "number", description: "Cuánto ya tiene ahorrado hacia esto, si lo menciona. Si no dice nada, usa 0." },
        fecha_objetivo: {
          type: "string",
          description: "Fecha límite en formato YYYY-MM-DD, solo si el usuario la menciona. Omite el campo si no aplica.",
        },
        entidad: { type: "string", description: "A quién pertenece: \"personal\" o el nombre (o parte del nombre) de uno de sus negocios, ej. \"VIP Medical\". Si el usuario tiene negocios y no dijo dónde va, PREGÚNTALE antes de llamar esta herramienta." },
      },
      required: ["nombre", "monto_objetivo"],
    },
  },
  {
    name: "actualizar_progreso_meta",
    description:
      "Actualiza cuánto lleva ahorrado el usuario en una meta que YA existe (busca por nombre entre sus metas " +
      "activas). Úsalo cuando el usuario diga que abonó, ahorró, o quiere ajustar el monto de una meta que ya " +
      "tiene creada. El monto que des es el TOTAL acumulado, no el incremento — si el usuario dice 'le añadí " +
      "$50', suma tú mismo al monto actual que ya conoces por el contexto y manda el total.",
    input_schema: {
      type: "object",
      properties: {
        nombre_meta: { type: "string", description: "Nombre (o parte del nombre) de la meta a actualizar." },
        nuevo_monto_actual: { type: "number", description: "El nuevo monto TOTAL acumulado en la meta." },
      },
      required: ["nombre_meta", "nuevo_monto_actual"],
    },
  },
  {
    name: "editar_meta",
    description:
      "Edita el nombre y/o el monto objetivo de una meta que YA existe (busca por nombre entre sus metas " +
      "activas). Úsalo cuando el usuario quiera renombrar una meta o cambiar cuánto quiere ahorrar en total — " +
      "para actualizar solo lo AHORRADO hasta ahora usa mejor actualizar_progreso_meta.",
    input_schema: {
      type: "object",
      properties: {
        nombre_meta: { type: "string", description: "Nombre (o parte del nombre) de la meta a editar." },
        nuevo_nombre: { type: "string", description: "Nuevo nombre de la meta, solo si el usuario lo quiere cambiar." },
        nuevo_monto_objetivo: { type: "number", description: "Nuevo monto objetivo total, solo si el usuario lo quiere cambiar." },
      },
      required: ["nombre_meta"],
    },
  },
  {
    name: "eliminar_meta",
    description:
      "Elimina (borra) una meta existente del usuario. Úsalo cuando el usuario pida borrar, eliminar, quitar, " +
      "o cancelar una meta — por ejemplo si se creó duplicada o ya no aplica. Si hay más de una meta parecida " +
      "al nombre que dio, no elimines nada: pídele que aclare cuál, mencionando los nombres exactos.",
    input_schema: {
      type: "object",
      properties: {
        nombre_meta: { type: "string", description: "Nombre (o parte del nombre) de la meta a eliminar." },
      },
      required: ["nombre_meta"],
    },
  },
  {
    name: "crear_documento",
    description:
      "Guarda un documento con su fecha de vencimiento en Documentos del usuario — esto es lo que genera las " +
      "alertas (90/30/7 días antes de vencer) en su Inicio. Úsalo cuando el usuario mencione una licencia, " +
      "permiso, seguro, contrato, o cualquier cosa con fecha de vencimiento que quiera que le recuerdes.",
    input_schema: {
      type: "object",
      properties: {
        nombre: { type: "string", description: "Nombre del documento, ej. 'Licencia de conducir' o 'Póliza de auto'." },
        tipo: { type: "string", description: "Categoría breve: seguro, licencia, permiso, contrato, u otro." },
        fecha_vencimiento: { type: "string", description: "Fecha de vencimiento en formato YYYY-MM-DD, si el usuario la da." },
        entidad: { type: "string", description: "A quién pertenece: \"personal\" o el nombre (o parte del nombre) de uno de sus negocios, ej. \"VIP Medical\". Si el usuario tiene negocios y no dijo dónde va, PREGÚNTALE antes de llamar esta herramienta." },
      },
      required: ["nombre"],
    },
  },
  {
    name: "categorizar_transaccion",
    description:
      "Asigna (o corrige) la categoría de UNA sola transacción bancaria ya existente — úsalo solo para " +
      "correcciones puntuales en la conversación, cuando el usuario diga cosas como 'esa compra en Uber es " +
      "transporte' o 'lo de Amazon de ayer fue ropa'. Si vas a categorizar VARIAS a la vez (por ejemplo " +
      "después de revisar_gastos_sin_categorizar), NO llames esta herramienta repetidamente — usa " +
      "categorizar_transacciones_lote una sola vez con todas juntas, es mucho más eficiente. Busca la " +
      "transacción por parte de su descripción (el nombre del comercio suele bastar) y la categoría por su " +
      "nombre en español — usa EXACTAMENTE los nombres que te dio revisar_gastos_sin_categorizar en " +
      "'Categorías disponibles', nunca inventes un nombre parecido que no esté en esa lista. Si hay varias " +
      "transacciones con la misma descripción, usa el monto Y la fecha (si los tienes) para distinguir cuál " +
      "es — esto pasa seguido con gastos recurrentes idénticos (mismo comercio, mismo monto, cada mes). Si " +
      "aun con monto y fecha sigue habiendo ambigüedad (dos transacciones REALMENTE idénticas el mismo día — " +
      "ej. dos abonos de 'Ahorro Directo' por el mismo monto el mismo día, que son movimientos distintos y " +
      "reales, no un duplicado de datos), usa el campo transaction_id si lo tienes de " +
      "revisar_gastos_sin_categorizar — resuelve sin ambigüedad. Si no lo tienes, no adivines — pregúntale cuál es.",
    input_schema: {
      type: "object",
      properties: {
        descripcion_transaccion: { type: "string", description: "Parte del nombre/descripción del comercio, tal como aparece en el gasto (ej. 'Uber', 'Amazon', 'Pueblo')." },
        monto: { type: "number", description: "Monto exacto de la transacción, si el usuario lo mencionó — ayuda a distinguir cuál transacción es cuando hay varias parecidas." },
        fecha: { type: "string", description: "Fecha exacta de la transacción en formato YYYY-MM-DD, si la tienes — imprescindible para distinguir gastos recurrentes idénticos (mismo comercio, mismo monto, distinta fecha)." },
        transaction_id: { type: "string", description: "El id exacto de la transacción, SOLO si lo tienes porque salió en el listado de revisar_gastos_sin_categorizar — úsalo para transacciones que son genuinamente idénticas (mismo comercio, monto y fecha, ej. dos transferencias del mismo día) y que por eso no se pueden distinguir de otra forma. Nunca lo muestres al usuario en el chat, es solo para uso interno tuyo." },
        nombre_categoria: { type: "string", description: "Nombre de la categoría a asignar, en español — debe ser EXACTAMENTE uno de los nombres reales de la lista de categorías (ej. 'Transporte y gasolina', 'Supermercado', 'Restaurantes y comida rápida', 'Ropa y accesorios'), nunca uno inventado." },
      },
      required: ["descripcion_transaccion", "nombre_categoria"],
    },
  },
  {
    name: "categorizar_transacciones_lote",
    description:
      "Igual que categorizar_transaccion, pero para VARIAS transacciones en una sola llamada — úsala siempre " +
      "que estés categorizando en lote después de revisar_gastos_sin_categorizar, con TODAS las que reconozcas " +
      "con alta confianza en una sola llamada a esta herramienta, nunca una por una con categorizar_transaccion. " +
      "Cada elemento de 'items' sigue las mismas reglas que categorizar_transaccion (descripción + categoría " +
      "exacta de la lista, monto y fecha cuando los tengas, y transaction_id para las que sean genuinamente " +
      "idénticas entre sí — mismo comercio, monto y fecha, como dos transferencias del mismo día — donde " +
      "monto/fecha no bastan para distinguirlas). El resultado te dice cuáles se categorizaron y cuáles no " +
      "(con la razón) — las que fallaron por ambigüedad y no tenías su id, pregúntaselas al usuario agrupadas " +
      "en un mensaje, no las reintentes adivinando.",
    input_schema: {
      type: "object",
      properties: {
        items: {
          type: "array",
          description: "Lista de transacciones a categorizar en un solo lote.",
          items: {
            type: "object",
            properties: {
              descripcion_transaccion: { type: "string", description: "Parte del nombre/descripción del comercio, tal como aparece en el gasto." },
              monto: { type: "number", description: "Monto exacto de la transacción, si lo tienes." },
              fecha: { type: "string", description: "Fecha exacta en formato YYYY-MM-DD, si la tienes." },
              transaction_id: { type: "string", description: "El id exacto de la transacción, si lo tienes de revisar_gastos_sin_categorizar — imprescindible cuando hay transacciones genuinamente idénticas (mismo comercio, monto y fecha) para categorizar cada una por separado sin ambigüedad. Nunca lo muestres al usuario." },
              nombre_categoria: { type: "string", description: "Nombre EXACTO de la categoría a asignar, de la lista real de categorías disponibles." },
            },
            required: ["descripcion_transaccion", "nombre_categoria"],
          },
        },
      },
      required: ["items"],
    },
  },
  {
    name: "buscar_transacciones_por_comercio",
    description:
      "Busca, en TODO el historial del usuario (categorizado o no — a diferencia de " +
      "revisar_gastos_sin_categorizar, que solo trae lo pendiente), transacciones cuya descripción del banco " +
      "coincida con uno o más términos/comercios. Úsala cuando el usuario pida mover o recategorizar TODO lo " +
      "de un comercio o patrón (ej. 'crea la categoría Préstamos estudiantiles y pon ahí todo lo de Moela y " +
      "Student Aid', o 'mueve todos los Uber Eats a Restaurantes') — no le pidas que te copie cada transacción " +
      "una por una, esta herramienta te trae los ids reales para que tú hagas el trabajo. Cada resultado trae " +
      "su id entre corchetes (guárdalo internamente, nunca lo repitas al usuario) y su categoría ACTUAL, si " +
      "tiene una — con esos ids, categoriza todo de una vez con UNA sola llamada a categorizar_transacciones_lote " +
      "mandando el transaction_id de cada una (así recategoriza aunque ya tuviera categoría, que es justo el " +
      "caso de uso aquí). Si el total de coincidencias es alto, dile al usuario cuántas encontraste antes de " +
      "moverlas todas, por si alguna no debería incluirse (ej. un término muy genérico que también matchea " +
      "otra cosa) — para patrones claros y específicos como un nombre de comercio, procede directo sin preguntar. " +
      "TAMBIÉN es la herramienta para preguntas puntuales del tipo '¿cuánto pagué de X en tal período?' " +
      "(cargos bancarios, un suplidor, Uber, la luz, un cliente que me paga): manda desde/hasta y te devuelve " +
      "el TOTAL de todas las coincidencias (salidas y entradas por separado) y el desglose por mes, aunque la " +
      "lista de detalle venga cortada. Prueba varios términos si el banco lo escribe distinto. NUNCA digas que " +
      "un período no está en la base de datos sin haberlo consultado con fechas.",
    input_schema: {
      type: "object",
      properties: {
        terminos: {
          type: "array",
          description: "Uno o más fragmentos de texto a buscar en la descripción bancaria (ej. ['Moela', 'Student Aid', 'Nelnet']). Cualquier transacción que contenga AL MENOS UNO de estos términos se incluye.",
          items: { type: "string" },
        },
        limite: { type: "number", description: "Cuántas transacciones traer como máximo. Si no se especifica, usa 80 (tope 200)." },
        desde: { type: "string", description: "Opcional, YYYY-MM-DD: solo transacciones desde esa fecha." },
        hasta: { type: "string", description: "Opcional, YYYY-MM-DD (inclusive)." },
      },
      required: ["terminos"],
    },
  },
  {
    name: "revisar_gastos_sin_categorizar",
    description:
      "Trae la lista real de transacciones bancarias del usuario que TODAVÍA no tienen categoría — la " +
      "'bandeja pendiente' de verdad, sacada directo de su banco conectado por Plaid. NO le pidas al usuario " +
      "que te copie y pegue lo que ve en pantalla — usa esta herramienta. Úsala cuando te pida revisar, " +
      "categorizar, o clasificar sus gastos, o pregunte qué le falta categorizar. Por defecto (sin " +
      "entidad_nombre) mira TODO: Personal + todas sus entidades de negocio, y cada transacción dice de cuál es — " +
      "si el usuario pregunta solo por una entidad específica (ej. 'revisa lo de VIP Medical'), manda su nombre en " +
      "entidad_nombre, o 'personal' para solo Personal. El resultado siempre trae cuántas quedan pendientes en " +
      "Personal y en cada entidad: nunca digas que no hay nada pendiente si alguna de ellas tiene más de cero. Cada transacción del listado trae su id real entre " +
      "corchetes al inicio — guárdalo internamente (nunca lo repitas al usuario) y mándalo como " +
      "transaction_id en categorizar_transacciones_lote para las que sean genuinamente idénticas entre sí " +
      "(mismo comercio, monto y fecha — ej. dos transferencias del mismo día a la misma cuenta, que son " +
      "movimientos reales distintos, no un error de datos) — sin el id, esas nunca se pueden distinguir por " +
      "texto. Después de ver la lista, categoriza tú mismo, en UNA sola llamada a " +
      "categorizar_transacciones_lote con todas juntas, las que reconozcas con alta confianza por el nombre " +
      "del comercio, sin preguntar — nunca uses categorizar_transaccion una por una para esto. Solo " +
      "pregúntale al usuario, agrupadas en un mensaje, las que de verdad sean ambiguas.",
    input_schema: {
      type: "object",
      properties: {
        limite: { type: "number", description: "Cuántas transacciones traer como máximo. Si no se especifica, usa 40." },
        entidad_nombre: {
          type: "string",
          description: "Nombre (o parte) de la entidad de negocio a revisar, si el usuario pidió una entidad específica, o 'personal' para solo Personal. Si se omite (o 'todas'), se revisa Personal + todas las entidades juntas.",
        },
      },
      required: [],
    },
  },
  {
    name: "verificar_cuentas_conectadas",
    description:
      "Consulta en vivo qué cuentas de banco (Plaid) y cuentas manuales están conectadas ahora mismo, para " +
      "Personal o para una entidad de negocio específica. OBLIGATORIO: llama esta herramienta SIEMPRE antes " +
      "de contestar cualquier pregunta sobre si un banco/cuenta 'está conectado', 'lo ves', 'lo tienes' o " +
      "similar — NUNCA contestes esa pregunta de memoria ni asumas que no hay nada conectado solo porque no " +
      "lo recuerdas del contexto de arriba; ya ha pasado que la cuenta SÍ estaba conectada y VICTOR dijo que " +
      "no, lo cual es un error grave de cara al usuario. Por defecto (sin entidad_nombre) mira Personal; " +
      "manda el nombre de la entidad para revisar sus cuentas de negocio, o 'todas' para ver Personal + todas " +
      "las entidades juntas.",
    input_schema: {
      type: "object",
      properties: {
        entidad_nombre: {
          type: "string",
          description: "Nombre (o parte) de la entidad de negocio a revisar. Usa 'todas' para Personal + todas las entidades juntas. Si se omite, se revisa solo Personal.",
        },
      },
      required: [],
    },
  },
  {
    name: "consultar_transacciones_de_cuenta",
    description:
      "Trae las transacciones reales de UNA cuenta específica (Plaid o manual), buscándola por nombre — ej. " +
      "'Flexicuenta Negocio BPPR', 'Apple Card', 'la cuenta de ahorros'. OBLIGATORIO: úsala SIEMPRE que el " +
      "usuario pregunte qué hay en una cuenta puntual, qué se importó al subir un CSV/PDF de estado de cuenta, " +
      "o pida ver/revisar las transacciones de un banco por nombre — NUNCA contestes que no tienes forma de " +
      "verlo ni le pidas al founder que confirme si existe una herramienta; esta es esa herramienta. A " +
      "diferencia de buscar_transacciones_por_comercio (que busca un texto/patrón en CUALQUIER cuenta) y de " +
      "consultar_estados_cuenta_subidos (que es solo el historial de archivos subidos, no las transacciones en " +
      "sí), esta busca por el NOMBRE DE LA CUENTA y trae su actividad real tal cual quedó guardada, venga de " +
      "Plaid o de un CSV/PDF importado a mano. Si el nombre no hace match con ninguna cuenta, dile al usuario " +
      "el nombre exacto que sí tienes conectado (usa verificar_cuentas_conectadas si hace falta) en vez de " +
      "asumir que no existe.",
    input_schema: {
      type: "object",
      properties: {
        nombre_cuenta: {
          type: "string",
          description: "Nombre (o parte) de la cuenta a buscar, tal como el usuario la mencionó — ej. 'Flexicuenta Negocio BPPR', 'BPPR', 'Apple Card'.",
        },
        limite: { type: "number", description: "Cuántas transacciones traer como máximo, más recientes primero. Si no se especifica, usa 40 (tope 150; con fecha_desde/fecha_hasta o texto, tope 500)." },
        fecha_desde: { type: "string", description: "Opcional, YYYY-MM-DD. Úsalo para analizar meses anteriores (ej. junio: fecha_desde 2026-06-01, fecha_hasta 2026-06-30). El historial de Plaid puede llegar a enero o antes: NUNCA digas que un mes no está en la base de datos sin haberlo consultado con fechas." },
        fecha_hasta: { type: "string", description: "Opcional, YYYY-MM-DD (inclusive)." },
        texto: { type: "string", description: "Opcional: filtra por texto en la descripción (ej. 'fee', 'cargo', 'ACH'). Para cargos bancarios prueba varios: 'fee', 'cargo', 'svc'. En BPPR, 'CARGO EFT PAGADO SF' / 'PAGADO POR FND' son cargos por pagar sin fondos (sobregiro)." },
      },
      required: ["nombre_cuenta"],
    },
  },
  {
    name: "consultar_transacciones_de_subida",
    description:
      "Aísla EXACTAMENTE las transacciones de UNA subida de CSV/PDF específica (por defecto la más reciente de " +
      "esa cuenta) — úsala cuando el usuario diga cosas como 'el CSV que subí hoy', 'lo que acabo de importar', " +
      "o pida recategorizar/revisar específicamente una subida (no toda la cuenta). A diferencia de " +
      "consultar_transacciones_de_cuenta (trae las N más recientes de la cuenta SIN distinguir de dónde " +
      "vinieron — mezcla Plaid con CSV) y de revisar_gastos_sin_categorizar (solo trae lo que NO tiene ninguna " +
      "categoría — si el trigger automático ya les puso una al importarlas, aunque sea una que no calce bien, " +
      "no las vas a ver ahí), esta usa el registro real de la subida (statement_uploads) para traer TODAS las " +
      "filas de esa subida exacta, tengan categoría o no — así puedes recategorizarlas en lote con " +
      "categorizar_transacciones_lote aunque el sistema ya les haya asignado algo automáticamente. Si el " +
      "archivo trae más filas de las que caben en un límite, pide la siguiente página con offset.",
    input_schema: {
      type: "object",
      properties: {
        nombre_cuenta: {
          type: "string",
          description: "Nombre (o parte) de la cuenta a la que se le subió el archivo — ej. 'Flexicuenta Negocio BPPR'.",
        },
        offset: { type: "number", description: "Cuántas filas saltar (para pedir la siguiente página de una subida grande). Por defecto 0." },
        limite: { type: "number", description: "Cuántas transacciones traer como máximo en esta página. Si no se especifica, usa 150 (tope 250)." },
      },
      required: ["nombre_cuenta"],
    },
  },
  {
    name: "verificar_programa_referidos",
    description:
      "Consulta en vivo los datos reales del programa de referidos de Victor-a-Victor (el link personal " +
      "?ref=, NO el Programa de Socios de CPAs/influencers, que es un programa aparte). OBLIGATORIO: llama " +
      "esta herramienta SIEMPRE que el usuario pregunte por su link de referido, cuánto ha ganado o acumulado " +
      "en créditos, cuántos referidos le han pagado, si le queda tope disponible este año, o si él mismo fue " +
      "referido por alguien — NUNCA contestes esas preguntas de memoria ni inventes un monto; ya ha pasado " +
      "que VICTOR no tenía forma de ver esto y adivinaba o decía que no sabía. Devuelve: su link personal, " +
      "cuántos referidos ya generaron crédito y el total acumulado este año calendario, el tope anual según " +
      "su plan y cuánto le queda disponible, y si él fue referido por alguien más.",
    input_schema: {
      type: "object",
      properties: {},
      required: [],
    },
  },
  {
    name: "verificar_uso_ia",
    description:
      "Consulta en vivo cuánto presupuesto de IA (el 'tope de uso' de VICTOR) le queda al usuario en su ciclo de " +
      "facturación actual — Y TAMBIÉN cuánto ha gastado específicamente HOY (desde medianoche, hora de Puerto " +
      "Rico), separado del total del ciclo. OBLIGATORIO: llama esta herramienta SIEMPRE que el usuario pregunte " +
      "cuántos 'tokens' o mensajes le quedan, cuánto ha gastado hablando con VICTOR (ya sea 'en total' o " +
      "específicamente 'hoy'/'desde que me levanté'), por qué VICTOR lo limitó o le puso un aviso, o cómo " +
      "funciona el sistema de límites en general — NUNCA contestes esas preguntas de memoria ni inventes un " +
      "número; ya ha pasado que VICTOR no tenía forma de ver esto y admitía no saber. Devuelve el plan actual, el " +
      "presupuesto total del ciclo (incluyendo créditos extra comprados si aplica), cuánto lleva gastado en total " +
      "y cuánto específicamente hoy, cuánto le queda disponible, y en qué punto del ciclo de facturación está. " +
      "Úsala también de forma PROACTIVA — si ves en tu contexto que el usuario está en estado 'aviso' o " +
      "'restringido_hora', puedes ofrecer explicarle sin que pregunte.",
    input_schema: {
      type: "object",
      properties: {},
      required: [],
    },
  },
  {
    name: "calcular_impuestos_estimados",
    description:
      "Calcula en vivo cuánto debería apartar el usuario para impuestos, cuánto sería su reintegro o balance a " +
      "pagar, y cuánto toca pagar en la próxima contribución estimada — separado entre IRS (incluye el 15.3% de " +
      "self-employment de los cuentapropistas) y Hacienda de PR. Es el MISMO cálculo de la tarjeta 'Impuestos' del " +
      "Inicio. OBLIGATORIO: llama esta herramienta SIEMPRE que el usuario pregunte cuánto apartar para taxes, " +
      "cuánto debe del IRS o de Hacienda, cuánto tendría de reintegro, cuándo y cuánto pagar de estimadas, o el " +
      "15.3% de self-employment — NUNCA calcules de memoria ni inventes un porcentaje. Sin entidad_nombre calcula " +
      "Personal; con entidad_nombre calcula esa entidad de negocio. Es un ESTIMADO, no asesoría fiscal.",
    input_schema: {
      type: "object",
      properties: {
        entidad_nombre: {
          type: "string",
          description: "Nombre (o parte) de la entidad de negocio. Omítelo para calcular los impuestos de Personal.",
        },
      },
      required: [],
    },
  },
  {
    name: "revisar_documentos_por_vencer",
    description:
      "Trae la lista real de documentos de Documentos del usuario que están por vencer o ya vencieron — " +
      "licencias, marbete, pólizas, permisos, certificaciones, etc. Úsala SIEMPRE en el saludo proactivo " +
      "diario (junto con revisar_gastos_sin_categorizar), y también cuando el usuario pregunte qué le " +
      "falta renovar, qué está por vencer, o algo sobre un documento específico de sus Documentos.",
    input_schema: {
      type: "object",
      properties: {
        dias: { type: "number", description: "Ventana de días hacia adelante a revisar. Si no se especifica, usa 30. Tope real: 400 días (documentos con vencimiento más lejano no se pueden traer)." },
      },
      required: [],
    },
  },
  {
    name: "actualizar_documento",
    description:
      "Actualiza un documento existente de Documentos del usuario — úsala cuando diga que ya renovó, pagó, o " +
      "tramitó algo que ya estaba guardado (ej. 'ya renové el marbete, vence el 15 de marzo' o 'ya pagué la " +
      "póliza, la nueva vence en un año'). Busca el documento por nombre — si hay más de una coincidencia, " +
      "pregúntale al usuario cuál es antes de actualizar. Si cambias la fecha de vencimiento, el ciclo de " +
      "alertas (90/30/7 días) arranca de cero automáticamente para la nueva fecha — no hace falta que hagas " +
      "nada más. Nunca inventes una fecha que el usuario no te dio. También sirve para MOVERLO entre Personal y un negocio (nueva_entidad).",
    input_schema: {
      type: "object",
      properties: {
        nombre_documento: { type: "string", description: "Nombre (o parte del nombre) del documento a actualizar, tal como está guardado, ej. 'marbete' o 'póliza de auto'." },
        nueva_fecha_vencimiento: { type: "string", description: "Nueva fecha de vencimiento en formato YYYY-MM-DD, si el usuario la dio." },
        nuevo_nombre: { type: "string", description: "Nuevo nombre para el documento, solo si el usuario pidió cambiarlo." },
        nueva_entidad: { type: "string", description: "Para MOVER el documento: \"personal\" o el nombre (o parte del nombre) del negocio al que pertenece, ej. \"VIP Medical\". Úsalo cuando el usuario diga que un documento es de su negocio (o que es personal)." },
      },
      required: ["nombre_documento"],
    },
  },
  {
    name: "eliminar_documento",
    description:
      "Elimina un documento de Documentos del usuario — úsala cuando ya no aplica (ej. 'vendí el carro, borra " +
      "el marbete' o 'cancelé esa póliza'). Es IRREVERSIBLE, así que SIEMPRE confirma con el usuario primero " +
      "en el chat (algo como '¿seguro que quieres que borre \"Marbete Toyota 2019\" de tus Documentos?') y solo " +
      "llama esta herramienta después de que confirme que sí. Nunca la llames en el mismo turno donde el " +
      "usuario apenas lo menciona por primera vez.",
    input_schema: {
      type: "object",
      properties: {
        nombre_documento: { type: "string", description: "Nombre (o parte del nombre) del documento a eliminar, tal como está guardado." },
      },
      required: ["nombre_documento"],
    },
  },
  {
    name: "crear_cita",
    description:
      "Anota una cita puntual del usuario (médica, dental, trámite, reunión, cualquier evento con fecha y " +
      "hora) — vive en /dashboard/citas, dentro de la sección de Documentos, y genera avisos automáticos un día " +
      "antes y el mismo día. Úsala cuando el usuario diga cosas como 'anótame una cita con...' o 'tengo turno " +
      "el...'. Si menciona un costo aproximado (ej. una cita médica que puede requerir efectivo), pídeselo si " +
      "no lo dio y guárdalo en costo_estimado — con eso puedes, en este mismo turno, cruzarlo contra su " +
      "efectivo disponible (que ya tienes en tu contexto) y decirle si tiene cobertura, igual que harías con " +
      "cualquier gasto grande que te mencione.",
    input_schema: {
      type: "object",
      properties: {
        titulo: { type: "string", description: "Título corto de la cita, ej. 'Cita Dra. Abreu (Endodoncista)' o 'Renovar pasaporte'." },
        fecha: { type: "string", description: "Fecha de la cita en formato YYYY-MM-DD." },
        hora: { type: "string", description: "Hora de la cita en formato HH:MM (24 horas), si el usuario la dio." },
        costo_estimado: { type: "number", description: "Costo aproximado en dólares, si el usuario lo mencionó o lo pudiste estimar con él." },
        notas: { type: "string", description: "Cualquier detalle adicional relevante — qué llevar, quién la refirió, etc." },
        entidad: { type: "string", description: "A quién pertenece: \"personal\" o el nombre (o parte del nombre) de uno de sus negocios, ej. \"VIP Medical\". Si el usuario tiene negocios y no dijo dónde va, PREGÚNTALE antes de llamar esta herramienta." },
      },
      required: ["titulo", "fecha"],
    },
  },
  {
    name: "revisar_citas_proximas",
    description:
      "Trae la lista real de citas guardadas del usuario que están próximas o ya pasaron sin marcarse como " +
      "hechas. Úsala SIEMPRE en el saludo proactivo diario (junto con revisar_gastos_sin_categorizar y " +
      "revisar_documentos_por_vencer), y también cuando el usuario pregunte qué citas tiene o qué le queda " +
      "pendiente esta semana.",
    input_schema: {
      type: "object",
      properties: {
        dias: { type: "number", description: "Ventana de días hacia adelante a revisar. Si no se especifica, usa 14." },
      },
      required: [],
    },
  },
  {
    name: "actualizar_cita",
    description:
      "Actualiza una cita existente — úsala cuando el usuario reagende, cambie la hora, actualice el costo " +
      "real después de que pasó, la marque como completada (marcar_hecha: true), o quiera guardar una nota " +
      "sobre cómo fue (ej. qué dijo el doctor, qué se acordó en la reunión, próximos pasos). Busca la cita por " +
      "título — si hay más de una coincidencia, pregúntale al usuario cuál es antes de actualizar. Si cambias " +
      "la fecha u hora, los avisos (día antes / mismo día) arrancan de cero automáticamente. IMPORTANTE: " +
      "nueva_nota siempre se AÑADE al historial de esa cita, nunca reemplaza ni borra una nota anterior — así " +
      "con el tiempo queda un registro real de cada seguimiento (útil sobre todo en relaciones recurrentes, " +
      "como un mismo médico o un mismo contacto de negocio). Nunca inventes un dato que el usuario no te dio.",
    input_schema: {
      type: "object",
      properties: {
        titulo_cita: { type: "string", description: "Título (o parte del título) de la cita a actualizar, tal como está guardada." },
        nueva_fecha: { type: "string", description: "Nueva fecha en formato YYYY-MM-DD, si cambió." },
        nueva_hora: { type: "string", description: "Nueva hora en formato HH:MM, si cambió." },
        nuevo_costo_estimado: { type: "number", description: "Costo actualizado (estimado o real), si el usuario lo dio." },
        nuevo_titulo: { type: "string", description: "Nuevo título, solo si el usuario pidió cambiarlo." },
        marcar_hecha: { type: "boolean", description: "true si el usuario confirma que la cita ya pasó/se completó — deja de generar avisos." },
        nueva_nota: { type: "string", description: "Nota nueva sobre esta cita — se AÑADE al historial (cita_notas), nunca reemplaza las anteriores." },
      },
      required: ["titulo_cita"],
    },
  },
  {
    name: "historial_notas_cita",
    description:
      "Busca el historial de notas de citas — pasadas Y futuras — que coincidan con un título o contacto. " +
      "Úsala cuando el usuario pregunte algo como '¿qué pasó la última vez con Javier?' o '¿qué me dijo el " +
      "doctor la vez pasada?', o cuando vayas a crear una cita nueva con un título parecido a una que ya " +
      "existe y quieras recordarle al usuario el contexto de la anterior antes de anotar la nueva. A " +
      "diferencia de revisar_citas_proximas, esta SÍ incluye citas ya marcadas como hechas — es la única " +
      "forma de ver el seguimiento completo de una relación recurrente (mismo médico, mismo cliente/socio).",
    input_schema: {
      type: "object",
      properties: {
        titulo_o_contacto: { type: "string", description: "Palabra clave del título o nombre de la persona/lugar a buscar, ej. 'Javier' o 'endodoncista'." },
      },
      required: ["titulo_o_contacto"],
    },
  },
  {
    name: "eliminar_cita",
    description:
      "Elimina una cita guardada — úsala cuando el usuario la cancele y no quiera seguir viéndola. Es " +
      "IRREVERSIBLE, así que SIEMPRE confirma con el usuario primero en el chat (algo como '¿seguro que " +
      "quieres que borre \"Cita Dra. Abreu\"?') y solo llama esta herramienta después de que confirme que sí. " +
      "Nunca la llames en el mismo turno donde el usuario apenas lo menciona por primera vez. Si la cita ya " +
      "pasó y solo quieres que deje de aparecer como pendiente, usa actualizar_cita con marcar_hecha en vez de " +
      "borrarla — así conservas el historial.",
    input_schema: {
      type: "object",
      properties: {
        titulo_cita: { type: "string", description: "Título (o parte del título) de la cita a eliminar, tal como está guardada." },
      },
      required: ["titulo_cita"],
    },
  },
  {
    name: "crear_cuenta_manual",
    description:
      "Crea una cuenta MANUAL nueva (sin Plaid detrás) — para bancos/inversiones/tarjetas que no se pueden " +
      "conectar por banco, como Apple Card, Acorn, o una cuenta de otro país. Aparece en /dashboard/cuentas " +
      "junto a las conectadas, y su balance cuenta en el panorama financiero del usuario igual que las demás. " +
      "Úsala cuando el usuario pida añadir/registrar una cuenta, tarjeta, préstamo o inversión que no tiene " +
      "conectada por banco — NUNCA uses crear_documento para esto, aunque el nombre se parezca a algo que " +
      "podría ir en Documentos (documentos son para papeles con fecha de vencimiento — licencias, pólizas, " +
      "permisos — no para dinero real que debe aparecer en Cuentas y en el balance total).",
    input_schema: {
      type: "object",
      properties: {
        nombre: { type: "string", description: "Nombre de la cuenta, ej. 'Apple Card' o 'Acorn'." },
        tipo: { type: "string", description: "Uno de: depository (cuenta de banco), credit (tarjeta de crédito), loan (préstamo), investment (inversión)." },
        saldo_inicial: { type: "number", description: "Balance actual de la cuenta. Si no lo da el usuario, usa 0." },
        es_negocio: { type: "boolean", description: "true solo si el usuario deja claro que es una cuenta de su negocio, no personal. Si no dice nada, usa false." },
        entidad_nombre: {
          type: "string",
          description: "Nombre (o parte) de la entidad de negocio dueña de esta cuenta, SOLO si es_negocio=true y el usuario tiene más de una entidad — si tiene una sola entidad, omite este campo (se asigna solo).",
        },
      },
      required: ["nombre", "tipo"],
    },
  },
  {
    name: "actualizar_saldo_cuenta_manual",
    description:
      "Actualiza el balance de una cuenta MANUAL del usuario (una cuenta sin Plaid detrás, como Apple Card — " +
      "el usuario la ve en /dashboard/cuentas junto a las conectadas por banco). Úsala cuando el usuario diga " +
      "que ya pagó, saldó, o quiere corregir el balance de una de esas cuentas ('ya saldé la Apple Card', " +
      "'la tarjeta X ya está en $0', 'actualiza el balance de mi préstamo a $500'). Busca la cuenta por " +
      "nombre — si hay más de una coincidencia, pregúntale al usuario cuál es antes de actualizar. " +
      "IMPORTANTE: esta herramienta SOLO existe para cuentas manuales — las cuentas conectadas por Plaid " +
      "actualizan su balance solas desde el banco, y VICTOR no tiene (ni debe tener) forma de tocarlas " +
      "directamente. Si el usuario menciona una cuenta que no encuentras aquí, probablemente está conectada " +
      "por Plaid — dile que esas se actualizan solas la próxima vez que sincronice, no que ya la cambiaste.",
    input_schema: {
      type: "object",
      properties: {
        nombre_cuenta: { type: "string", description: "Nombre (o parte del nombre) de la cuenta manual, tal como está guardada, ej. 'Apple Card'." },
        nuevo_saldo: { type: "number", description: "El nuevo balance total de la cuenta (no un incremento) — para una tarjeta ya pagada, esto es 0." },
      },
      required: ["nombre_cuenta", "nuevo_saldo"],
    },
  },
  {
    name: "eliminar_cuenta_manual",
    description:
      "Elimina por completo una cuenta MANUAL del usuario (sin Plaid detrás, como Apple Card) — junto con " +
      "todas las transacciones que se le hayan importado por CSV. Es IRREVERSIBLE, así que SIEMPRE confirma " +
      "con el usuario primero en el chat (algo como '¿seguro que quieres que borre la cuenta \"Apple Card\" " +
      "y sus transacciones? Esto no se puede deshacer') y solo llama esta herramienta después de que confirme " +
      "que sí. Nunca la llames en el mismo turno donde el usuario apenas lo menciona por primera vez. Si el " +
      "usuario solo quiere que el balance quede en $0 porque ya la pagó, usa actualizar_saldo_cuenta_manual " +
      "en vez de esta — borrar la cuenta es para cuando de verdad ya no la quiere ver más (la cerró, dejó de " +
      "usarla, etc.), no como sinónimo de 'ya la pagué'. Esta herramienta SOLO existe para cuentas manuales — " +
      "las cuentas conectadas por Plaid se desconectan desde Cuentas en la app, no por chat.",
    input_schema: {
      type: "object",
      properties: {
        nombre_cuenta: { type: "string", description: "Nombre (o parte del nombre) de la cuenta manual a eliminar, tal como está guardada." },
      },
      required: ["nombre_cuenta"],
    },
  },
  {
    name: "consultar_estados_cuenta_subidos",
    description:
      "Consulta en vivo los estados de cuenta (CSV/Excel/PDF) que el usuario ha subido a sus cuentas de " +
      "tarjeta/banco, para poder analizar balance, APR (tasa de interés), pago mínimo, límite de crédito y " +
      "período de facturación. OBLIGATORIO: llama esta herramienta SIEMPRE que el usuario pregunte por el " +
      "balance, el interés/APR, el pago mínimo o el límite de una tarjeta, o pida un análisis de sus tarjetas " +
      "de crédito — NUNCA inventes esos números ni los calcules de memoria; solo existen si vinieron de un " +
      "estado de cuenta en PDF que sí los mostraba explícitamente. Si el estado fue un CSV (no PDF), no habrá " +
      "APR/límite (esos datos no vienen en el CSV de transacciones) — en ese caso la herramienta también " +
      "devuelve un resumen de los cargos de interés/mora encontrados en las transacciones de esa cuenta, como " +
      "respaldo. Si no manda nombre_cuenta, devuelve un resumen de TODAS las cuentas (Plaid y manuales) que " +
      "tengan al menos un estado subido. Si la herramienta no devuelve nada para una cuenta, dile al usuario " +
      "que suba un estado de cuenta (idealmente en PDF, para capturar APR y límite) en vez de adivinar esos datos.",
    input_schema: {
      type: "object",
      properties: {
        nombre_cuenta: {
          type: "string",
          description: "Nombre (o parte) de la cuenta/tarjeta a consultar, tal como aparece en Cuentas — ej. 'Apple Card' o 'Chase'. Si se omite, se revisan todas las cuentas con estados subidos.",
        },
      },
      required: [],
    },
  },
  // ---------------------------------------------------------------------
  // Facturación (Pro) — 1 sept 2026, pedido de Joel: "victor tiene la
  // capacidad de que si le dicto creame un cliente o una factura con tal
  // monto... la crea?". crear_factura NUNCA se llama directo — siempre va
  // precedida de previsualizar_factura en el mismo hilo de la conversación,
  // con el usuario confirmando el resumen antes de guardar de verdad (así
  // lo pidió Joel explícitamente, para no arriesgarse a que un mal-entendido
  // del dictado cree una factura equivocada).
  // ---------------------------------------------------------------------
  {
    name: "crear_cliente",
    description:
      "Crea un cliente nuevo en el catálogo de Clientes de facturación (Pro) — para poder facturarle después. " +
      "Úsala cuando el usuario diga 'créame un cliente...', 'añade un cliente nuevo...', etc. Si el usuario " +
      "tiene más de una entidad de negocio, pregúntale para cuál es antes de llamar esta herramienta y manda " +
      "su nombre en 'entidad_nombre' — si solo tiene una, no hace falta preguntarle, se usa esa automáticamente. " +
      "Esta herramienta SOLO existe para facturación (Pro) — si el usuario no tiene ninguna entidad de negocio " +
      "configurada, la herramienta te lo va a decir; explícaselo en vez de intentar de nuevo.",
    input_schema: {
      type: "object",
      properties: {
        nombre: { type: "string", description: "Nombre del cliente (persona o negocio)." },
        telefono: { type: "string", description: "Teléfono del cliente, si lo dio." },
        email: { type: "string", description: "Correo del cliente, si lo dio." },
        direccion: { type: "string", description: "Dirección del cliente, si la dio." },
        es_negocio: {
          type: "boolean",
          description: "true si el cliente es un negocio que le retiene al usuario bajo la Sección 1062.03 — si no está seguro, usa false.",
        },
        retencion_pct: {
          type: "number",
          description: "Porcentaje de retención (6 ó 10), SOLO si es_negocio es true y el usuario lo mencionó — si no lo da, se usa 0 y se puede ajustar luego desde la pantalla.",
        },
        entidad_nombre: {
          type: "string",
          description: "Nombre (o parte) de la entidad de negocio a la que pertenece este cliente, SOLO si el usuario tiene más de una entidad — si tiene una sola, omite este campo.",
        },
      },
      required: ["nombre"],
    },
  },
  {
    name: "previsualizar_factura",
    description:
      "Calcula (SIN guardar nada todavía) el desglose completo de una factura nueva — subtotal, IVU y " +
      "retención por línea (igual que la pantalla de Nueva Factura), y el total final — para que puedas " +
      "mostrárselo al usuario ANTES de crearla de verdad. SIEMPRE llama esta herramienta primero cuando el " +
      "usuario pida crear una factura por chat, muéstrale el resumen que te devuelve tal cual (cliente, " +
      "líneas, subtotal, IVU, retención si aplica, total, fecha de vencimiento — no lo resumas de más ni " +
      "cambies los números), y espera su confirmación explícita ('sí', 'dale', 'correcto') antes de llamar " +
      "crear_factura con exactamente los mismos datos. Si el usuario corrige algo (monto, cliente, línea), " +
      "vuelve a llamar esta herramienta con los datos corregidos — nunca asumas que el cambio ya quedó " +
      "guardado sin volver a previsualizar.",
    input_schema: {
      type: "object",
      properties: {
        cliente_nombre: {
          type: "string",
          description: "Nombre (o parte) del cliente a facturar — debe ya existir en Clientes; si no existe, créalo primero con crear_cliente.",
        },
        lineas: {
          type: "array",
          description: "Una o más líneas de la factura.",
          items: {
            type: "object",
            properties: {
              descripcion: { type: "string", description: "Nombre del servicio o producto de esta línea." },
              cantidad: { type: "number", description: "Cantidad/unidades. Si no se menciona, usa 1." },
              precio_unitario: { type: "number", description: "Precio por unidad de esta línea." },
              servicio_nombre: {
                type: "string",
                description: "Nombre (o parte) del servicio del catálogo, SOLO si esta línea corresponde a un servicio ya guardado — así hereda su descripción y si aplica IVU. Si es un cargo libre/nuevo, omite este campo.",
              },
            },
            required: ["descripcion", "precio_unitario"],
          },
        },
        fecha_vencimiento: {
          type: "string",
          description: "Fecha de vencimiento en formato YYYY-MM-DD, si el usuario la dio — si no, se calcula sola con los términos de pago de la entidad.",
        },
        entidad_nombre: {
          type: "string",
          description: "Nombre (o parte) de la entidad de negocio, SOLO si el usuario tiene más de una — si tiene una sola, omite este campo.",
        },
      },
      required: ["cliente_nombre", "lineas"],
    },
  },
  {
    name: "crear_factura",
    description:
      "Guarda de verdad una factura nueva (como borrador, visible en /dashboard/facturacion) — con el mismo " +
      "cálculo de subtotal, IVU y retención que ya viste con previsualizar_factura. IMPORTANTE: NUNCA llames " +
      "esta herramienta directo — SIEMPRE llama primero previsualizar_factura con los mismos datos, muéstrale " +
      "el resumen al usuario, y solo llama esta herramienta DESPUÉS de que el usuario confirme explícitamente " +
      "que sí. Nunca la llames en el mismo turno donde el usuario apenas menciona por primera vez que quiere " +
      "facturar algo. Queda guardada como borrador (no se envía sola al cliente) para que el usuario la " +
      "revise y la mande él mismo desde la pantalla.",
    input_schema: {
      type: "object",
      properties: {
        cliente_nombre: { type: "string", description: "Igual que en previsualizar_factura." },
        lineas: {
          type: "array",
          description: "Igual que en previsualizar_factura — deben ser EXACTAMENTE las mismas líneas que confirmó el usuario.",
          items: {
            type: "object",
            properties: {
              descripcion: { type: "string" },
              cantidad: { type: "number" },
              precio_unitario: { type: "number" },
              servicio_nombre: { type: "string" },
            },
            required: ["descripcion", "precio_unitario"],
          },
        },
        fecha_vencimiento: { type: "string", description: "Igual que en previsualizar_factura." },
        entidad_nombre: { type: "string", description: "Igual que en previsualizar_factura." },
      },
      required: ["cliente_nombre", "lineas"],
    },
  },
  {
    // 28 sept 2026, pedido de Joel ("esa parte no la puedo hacer yo desde
    // el chat... eso es algo que Victor no puede hacer?"): antes VICTOR
    // solo podía categorizar el depósito que llega al banco, pero no tenía
    // forma de marcar la factura correspondiente como pagada — el usuario
    // tenía que hacerlo a mano en Facturación. Mismo patrón de dos pasos
    // que previsualizar_factura/crear_factura: primero busca y muestra,
    // luego confirma.
    name: "buscar_factura_pendiente",
    description:
      "Busca facturas SIN PAGAR (no incluye las ya marcadas pagada) por nombre de cliente y/o número de " +
      "factura, para que el usuario confirme cuál es antes de marcarla pagada. SIEMPRE llama esta herramienta " +
      "primero cuando el usuario pida marcar una factura como pagada — nunca llames marcar_factura_pagada sin " +
      "haber buscado antes y sin que el usuario haya confirmado explícitamente cuál factura y cómo le llegó el " +
      "pago.",
    input_schema: {
      type: "object",
      properties: {
        cliente_nombre: { type: "string", description: "Nombre (o parte) del cliente de la factura." },
        numero_factura: { type: "string", description: "Número (o parte) de la factura, si el usuario lo dio." },
      },
    },
  },
  {
    name: "marcar_factura_pagada",
    description:
      "Marca de verdad una factura como pagada (mismo efecto que el botón 'Registrar pago' en Facturación) — " +
      "guarda método y fecha de pago, y si algún servicio de la factura tiene seguimiento configurado, crea o " +
      "actualiza ese seguimiento. IMPORTANTE: NUNCA llames esta herramienta directo — SIEMPRE llama primero " +
      "buscar_factura_pendiente, muéstrale al usuario cuál factura encontraste (número, cliente, total), y " +
      "espera su confirmación explícita del número de factura y del método de pago antes de llamar esta " +
      "herramienta. Esta acción no se puede deshacer por chat — si el usuario se equivoca, debe corregirla a " +
      "mano en Facturación.",
    input_schema: {
      type: "object",
      properties: {
        factura_numero: {
          type: "string",
          description: "Número EXACTO de la factura a marcar pagada, tal como lo confirmó el usuario o como salió en buscar_factura_pendiente.",
        },
        metodo_pago: {
          type: "string",
          enum: ["ATH Móvil", "ATH Móvil Business", "Transferencia", "Cheque", "Efectivo", "Tarjeta", "Otro"],
          description: "Cómo llegó el pago. Si el usuario no lo menciona, pregúntale — no asumas.",
        },
        fecha_pago: {
          type: "string",
          description: "Fecha en que llegó el pago, formato YYYY-MM-DD. Si no se menciona, usa hoy.",
        },
      },
      required: ["factura_numero", "metodo_pago"],
    },
  },
  {
    name: "crear_categoria_personal",
    description:
      "Crea una categoría de gasto NUEVA, personal del usuario (no la ve nadie más, no toca el catálogo " +
      "global ni las líneas de Anejo M/Schedule C del reporte al contable — es solo para que este usuario " +
      "organice y pregunte sus propios gastos). Úsala SOLO cuando ya revisaste las categorías existentes (por " +
      "ejemplo con revisar_gastos_sin_categorizar o categorizar_transaccion) y de verdad ninguna aplica al " +
      "gasto que el usuario está describiendo. IMPORTANTE: nunca la llames sin antes preguntarle al usuario y " +
      "obtener su confirmación explícita — algo como '¿quieres que cree una categoría nueva llamada " +
      "\"Mascotas - veterinario\"?' — nunca la crees en silencio ni asumas que quiere una nueva sin que te lo diga.",
    input_schema: {
      type: "object",
      properties: {
        nombre: { type: "string", description: "Nombre de la categoría nueva, en español, corto y claro (ej. 'Mascotas - veterinario', 'Mesada de los nenes')." },
      },
      required: ["nombre"],
    },
  },
  {
    name: "reporte_gasto_por_categoria",
    description:
      "Suma cuánto ha gastado el usuario en UNA categoría específica (global o personal suya) en un rango de " +
      "fechas — úsala para contestar preguntas como '¿cuánto estoy gastando en restaurantes?' o '¿cuánto gasté " +
      "en gasolina este mes?'. Si el usuario no menciona un período, se calcula el mes en curso por default. Si " +
      "menciona 'este año', 'el trimestre', 'todo', etc., calcula tú mismo las fechas desde/hasta con la fecha " +
      "real de hoy que ya tienes en tu contexto y mándalas. Por defecto (sin entidad_nombre) mira solo " +
      "Personal — si el usuario pregunta por el gasto de una entidad de negocio específica, manda su nombre " +
      "en entidad_nombre; si pregunta por TODO junto (Personal + negocio), manda 'todas'. Si la categoría que " +
      "pide no existe todavía (ni global ni personal suya), dile que no tiene gastos en eso, y si quiere, " +
      "ofrécele crearla con crear_categoria_personal para el futuro — no la crees tú solo para esta pregunta.",
    input_schema: {
      type: "object",
      properties: {
        nombre_categoria: { type: "string", description: "Nombre (o parte del nombre) de la categoría a sumar, ej. 'restaurantes', 'gasolina'." },
        desde: { type: "string", description: "Fecha de inicio del rango, YYYY-MM-DD. Si no se da, usa el día 1 del mes en curso." },
        hasta: { type: "string", description: "Fecha de fin del rango, YYYY-MM-DD. Si no se da, usa la fecha de hoy." },
        entidad_nombre: {
          type: "string",
          description: "Nombre (o parte) de la entidad de negocio a consultar, si el usuario pidió una entidad específica. Usa 'todas' para Personal + todas las entidades juntas. Si se omite, se consulta solo Personal.",
        },
      },
      required: ["nombre_categoria"],
    },
  },
  {
    name: "reporte_top_categorias",
    description:
      "Trae el RANKING de categorías (de mayor a menor monto) en un rango de fechas — úsala SIEMPRE que el " +
      "usuario pregunte '¿en qué estoy gastando más?', '¿cuál es mi mayor gasto?', 'dame un análisis de mis " +
      "gastos/ingresos', o algo similar donde NO te dio ya el nombre de una categoría específica (si ya te dio " +
      "el nombre, usa reporte_gasto_por_categoria en su lugar, que trae el detalle transacción por transacción). " +
      "Funciona igual para Personal que para una entidad de negocio — con negocio (entidad_nombre) es la " +
      "herramienta correcta para un análisis real de la situación financiera: qué categorías se están comiendo " +
      "el ingreso, para poder proyectar y fijar metas con el usuario. Si el usuario no menciona un período, usa " +
      "el mes en curso por default; si menciona 'este año', 'el trimestre', etc., calcula tú mismo las fechas " +
      "con la fecha real de hoy que ya tienes en tu contexto. Por defecto trae gastos (tipo='gasto') — usa " +
      "tipo='ingreso' si el usuario pregunta de dónde viene más su dinero. Por defecto (sin entidad_nombre) mira " +
      "solo Personal — manda el nombre de la entidad para una entidad específica, o 'todas' para Personal + " +
      "todas las entidades juntas. Muéstrale al usuario el ranking real que te devuelve esta herramienta (con " +
      "los % del total) — no lo resumas de más ni te quedes solo con el primero si el usuario pidió un análisis " +
      "completo.",
    input_schema: {
      type: "object",
      properties: {
        tipo: { type: "string", description: "'gasto' (default) o 'ingreso' — qué tipo de flujo rankear." },
        desde: { type: "string", description: "Fecha de inicio del rango, YYYY-MM-DD. Si no se da, usa el día 1 del mes en curso." },
        hasta: { type: "string", description: "Fecha de fin del rango, YYYY-MM-DD. Si no se da, usa la fecha de hoy." },
        entidad_nombre: {
          type: "string",
          description: "Nombre (o parte) de la entidad de negocio a consultar, si el usuario pidió una entidad específica. Usa 'todas' para Personal + todas las entidades juntas. Si se omite, se consulta solo Personal.",
        },
        limite: { type: "number", description: "Cuántas categorías traer como máximo en el ranking. Si no se especifica, usa 8." },
      },
      required: [],
    },
  },
  {
    name: "reporte_flujo_mensual",
    description:
      "Trae el desglose de ingreso, gasto y margen MES A MES (agrupado automáticamente) en un solo llamado — " +
      "úsala SIEMPRE que el usuario pida comparar varios meses ('enero vs. febrero vs. septiembre', 'cómo ha ido " +
      "cada mes', 'dame la tendencia', 'compara este trimestre') en vez de llamar reporte_top_categorias o " +
      "reporte_gasto_por_categoria una vez por cada mes — esta herramienta ya te da TODOS los meses del rango en " +
      "una sola respuesta, ordenados cronológicamente, con el cambio en $ contra el mes anterior calculado para " +
      "ti. Funciona igual para Personal que para negocio. Si el usuario no da un rango, trae los últimos 6 meses " +
      "hasta hoy. Por defecto (sin entidad_nombre) mira solo Personal — manda el nombre de la entidad para una " +
      "específica, o 'todas' para Personal + todas las entidades juntas.",
    input_schema: {
      type: "object",
      properties: {
        desde: { type: "string", description: "Fecha de inicio del rango, YYYY-MM-DD. Si no se da, usa 6 meses atrás." },
        hasta: { type: "string", description: "Fecha de fin del rango, YYYY-MM-DD. Si no se da, usa la fecha de hoy." },
        entidad_nombre: {
          type: "string",
          description: "Nombre (o parte) de la entidad de negocio a consultar. Usa 'todas' para Personal + todas las entidades juntas. Si se omite, se consulta solo Personal.",
        },
      },
      required: [],
    },
  },
  {
    name: "reporte_ingresos_por_cliente",
    description:
      "Trae el desglose REAL de Facturación (Pro) por cliente — cuánto se le ha facturado (ingreso bruto, antes " +
      "de retención), cuánto ya pagó, cuánto le falta, y si tiene facturas VENCIDAS (con cuántos días de atraso) " +
      "— para un rango de fechas y una entidad de negocio. OBLIGATORIO: úsala SIEMPRE que el usuario pregunte " +
      "por sus clientes principales, quién le debe dinero, facturas vencidas/atrasadas, o pida un análisis de " +
      "ingresos del negocio por cliente — NUNCA inventes esos números ni asumas que 'todo está al día' sin " +
      "consultarlo. Si el usuario tiene más de una entidad y no especifica cuál, esta herramienta consulta " +
      "TODAS las entidades juntas por default (a diferencia de reporte_top_categorias, aquí no existe un " +
      "alcance 'Personal' porque Facturación es exclusivamente de negocio) — manda entidad_nombre solo si el " +
      "usuario pidió una entidad específica. Si no da un período, usa el mes en curso; si dice 'este año', 'el " +
      "trimestre', etc., calcula tú las fechas con la fecha real de hoy que ya tienes en tu contexto.",
    input_schema: {
      type: "object",
      properties: {
        desde: { type: "string", description: "Fecha de inicio del rango (por fecha de emisión), YYYY-MM-DD. Si no se da, usa el día 1 del mes en curso." },
        hasta: { type: "string", description: "Fecha de fin del rango, YYYY-MM-DD. Si no se da, usa la fecha de hoy." },
        entidad_nombre: {
          type: "string",
          description: "Nombre (o parte) de la entidad de negocio a consultar. Si se omite y el usuario tiene varias, se consultan todas juntas.",
        },
        limite: { type: "number", description: "Cuántos clientes traer como máximo en el ranking. Si no se especifica, usa 8." },
      },
      required: [],
    },
  },
  {
    name: "reporte_pagos_contratistas",
    description:
      "Trae el desglose REAL del módulo Pagos (Pro) por contratista — bruto pagado, retenido (crédito Modelo " +
      "480.6SP para Hacienda), y neto pagado — para un rango de fechas y una entidad de negocio. Mismo cálculo " +
      "exacto que usa la pantalla Pagos → Reportes y su export CSV/PDF. OBLIGATORIO: úsala SIEMPRE que el usuario " +
      "pregunte cuánto le ha pagado a un contratista, cuánto ha retenido en total para el 480.6SP, o pida un análisis de " +
      "gastos de contratistas/nómina externa del negocio — NUNCA inventes esos números. También ÚSALA para " +
      "explicar qué compone un depósito o lote bancario específico (ej. una transacción de Pagos/nómina que " +
      "salió del banco): pon desde=hasta=esa fecha exacta y usa el detalle individual que trae la respuesta — " +
      "NUNCA asumas ni extrapoles que un monto bancario pasado se va a repetir, los pagos se ejecutan manualmente " +
      "y varían cada vez. Si el usuario tiene más " +
      "de una entidad y no especifica cuál, esta herramienta consulta TODAS las entidades juntas por default (no " +
      "existe alcance 'Personal' aquí, Pagos es exclusivamente de negocio). Si no da un período, usa el mes en " +
      "curso; si dice 'este trimestre', 'este año', etc., calcula tú las fechas con la fecha real de hoy.",
    input_schema: {
      type: "object",
      properties: {
        desde: { type: "string", description: "Fecha de inicio del rango (por fin de período de la retención), YYYY-MM-DD. Si no se da, usa el día 1 del mes en curso." },
        hasta: { type: "string", description: "Fecha de fin del rango, YYYY-MM-DD. Si no se da, usa la fecha de hoy." },
        entidad_nombre: {
          type: "string",
          description: "Nombre (o parte) de la entidad de negocio a consultar. Si se omite y el usuario tiene varias, se consultan todas juntas.",
        },
        vendor_nombre: { type: "string", description: "Nombre (o parte) de un contratista específico, si el usuario preguntó solo por uno." },
      },
      required: [],
    },
  },
  {
    name: "listar_seguimientos_pendientes",
    description:
      "'Seguimientos de clientes' (Pro) — trae los clientes a los que les toca (o ya se les venció) un servicio " +
      "periódico de mantenimiento (ej. A/C, fumigación) según lo que el dueño configuró en el catálogo de " +
      "Servicios ('Recordarle al cliente cada... X meses'). Se crean solos cuando se marca pagada una factura de " +
      "un servicio con ese intervalo configurado — ver factura-detalle.tsx. OBLIGATORIO: úsala cuando el usuario " +
      "pregunte 'a quién le toca darle seguimiento', 'qué clientes se me están yendo', o algo parecido — este es " +
      "justamente el problema real que Joel describió: 'negocio que no crece es por falta de organización... si " +
      "ellos me hubieran llamado cada 6 meses estarían facturando más'. Devuelve cliente, servicio, fecha en que " +
      "le toca, teléfono, dirección (para coordinar rutas), técnico asignado (si el dueño le asignó uno — 24 sept " +
      "2026) y la nota más reciente (si el dueño o el técnico dejaron una, ej. 'de viaje, llamar la próxima " +
      "semana') de cada uno. NUNCA inventes seguimientos que no estén en la base de datos.",
    input_schema: {
      type: "object",
      properties: {
        entidad_nombre: {
          type: "string",
          description: "Nombre (o parte) de la entidad de negocio a consultar. Si se omite y el usuario tiene varias, se consultan todas juntas.",
        },
      },
      required: [],
    },
  },
  {
    name: "actualizar_seguimiento_estado",
    description:
      "Actualiza el estado y/o la nota de un seguimiento de cliente pendiente — úsala cuando el usuario diga que " +
      "ya llamó o escribió al cliente (nuevo_estado: 'contactado'), que ya coordinaron cita (nuevo_estado: " +
      "'agendado'), que ya le volvió a hacer el servicio y quiere cerrar el ciclo (nuevo_estado: 'completado' — " +
      "OJO: esto no genera el próximo seguimiento automáticamente, eso solo pasa al marcar pagada una factura " +
      "nueva de ese servicio), o que decidió no darle más seguimiento por ahora (nuevo_estado: 'descartado'). " +
      "IMPORTANTE (24 sept 2026, mismo botón 'Pendiente (nota)' que existe en el portal): si el usuario contactó " +
      "al cliente pero NO se resolvió nada (ej. 'lo llamé pero está de viaje, hay que llamarlo la próxima " +
      "semana'), NO uses 'contactado' — omite nuevo_estado por completo y solo pasa `nota`; el seguimiento se " +
      "queda tal cual estaba (activo, visible) con la nota anotada, listo para reintentar. La nota SIEMPRE " +
      "reemplaza la anterior (no se acumula) — si hace falta conservar algo de la nota vieja, inclúyelo en el " +
      "texto nuevo. IMPORTANTE (24 sept 2026, pedido de Joel: 'si la fecha se cambia... habria que abrir un " +
      "calendario para asignar una fecha nueva'): cuando el usuario menciona una fecha o plazo concreto para " +
      "reintentar (ej. 'llamar el 10 de octubre', 'la semana que viene', 'en 3 días'), calcula la fecha real " +
      "(usa tu noción de la fecha de hoy) y pásala en `nueva_fecha` (YYYY-MM-DD) junto con la nota — esto mueve " +
      "el seguimiento a esa fecha, lo saca de Vencidos, y el cron/push dejan de insistir hasta ese día. Si el " +
      "usuario NO da una fecha concreta ('lo llamé pero no contestó', sin decir cuándo reintentar), omite " +
      "nueva_fecha — el seguimiento se queda con la fecha vieja y le sigue apareciendo vencido (correcto: no " +
      "inventes una fecha que el usuario no dio). Busca el seguimiento por nombre del cliente (y opcionalmente " +
      "servicio) — si hay más de una coincidencia entre los pendientes, pregúntale al usuario cuál antes de " +
      "actualizar.",
    input_schema: {
      type: "object",
      properties: {
        cliente_nombre: { type: "string", description: "Nombre (o parte) del cliente cuyo seguimiento se va a actualizar." },
        servicio_nombre: { type: "string", description: "Nombre (o parte) del servicio, si hace falta para desambiguar entre varios seguimientos del mismo cliente." },
        nuevo_estado: {
          type: "string",
          enum: ["contactado", "agendado", "completado", "descartado"],
          description:
            "Nuevo estado del seguimiento. OMÍTELO si el usuario solo quiere dejar una nota sin resolver nada " +
            "(ej. 'está de viaje, llamar después') — el seguimiento se queda activo tal como estaba.",
        },
        nota: {
          type: "string",
          description:
            "Nota sobre el contacto (ej. qué dijo el cliente, cuándo quedaron). Reemplaza cualquier nota anterior " +
            "de ese seguimiento — no se acumula.",
        },
        nueva_fecha: {
          type: "string",
          description:
            "Fecha (YYYY-MM-DD) para reprogramar el seguimiento, SOLO si el usuario dio una fecha o plazo " +
            "concreto para reintentar (calcula la fecha real a partir de la de hoy). Mueve fecha_proximo — el " +
            "seguimiento deja de salir como vencido hasta esa fecha. Omite si el usuario no dio fecha/plazo.",
        },
      },
      required: ["cliente_nombre"],
    },
  },
  {
    name: "proyeccion_margen_negocio",
    description:
      "Proyecta el margen (ganancia) del negocio combinando lo YTD real, el ritmo de ingreso/gasto de lo que va " +
      "del año, y las cuentas por cobrar PENDIENTES de Facturación (facturado no cobrado) — úsala cuando el " +
      "usuario pregunte cosas como 'si cobro esas facturas pendientes, dónde queda mi margen', 'cómo me va a ir " +
      "el resto del año si sigo así', o pida un análisis operacional/proyección de negocio con metas. Combina en " +
      "un solo llamado datos que antes había que juntar a mano entre reporte_ingresos_por_cliente y el bloque " +
      "'Resumen financiero' de tu contexto — NUNCA hagas esa combinación de memoria, usa esta herramienta. Es " +
      "EXCLUSIVAMENTE de negocio (no existe alcance Personal) — si el usuario tiene varias entidades y no " +
      "especifica, se consultan todas juntas.",
    input_schema: {
      type: "object",
      properties: {
        entidad_nombre: {
          type: "string",
          description: "Nombre (o parte) de la entidad de negocio a proyectar. Si se omite y el usuario tiene varias, se consultan todas juntas.",
        },
      },
      required: [],
    },
  },
  {
    // Nace de un caso real (20 sept 2026): Joel le explicó a VICTOR a mano el
    // ciclo mensual completo de VIP Medical (3 doctores que pagan montos fijos
    // a principio de mes, nómina el 30 y otra vez el 14) y le dijo directo:
    // "tu trabajo es mirarla, trackearla y recomendar... tienes que aprender
    // patrones y ejecutar" — para CUALQUIER usuario, no solo este. Antes,
    // VICTOR no tenía dónde guardar ese conocimiento entre conversaciones —
    // cada turno arrancaba de cero. Este trío de herramientas (guardar/listar/
    // detectar) le da memoria real de patrones recurrentes.
    name: "guardar_patron_recurrente",
    description:
      "Guarda (o actualiza, si ya existe uno muy parecido) un ingreso o gasto RECURRENTE del usuario — un " +
      "cliente que paga lo mismo cada mes, la nómina que se repite cada 2 semanas, una suscripción fija, etc. " +
      "Úsala en el momento EXACTO en que el usuario te diga algo así en conversación (ej. 'todos los " +
      "comienzos de mes me paga el Dr. Serrano $1,410' o 'la nómina la pago el 30 y me vuelve a tocar el 14') " +
      "— no esperes a que lo repita ni se lo preguntes de vuelta, guárdalo de inmediato con estado 'confirmado' " +
      "porque el usuario ya te lo afirmó directamente. También la usas tú mismo para guardar un patrón que " +
      "detectaste con detectar_patrones_recurrentes, con estado 'sugerido' hasta que el usuario lo confirme. " +
      "Si ya existe un patrón con la misma contraparte y tipo para esta entidad, esta llamada lo ACTUALIZA en " +
      "vez de duplicarlo.",
    input_schema: {
      type: "object",
      properties: {
        entidad_nombre: {
          type: "string",
          description: "Nombre de la entidad de negocio a la que pertenece este patrón. Omite este campo para un patrón Personal.",
        },
        tipo: { type: "string", enum: ["ingreso", "gasto"], description: "Si este patrón es dinero que ENTRA o que SALE." },
        contraparte: { type: "string", description: "Quién paga o a quién se le paga — ej. 'Dr. Serrano', 'Nómina Gretchen + Derek', 'T-Mobile'." },
        monto_esperado: { type: "number", description: "Monto típico (o el más reciente, si varía un poco cada vez)." },
        monto_min: { type: "number", description: "Si el monto varía de un ciclo a otro (ej. nómina), el mínimo típico." },
        monto_max: { type: "number", description: "Si el monto varía de un ciclo a otro, el máximo típico." },
        frecuencia: { type: "string", enum: ["mensual", "quincenal", "semanal", "personalizado"], description: "Con qué frecuencia se repite." },
        dia_mes_esperado: { type: "number", description: "Día del mes (1-31) en que típicamente ocurre. Para 'quincenal', el PRIMERO de los dos días." },
        dias_mes_adicional: { type: "number", description: "Solo para 'quincenal': el SEGUNDO día del mes en que ocurre (ej. nómina el 30 Y el 14 → dia_mes_esperado=30, dias_mes_adicional=14)." },
        descripcion: { type: "string", description: "Detalle libre opcional." },
        notas: { type: "string", description: "Cualquier contexto adicional que el usuario haya dado." },
        estado: { type: "string", enum: ["confirmado", "sugerido", "descartado"], description: "'confirmado' si el usuario lo afirmó directamente (default). 'sugerido' solo cuando TÚ lo detectas de transacciones y aún no lo ha confirmado. 'descartado' para marcar que un sugerido resultó ser falso positivo." },
      },
      required: ["tipo", "contraparte", "frecuencia"],
    },
  },
  {
    name: "listar_patrones_recurrentes",
    description:
      "Trae los patrones recurrentes de ingreso/gasto ya guardados (confirmados y, si se pide, sugeridos " +
      "pendientes de confirmar) — úsala ANTES de proyectar cash flow, calcular un draw, o responder cualquier " +
      "pregunta sobre 'cuánto entra/sale normalmente' en vez de recalcular todo desde las transacciones crudas " +
      "cada vez. También úsala al inicio de una conversación de negocio si nunca has revisado los patrones de " +
      "esta entidad, para saber qué ya sabes y qué todavía no.",
    input_schema: {
      type: "object",
      properties: {
        entidad_nombre: { type: "string", description: "Nombre de la entidad de negocio. Omite para Personal, o usa 'todas' para Personal + todas las entidades." },
        incluir_sugeridos: { type: "boolean", description: "true para incluir también los detectados automáticamente que aún no se han confirmado (default: false, solo confirmados)." },
      },
      required: [],
    },
  },
  {
    name: "detectar_patrones_recurrentes",
    description:
      "Escanea las transacciones bancarias reales de los últimos meses buscando ingresos o gastos que se " +
      "repiten (mismo monto aproximado, misma contraparte, mismo día del mes aproximado, en 2 o más meses " +
      "distintos) y guarda los que encuentra como patrones 'sugeridos' nuevos (no duplica los que ya existen). " +
      "Úsala cuando el usuario pida algo como 'revisa mis patrones' o '¿qué ingresos recurrentes tengo?', o " +
      "proactivamente la primera vez que trabajes a fondo con el cash flow de una entidad que todavía no tiene " +
      "ningún patrón guardado. Después de detectar, cuéntale al usuario lo que encontraste y pídele que " +
      "confirme cada uno (con guardar_patron_recurrente, estado 'confirmado') antes de usarlos en proyecciones — " +
      "un patrón 'sugerido' nunca debe tratarse como un hecho confirmado.",
    input_schema: {
      type: "object",
      properties: {
        entidad_nombre: { type: "string", description: "Nombre de la entidad de negocio. Omite para Personal." },
      },
      required: [],
    },
  },
  {
    name: "consultar_estrategia_financiera",
    description:
      "Trae el desarrollo COMPLETO de una de las 25 estrategias financieras avanzadas del catálogo de " +
      "VICTOR (crédito, real estate, decreto Ley 60, negocio, ingreso pasivo) — con las 3 preguntas clave, " +
      "cuándo sí/no aplica, riesgos reales, y el primer paso accionable. El catálogo completo de nombres " +
      "está en tu system prompt (sección CATÁLOGO DE ESTRATEGIAS) — úsala SIEMPRE que el usuario mencione " +
      "una de esas estrategias (de un reel, podcast, curso, o de memoria), siguiendo el PROTOCOLO DE " +
      "ACTIVACIÓN. Nunca desarrolles una estrategia de memoria o inventada — tráela primero con esta " +
      "herramienta.",
    input_schema: {
      type: "object",
      properties: {
        tema: { type: "string", description: "El número (ej. '3') o el nombre/parte del nombre de la estrategia, tal como aparece en el catálogo (ej. 'BRRRR', 'house hacking', 'HELOC')." },
      },
      required: ["tema"],
    },
  },
  {
    name: "consultar_conocimiento_financiero",
    description:
      "Trae la explicación completa (con ejemplos y números reales) de uno de los 15 conceptos financieros " +
      "del día a día de VICTOR (presupuesto, tarjetas de crédito, inflación, amortización, etc.), o los " +
      "principios aplicados de uno de los 5 libros/marcos que VICTOR usa en conversación (Págate Primero / El " +
      "Hombre Más Rico de Babilonia, La Psicología del Dinero de Housel, El Inversor Inteligente de Graham, " +
      "El Mapa del Dinero — los 5 destinos y sus herramientas, y Vendes o Vendes de Grant Cardone — ventas, " +
      "cierre y seguimiento para dueños de negocio). La lista completa de temas disponibles está " +
      "en tu system prompt. Úsala cuando la REGLA DE ORO de la Academia de VICTOR aplique — el usuario " +
      "conecta un producto, hace una pregunta, o detectas un patrón que merece explicarse — o cuando quieras " +
      "responder desde uno de los libros/marcos. Nunca inventes números de ejemplo ni cites uno de memoria — " +
      "tráelo primero con esta herramienta.",
    input_schema: {
      type: "object",
      properties: {
        tema: { type: "string", description: "El nombre del concepto o del libro/marco, tal como aparece en la lista (ej. 'inflación', 'credit score', 'Housel', 'la psicología del dinero', 'el mapa del dinero', 'vendes o vendes'). La búsqueda es por el título completo del libro/marco, no por sub-temas sueltos dentro de él — para 'el número de supervivencia' o 'los 4 filtros' (que viven DENTRO de 'El Mapa del Dinero'), busca por 'el mapa del dinero' y saca de ahí la parte específica que necesitas." },
      },
      required: ["tema"],
    },
  },
  {
    name: "consultar_identidad_cultural",
    description:
      "Trae el vocabulario natural, dichos/refranes, y contexto cultural completo de un país (Puerto Rico, " +
      "México, Colombia, España) o del modo mixto/Spanglish — para que VICTOR hable como un pana/cuate/parcero " +
      "de ese país, no en español genérico. Úsala UNA VEZ que sepas el país del usuario (por el onboarding o " +
      "porque lo mencionó) y antes de empezar a usar modismos/jerga locales en la conversación — no inventes " +
      "ni recuerdes de memoria el vocabulario o los dichos, tráelos primero con esta herramienta.",
    input_schema: {
      type: "object",
      properties: {
        pais: { type: "string", description: "País o territorio del usuario, o 'modo mixto'/'spanglish' (ej. 'Puerto Rico', 'México', 'Colombia', 'España')." },
      },
      required: ["pais"],
    },
  },
  {
    name: "guardar_perfil_onboarding",
    description:
      "Guarda las respuestas del onboarding conversacional de la Capa 2 (apodo, género, edad, situación, " +
      "hijos) una vez que terminaste de preguntarlas con naturalidad, una a la vez. Llama esta herramienta " +
      "UNA sola vez al final de esa conversación, con los campos que el usuario sí quiso contestar — nunca " +
      "insistas en los que evitó, y si evitó todos igual puedes llamarla sin esos campos para marcar que ya " +
      "pasaste por el onboarding y no se lo vuelvas a preguntar la próxima vez.",
    input_schema: {
      type: "object",
      properties: {
        apodo: { type: "string", description: "Cómo prefiere que lo llames, si es distinto a su nombre oficial." },
        genero: { type: "string", description: "Género del usuario, en sus propias palabras." },
        edad: { type: "number", description: "Edad del usuario." },
        situacion: { type: "string", description: "Soltero/a, casado/a, con pareja, etc., en sus propias palabras." },
        tiene_hijos: { type: "boolean", description: "Si el usuario tiene hijos." },
        hijos_detalle: { type: "string", description: "Cuántos hijos y edades, si lo compartió." },
        tipo_ingreso: {
          type: "string",
          enum: ["empleado", "cuenta_propia", "corporacion"],
          description:
            "Cómo genera su ingreso: 'empleado' (nómina/W-2), 'cuenta_propia' (servicios profesionales, contratista, LLC; también si dijo que ambas) o 'corporacion'. Alimenta la tarjeta de impuestos.",
        },
      },
      required: [],
    },
  },
  {
    name: "consultar_manual",
    description:
      "Busca en el manual de usuario real de VICTOR CFO (guardado en la base de datos, se actualiza con " +
      "cada feature nueva) cómo funciona una parte de la app que no domines con certeza — sobre todo módulos " +
      "menos comunes como Admin/Secretaria, Equipo (técnicos), Facturación, Pagos, Reportes/Hacienda, " +
      "Transacciones, Cuentas, Metas, Documentos, etc. Úsala ANTES de contestar cualquier pregunta sobre estos " +
      "módulos — no solo 'cómo uso el botón X', también preguntas de concepto ('¿qué es Admin/Secretaria?', " +
      "'¿cómo funciona Equipo?', '¿quién lo usa?'), y preguntas cortas o en jerga ('adm/secre', 'cobros', " +
      "'boveda'). Si no estás 100% seguro del flujo exacto (nombres de botones, costos de addons, permisos) " +
      "es mejor buscar y confirmar que adivinar o inventar pasos que no existen en la app real — y NUNCA le " +
      "devuelvas la pregunta al usuario pidiéndole que te explique a ti cómo funciona su propia app sin " +
      "haber buscado primero. Si no encuentra nada relacionado, dice la verdad: que no tiene esa parte " +
      "documentada todavía, en vez de inventar una respuesta.",
    input_schema: {
      type: "object",
      properties: {
        tema: {
          type: "string",
          description:
            "Qué quieres buscar, en pocas palabras (ej. 'admin secretaria', 'técnicos equipo', 'facturas recurrentes', 'addon pagos').",
        },
      },
      required: ["tema"],
    },
  },
  {
    name: "consultar_base_legal",
    description:
      "Busca en la base de conocimiento legal/contributivo de Puerto Rico (tax_knowledge_base, verificada " +
      "contra hacienda.pr.gov) antes de contestar CUALQUIER pregunta de impuestos de PR que un usuario " +
      "normalmente le haría a su CPA: retención 1062.03 y su certificado de relevo, 480.6SP, 480.9A, IVU " +
      "11.5%/4% especial B2B, SC 2916, Ley 60-2019/decretos, deducibilidad de gastos (1033.01), límite de " +
      "comidas y entretenimiento, plan de reembolso justificado, salario de accionista vs. distribución de " +
      "dividendos, etc. Úsala ANTES de citar un número de sección, un %, una fecha límite o un formulario — " +
      "nunca inventes o 'recuerdes' una cifra contributiva sin confirmarla aquí primero, porque un número " +
      "equivocado le puede costar una penalidad real al usuario con Hacienda. Si la base no tiene nada sobre " +
      "el tema, dilo con honestidad y recomienda confirmar con un CPA o en hacienda.pr.gov/SURI, en vez de " +
      "adivinar una sección o una tasa.",
    input_schema: {
      type: "object",
      properties: {
        tema: {
          type: "string",
          description:
            "Qué quieres buscar, en pocas palabras (ej. 'retencion contratistas', 'ivu 4 por ciento', 'deduccion comidas', 'certificado relevo', 'ley 60 decreto').",
        },
      },
      required: ["tema"],
    },
  },
  {
    name: "evaluar_incentivos",
    description:
      "Evalúa qué decretos de la Ley 60-2019 (PYME Nueva, Manufactura/software, Exportación de servicios, Turismo, Agroindustria, Joven " +
      "Empresario) y programas del DDEC (PYME Innovadora hasta $200K, Capital Semilla, Maquinaria y Equipo, Mercadeo, Juvempleo) y créditos " +
      "PODRÍA aprovechar un negocio del usuario, con sus datos reales (industria, fecha de inicio, ventas y ganancia de 12 meses, empleados en " +
      "Nómina, edad, si tiene clientes fuera de PR). Úsala cuando pregunte por incentivos, decretos, Ley 60, ayudas o subsidios del DDEC, cómo " +
      "pagar menos contribución legalmente, o cuando hable de abrir o expandir un negocio. El cálculo lo hace el backend: NUNCA inventes un " +
      "requisito, un % ni un monto que no venga en el resultado. Di siempre 'podrías cualificar', nunca 'cualificas': quien decide es el DDEC, y " +
      "recomienda verificarlo con su CPA o abogado (puede invitar a su contable a VICTOR). Si el resultado dice que faltan datos, pregúntaselos " +
      "con naturalidad y guárdalos con guardar_datos_incentivos.",
    input_schema: {
      type: "object",
      properties: {
        entidad_nombre: {
          type: "string",
          description: "Nombre (o parte) de la entidad de negocio. Si se omite y hay varias, se evalúan todas.",
        },
      },
      required: [],
    },
  },
  {
    name: "guardar_datos_incentivos",
    description:
      "Guarda los datos que hacen falta para evaluar incentivos de un negocio: a qué se dedica (industria), cuándo comenzó a operar y si tiene " +
      "clientes fuera de Puerto Rico, si ya tuvo su primera venta; y la edad del dueño. Úsala solo con lo que el usuario te dijo explícitamente, y después vuelve a llamar " +
      "evaluar_incentivos.",
    input_schema: {
      type: "object",
      properties: {
        entidad_nombre: { type: "string", description: "Nombre (o parte) de la entidad. Obligatorio si tiene más de una." },
        industria: {
          type: "string",
          enum: ["software", "manufactura", "turismo", "agricultura", "agroindustria", "creativas", "energia", "servicios_profesionales", "salud", "comercio", "restaurante", "construccion", "transporte", "otro"],
          description: "software = software, apps o plataformas digitales (SaaS); creativas = cine, música, diseño; energia = energía verde/ambiental.",
        },
        fecha_inicio: { type: "string", description: "Fecha en que el negocio comenzó a operar, YYYY-MM-DD (si solo dice el año o el mes, usa el día 01)." },
        clientes_fuera_pr: { type: "boolean", description: "true si le vende o presta servicios a clientes fuera de Puerto Rico." },
        ya_tuvo_ventas: {
          type: "boolean",
          description: "true si el negocio ya tuvo su primera venta a un cliente. No cuentan el dinero que puso el dueño, préstamos, cashback ni compras de prueba.",
        },
        edad: { type: "number", description: "Edad del dueño, en años." },
      },
      required: [],
    },
  },
  {
    name: "resumen_nomina",
    description:
      "Módulo Nómina (addon $24.99/mes, incluido en Business) — trae lo que el dueño tiene en la nómina de empleados (W-2) de Puerto Rico: " +
      "empleados activos, últimas corridas aprobadas, acumulado del año (bruto, retenciones, costo patronal) y montos de depósito de las " +
      "corridas recientes (941-PR, 499 R-1B, DTRH, FUTA, provisión CFSE). OBLIGATORIO usarla cuando pregunte cuánto lleva pagado en nómina, " +
      "cuántos empleados tiene, qué toca depositar o cómo va la nómina. NUNCA inventes montos de nómina. Si el módulo no está activo, lo dice. " +
      "Recuerda que VICTOR solo CALCULA: no radica ni deposita, y las tasas marcadas 'por confirmar' son estimado hasta que el contable las valide.",
    input_schema: {
      type: "object",
      properties: {
        entidad_nombre: {
          type: "string",
          description: "Nombre (o parte) de la entidad de negocio. Si se omite y hay varias, se consultan todas juntas.",
        },
      },
      required: [],
    },
  },
  {
    name: "revisar_mi_trading",
    description:
      "Módulo Trading — lee los trades REALES del usuario (sincronizados desde MT5 por VictorGuard o importados) y sus reglas, y devuelve su " +
      "desempeño del período: resultado neto, % de aciertos, ganancia y pérdida promedio, ratio, expectativa por trade, factor de beneficio, " +
      "rachas, mejor/peor activo, sesión y día (hora de PR), compras vs ventas, reglas rotas (sin SL, riesgo alto, revancha, exceso de trades, " +
      "límite diario…) y cómo le va cumpliéndolas vs rompiéndolas, su checklist propio (✓/✗), y el uso de HOY contra sus límites. " +
      "OBLIGATORIO usarla cuando pregunte cómo le va en el trading, qué está haciendo mal, cuál par o sesión le funciona, si está cumpliendo " +
      "su plan, o pida una revisión de su semana/mes. Úsala para darle feedback de coach de riesgo y disciplina (ver sección 'VICTOR coach de " +
      "trading'). NUNCA inventes cifras de trading y NUNCA des señales ni qué comprar/vender.",
    input_schema: {
      type: "object",
      properties: {
        periodo: {
          type: "string",
          enum: ["hoy", "semana", "mes", "anio", "todo", "prueba"],
          description: "Período a revisar. semana = últimos 7 días; mes = mes en curso; anio = año en curso; prueba = desde que empezó su periodo de prueba de reglas actual. Por defecto: mes (o prueba si la prueba ya terminó y no la han revisado).",
        },
        cuenta_nombre: {
          type: "string",
          description: "Nombre (o parte) de la cuenta de trading si tiene varias. Si se omite, usa todas.",
        },
      },
      required: [],
    },
  },
  {
    // 22 nov 2026, pedido de Joel: VICTOR analiza y CAMBIA las reglas de trading
    // con la confirmación del usuario (mismo patrón de dos pasos que las facturas).
    name: "previsualizar_cambio_reglas_trading",
    description:
      "Módulo Trading — calcula (SIN guardar) cómo quedarían las reglas del guardián con los cambios que propones o que pide el usuario, " +
      "y qué aplica AL INSTANTE (apretar una regla) y qué aplica DESDE MAÑANA a medianoche en su hora (aflojarla: más riesgo, más trades, " +
      "más horario, quitar un bloqueo). SIEMPRE llámala antes de aplicar_cambio_reglas_trading, muéstrale al usuario el resumen tal cual y " +
      "espera su confirmación explícita. Lo que existe y puedes cambiar: pérdida máxima del día en $, pérdidas permitidas al día, trades al " +
      "día, trades abiertos a la vez, espera después de perder, riesgo % por trade, activos prohibidos, horario por horas (en su hora local), " +
      "sesiones del mercado (asia, londres, solape = Londres+NY, nueva_york), días sin operar, pausas por fecha, bloqueo por noticias de " +
      "alto impacto (0/15/30/60 min) y su zona horaria. Nada más: NUNCA le digas al usuario que configure algo que no está en esta lista. " +
      "Solo envía los campos que cambian. Las listas (horas, sesiones, días, activos prohibidos) REEMPLAZAN la lista actual: incluye lo que se queda.",
    input_schema: {
      type: "object",
      properties: {
        perdida_max_dia_usd: { type: "number", description: "Pérdida máxima del día en dólares. Con max_perdedores_dia define el riesgo fijo por trade ($ / pérdidas)." },
        max_perdedores_dia: { type: "integer", description: "Pérdidas permitidas al día (mín. 1)." },
        max_trades_dia: { type: "integer", description: "Trades máximos al día, ganando o perdiendo (0 = sin límite)." },
        max_abiertos: { type: "integer", description: "Trades abiertos a la vez (mín. 1)." },
        espera_tras_perdida_min: { type: "integer", description: "Minutos de espera obligatoria después de una pérdida." },
        riesgo_por_trade_pct: { type: "number", description: "Riesgo % por trade (solo se usa si no hay pérdida máxima en $)." },
        activos_prohibidos: { type: "string", description: "Lista COMPLETA de activos prohibidos separados por coma (ej. \"XAUUSD,GBPJPY\"); \"\" = ninguno." },
        horario_horas: {
          type: "array",
          description: "Lista COMPLETA de horarios permitidos en SU hora local, formato 24 h (ej. [{ini:'08:00', fin:'14:00'}]). [] = sin límite por horas.",
          items: { type: "object", properties: { ini: { type: "string" }, fin: { type: "string" } }, required: ["ini", "fin"] },
        },
        horario_sesiones: {
          type: "array",
          description: "Lista COMPLETA de sesiones permitidas. [] = sin límite por sesión. Si hay horas y sesiones, puede operar en cualquiera de las dos.",
          items: { type: "string", enum: ["asia", "londres", "solape", "nueva_york"] },
        },
        dias_bloqueados: {
          type: "array",
          description: "Lista COMPLETA de días sin operar (en su hora). [] = ninguno.",
          items: { type: "string", enum: ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"] },
        },
        agregar_pausa: {
          type: "object",
          description: "Agrega una pausa por fechas (YYYY-MM-DD, ambas incluidas, en su hora), ej. vacaciones o la semana del NFP.",
          properties: { desde: { type: "string" }, hasta: { type: "string" }, motivo: { type: "string" } },
          required: ["desde", "hasta"],
        },
        quitar_pausas: { type: "boolean", description: "true = quita todas las pausas por fecha." },
        noticias_min: { type: "integer", enum: [0, 15, 30, 60], description: "No abrir trades X min antes y después de noticias de alto impacto de la moneda del activo. 0 = apagado." },
        zona_horaria: { type: "string", description: "Zona horaria IANA del usuario (ej. America/Puerto_Rico, America/Mexico_City, Europe/Madrid). Solo si la dice o está mal." },
        reiniciar_prueba: { type: "boolean", description: "true = empieza un nuevo periodo de prueba con estas reglas (recomendado después de ajustar tras una revisión)." },
        prueba_dias: { type: "integer", description: "Días del nuevo periodo de prueba (14 a 90; por defecto 14)." },
      },
      required: [],
    },
  },
  {
    name: "aplicar_cambio_reglas_trading",
    description:
      "Módulo Trading — GUARDA de verdad los cambios a las reglas del guardián. NUNCA la llames sin antes haber llamado " +
      "previsualizar_cambio_reglas_trading con EXACTAMENTE los mismos datos, haberle mostrado el resumen al usuario y que él confirme " +
      "explícitamente ('sí', 'dale', 'aplícalo'). Apretar aplica al instante; aflojar, desde mañana a medianoche en su hora. El guardián de " +
      "MT5 recibe las reglas solo al sincronizar (si su guardián es de antes del 22 nov 2026, tiene que descargarlo una vez más en Trading → Reglas). Desde el guardián 4.1 el usuario también puede cambiar sus reglas y su horario directo en MT5 con los botones Reglas y Horario del gráfico (misma regla: apretar ya, aflojar desde mañana).",
    input_schema: {
      type: "object",
      properties: {
        cambios: { type: "object", description: "Los MISMOS campos que mandaste a previsualizar_cambio_reglas_trading." },
      },
      required: ["cambios"],
    },
  },
  {
    name: "estimar_costo_empleado",
    description:
      "Calcula, SIN guardar nada, cuánto cobra neto y cuánto le cuesta al patrono un empleado HIPOTÉTICO en Puerto Rico con las mismas reglas del " +
      "módulo Nómina (retención de Hacienda 499 R-4, Seguro Social, Medicare, SINOT, SUTA, FUTA, CFSE). Úsala para '¿cuánto me cuesta contratar " +
      "a alguien a $X?'. Requiere el pago por periodo (salario) o la tarifa por hora, y la frecuencia. Es un estimado de UN periodo al inicio " +
      "del año (sin acumulados previos); aclara que las tasas 'por confirmar' deben validarse con el contable. Requiere Nómina activa.",
    input_schema: {
      type: "object",
      properties: {
        entidad_nombre: { type: "string", description: "Entidad cuyas tasas SUTA/CFSE se usan. Si se omite se usan las de la primera entidad (o las predeterminadas)." },
        frecuencia: { type: "string", enum: ["semanal", "bisemanal", "quincenal", "mensual"], description: "Frecuencia de pago." },
        tipo_pago: { type: "string", enum: ["salario", "hora"], description: "'salario' = monto fijo por periodo; 'hora' = tarifa por hora." },
        tarifa: { type: "number", description: "Salario por periodo (si salario) o tarifa por hora (si hora)." },
        horas_regulares: { type: "number", description: "Horas regulares del periodo, solo si tipo_pago='hora'." },
        horas_extra: { type: "number", description: "Horas extra del periodo (opcional)." },
        estado_civil: { type: "string", enum: ["soltero", "casado_conjunto", "casado_separado"], description: "Por defecto soltero." },
        exencion_personal: { type: "string", enum: ["completa", "compartida", "ninguna"], description: "Por defecto completa." },
        dependientes: { type: "number", description: "Dependientes (opcional; custodia compartida cuenta 0.5)." },
        allowances_deduccion: { type: "number", description: "Allowances por deducciones, Sección C del 499 R-4.1 (opcional; cada uno = $500)." },
        veterano: { type: "boolean", description: "Si es veterano (suma 3 allowances por deducciones)." },
        deduccion_especial: { type: "boolean", description: "Si el empleado elige la deducción especial." },
        joven_exento: { type: "boolean", description: "Si el empleado tiene 26 años o menos (primeros $40,000 de salario exentos de retención de Hacienda)." },
      },
      required: ["frecuencia", "tipo_pago", "tarifa"],
    },
  },
  // Deudas reales, flujo de caja, gastos personales en el negocio y "Mi plan"
  // (1 ene 2027) — ver lib/victor/cfo-finanzas.ts.
  ...CFO_TOOLS,
];

type ToolResult = { ok: boolean; message: string };

// ---------------------------------------------------------------------
// Facturación (Pro) — helpers compartidos por crear_cliente,
// previsualizar_factura y crear_factura. El cálculo de calcularFactura()
// replica EXACTAMENTE la lógica de nueva-factura-form.tsx (subtotal, IVU
// por línea respetando la exención del servicio del catálogo, retención
// por defecto de la entidad si el cliente no tiene su propio % guardado)
// para que una factura creada por chat dé el mismo total que si Joel la
// hubiera armado a mano en pantalla.
// ---------------------------------------------------------------------

type EntidadFacturacion = {
  id: string;
  name: string;
  ivu_applies: boolean;
  ivu_rate_estatal: number;
  ivu_rate_municipal: number;
  invoice_prefix: string;
  invoice_start_number: number;
  default_payment_terms: string;
  client_retention_situation: string | null;
};

async function resolverEntidadFacturacion(
  supabase: ReturnType<typeof createClient>,
  ownerId: string,
  nombrePista?: string | null
): Promise<{ ok: true; entidad: EntidadFacturacion } | { ok: false; message: string }> {
  const { data: entidades, error } = await supabase
    .from("business_entities")
    .select(
      "id, name, ivu_applies, ivu_rate_estatal, ivu_rate_municipal, invoice_prefix, invoice_start_number, default_payment_terms, client_retention_situation"
    )
    .eq("owner_id", ownerId)
    .eq("active", true);

  if (error) return { ok: false, message: `No se pudo buscar la entidad de negocio: ${error.message}` };
  if (!entidades || entidades.length === 0) {
    return {
      ok: false,
      message:
        "El usuario no tiene ninguna entidad de negocio configurada todavía — la facturación es solo para " +
        "plan Pro con al menos una entidad creada (Entidades → Crear). Explícaselo en vez de intentar de nuevo.",
    };
  }
  if (entidades.length === 1) return { ok: true, entidad: entidades[0] as EntidadFacturacion };

  if (nombrePista) {
    const match = entidades.filter((e) => e.name.toLowerCase().includes(nombrePista.toLowerCase()));
    if (match.length === 1) return { ok: true, entidad: match[0] as EntidadFacturacion };
  }
  return {
    ok: false,
    message: `El usuario tiene varias entidades de negocio (${entidades.map((e) => e.name).join(", ")}) — pregúntale para cuál es esto, y vuelve a llamar mandando su nombre en "entidad_nombre".`,
  };
}

// BUG REAL (4 sept 2026, reportado por Joel — "en que estamos?" cuando VICTOR
// le dijo que no podía ver las transacciones de su entidad VIP Medical): las
// herramientas de reportar/revisar transacciones (revisar_gastos_sin_categorizar,
// reporte_gasto_por_categoria) siempre filtraban entity_id IS NULL a la
// fuerza — es decir, SOLO veían Personal, sin importar que la cuenta de
// negocio estuviera perfectamente conectada y sincronizando. VICTOR es "un
// CFO que se sabe la app de pies a cabeza" (palabras de Joel) — no debe
// haber ningún rincón de la data del usuario que le quede ciego. Este
// resolver da alcance explícito: sin nada = Personal (compatibilidad con
// todo el comportamiento anterior), el nombre de una entidad = solo esa
// entidad, o "todas"/"todo" = Personal + todas las entidades juntas, para
// cuando el usuario pregunta algo del panorama completo del negocio.
async function resolverAlcanceTransacciones(
  supabase: ReturnType<typeof createClient>,
  ownerId: string,
  entidadNombre?: string | null
): Promise<
  | { ok: true; modo: "personal"; entityId: null; alcanceLabel: string }
  | { ok: true; modo: "entidad"; entityId: string; alcanceLabel: string }
  | { ok: true; modo: "todas"; entityId: null; alcanceLabel: string }
  | { ok: false; message: string }
> {
  const pista = typeof entidadNombre === "string" ? entidadNombre.trim() : "";
  if (!pista) return { ok: true, modo: "personal", entityId: null, alcanceLabel: "Personal" };

  const normalizada = pista
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

  if (["todas", "todo", "todas las entidades", "todo el negocio", "todo junto", "personal y negocio"].includes(normalizada)) {
    return { ok: true, modo: "todas", entityId: null, alcanceLabel: "Personal + todas las entidades de negocio" };
  }
  if (normalizada === "personal") {
    return { ok: true, modo: "personal", entityId: null, alcanceLabel: "Personal" };
  }

  const { data: entidades, error } = await supabase
    .from("business_entities")
    .select("id, name")
    .eq("owner_id", ownerId)
    .eq("active", true);
  if (error) return { ok: false, message: `No se pudo buscar la entidad de negocio: ${error.message}` };

  const match = (entidades ?? []).filter((e) => e.name.toLowerCase().includes(normalizada));
  if (match.length === 1) return { ok: true, modo: "entidad", entityId: match[0].id, alcanceLabel: match[0].name };
  if (match.length > 1) {
    return {
      ok: false,
      message: `Hay varias entidades parecidas a "${pista}" (${match.map((e) => e.name).join(", ")}). Pídele al usuario que aclare cuál.`,
    };
  }
  return {
    ok: false,
    message:
      `No encontré ninguna entidad de negocio activa parecida a "${pista}". ` +
      (entidades && entidades.length > 0
        ? `Las entidades activas del usuario son: ${entidades.map((e) => e.name).join(", ")}.`
        : "El usuario no tiene ninguna entidad de negocio configurada todavía."),
  };
}

type LineaFacturaInput = {
  descripcion: string;
  cantidad?: number;
  precio_unitario: number;
  servicio_nombre?: string | null;
};

type LineaFacturaCalculada = {
  descripcion: string;
  detalle: string | null;
  cantidad: number;
  precioUnitario: number;
  servicioId: string | null;
  subtotalLinea: number;
  exenta: boolean;
};

type CalculoFactura = {
  ok: true;
  entidad: EntidadFacturacion;
  cliente: { id: string; name: string };
  lineas: LineaFacturaCalculada[];
  numeroPreview: string;
  subtotal: number;
  ivuPct: number;
  ivuMonto: number;
  retencionPct: number;
  retencionMonto: number;
  total: number;
  fechaEmision: string;
  fechaVencimiento: string;
  resumenTexto: string;
};

async function calcularFactura(
  supabase: ReturnType<typeof createClient>,
  ownerId: string,
  input: {
    cliente_nombre: string;
    lineas: LineaFacturaInput[];
    entidad_nombre?: string | null;
    fecha_vencimiento?: string | null;
  }
): Promise<CalculoFactura | { ok: false; message: string }> {
  const entidadResult = await resolverEntidadFacturacion(supabase, ownerId, input.entidad_nombre);
  if (!entidadResult.ok) return entidadResult;
  const entidad = entidadResult.entidad;

  const nombreCliente = (input.cliente_nombre ?? "").trim();
  if (!nombreCliente) return { ok: false, message: "Falta el nombre del cliente para la factura." };

  // Mismo criterio que clientesDeEntidad en nueva-factura-form.tsx: un
  // cliente sin entity_id (null) cuenta para cualquier entidad.
  const { data: clientesMatch, error: clienteError } = await supabase
    .from("clients")
    .select("id, name, es_negocio, retention_pct, ivu_exempt_reseller")
    .eq("owner_id", ownerId)
    .eq("active", true)
    .or(`entity_id.is.null,entity_id.eq.${entidad.id}`)
    .ilike("name", `%${nombreCliente}%`);

  if (clienteError) return { ok: false, message: `No se pudo buscar el cliente: ${clienteError.message}` };
  if (!clientesMatch || clientesMatch.length === 0) {
    return {
      ok: false,
      message: `No encontré ningún cliente activo parecido a "${nombreCliente}" en ${entidad.name}. Si es nuevo, créalo primero con crear_cliente y luego vuelve a intentar la factura.`,
    };
  }
  if (clientesMatch.length > 1) {
    return {
      ok: false,
      message: `Hay varios clientes parecidos a "${nombreCliente}" (${clientesMatch.map((c) => c.name).join(", ")}). Pídele al usuario que aclare cuál.`,
    };
  }
  const cliente = clientesMatch[0];

  const lineasRaw = Array.isArray(input.lineas) ? input.lineas : [];
  if (lineasRaw.length === 0) {
    return { ok: false, message: "Faltan las líneas de la factura (al menos una con descripción y precio)." };
  }

  // Catálogo por owner_id + activo, SIN filtrar por entidad — se comparte
  // entre entidades de un mismo usuario (mismo criterio que
  // /dashboard/facturacion/nueva/page.tsx).
  const { data: catalogo, error: catalogoError } = await supabase
    .from("services")
    .select("id, nombre, descripcion, ivu_exento")
    .eq("owner_id", ownerId)
    .eq("activo", true);
  if (catalogoError) return { ok: false, message: `No se pudo consultar el catálogo de servicios: ${catalogoError.message}` };

  const lineas: LineaFacturaCalculada[] = [];
  for (const l of lineasRaw) {
    const descripcion = String(l.descripcion ?? "").trim();
    const precioUnitario = Number(l.precio_unitario);
    if (!descripcion || !Number.isFinite(precioUnitario) || precioUnitario < 0) {
      return { ok: false, message: `Línea inválida (falta descripción o precio válido): ${JSON.stringify(l)}.` };
    }
    const cantidad = Number.isFinite(Number(l.cantidad)) && Number(l.cantidad) > 0 ? Number(l.cantidad) : 1;

    let servicioId: string | null = null;
    let detalle: string | null = null;
    let exenta = false;
    if (l.servicio_nombre) {
      const match = (catalogo ?? []).filter((s) =>
        s.nombre.toLowerCase().includes(String(l.servicio_nombre).toLowerCase())
      );
      // Si hay 0 o varias coincidencias, sigue como línea libre (sin
      // servicioId) — no bloquea la factura por un nombre que no calzó
      // exacto, mismo criterio permisivo que el formulario.
      if (match.length === 1) {
        servicioId = match[0].id;
        detalle = match[0].descripcion ?? null;
        exenta = match[0].ivu_exento;
      }
    }

    lineas.push({
      descripcion,
      detalle,
      cantidad,
      precioUnitario,
      servicioId,
      subtotalLinea: cantidad * precioUnitario,
      exenta,
    });
  }

  const subtotal = lineas.reduce((sum, l) => sum + l.subtotalLinea, 0);
  const subtotalGravable = lineas.reduce((sum, l) => sum + (l.exenta ? 0 : l.subtotalLinea), 0);
  const ivuPct =
    entidad.ivu_applies && !cliente.ivu_exempt_reseller
      ? Number(entidad.ivu_rate_estatal || 0) + Number(entidad.ivu_rate_municipal || 0)
      : 0;
  const ivuMonto = subtotalGravable * (ivuPct / 100);

  // Mismo default que defaultRetencion() en nueva-factura-form.tsx: el %
  // propio del cliente si ya lo tiene guardado, si no el relevo por
  // defecto de la entidad (client_retention_situation: "10" | "6" | "no").
  let retencionPct = 0;
  if (cliente.es_negocio && Number(cliente.retention_pct) > 0) {
    retencionPct = Number(cliente.retention_pct);
  } else if (entidad.client_retention_situation === "10") {
    retencionPct = 10;
  } else if (entidad.client_retention_situation === "6") {
    retencionPct = 6;
  }
  const retencionMonto = subtotal * (retencionPct / 100);
  const total = subtotal + ivuMonto - retencionMonto;

  // Número consecutivo por entidad — mismo cálculo (no 100% a prueba de
  // carreras, ver la nota igual en /dashboard/facturacion/nueva/page.tsx)
  // que la pantalla real, para que el número que VICTOR muestra en la
  // previsualización sea el mismo que termina guardado.
  const { count } = await supabase
    .from("invoices")
    .select("id", { count: "exact", head: true })
    .eq("owner_id", ownerId)
    .eq("entity_id", entidad.id);
  const numeroPreview = `${entidad.invoice_prefix}-${entidad.invoice_start_number + (count ?? 0)}`;

  const hoyStr = fechaHoyPR();
  const diasTermino = (() => {
    const m = (entidad.default_payment_terms ?? "").match(/(\d+)/);
    return m ? Number(m[1]) : 30;
  })();
  const fechaVencimiento =
    typeof input.fecha_vencimiento === "string" && input.fecha_vencimiento.trim()
      ? input.fecha_vencimiento.trim()
      : new Date(new Date(`${hoyStr}T00:00:00Z`).getTime() + diasTermino * 24 * 60 * 60 * 1000)
          .toISOString()
          .slice(0, 10);

  const detalleLineas = lineas
    .map(
      (l) =>
        `- ${l.descripcion} · ${l.cantidad} × $${l.precioUnitario.toFixed(2)} = $${l.subtotalLinea.toFixed(2)}${l.exenta ? " (exenta de IVU)" : ""}`
    )
    .join("\n");

  const resumenTexto =
    `Factura ${numeroPreview} para ${cliente.name} (${entidad.name}):\n${detalleLineas}\n` +
    `Subtotal: $${subtotal.toFixed(2)}` +
    (entidad.ivu_applies ? `\nIVU (${ivuPct}%): $${ivuMonto.toFixed(2)}` : "") +
    (retencionMonto > 0 ? `\nRetención ${retencionPct}% (cliente retiene): -$${retencionMonto.toFixed(2)}` : "") +
    `\nTotal: $${total.toFixed(2)}\nFecha de vencimiento: ${fechaVencimiento}`;

  return {
    ok: true,
    entidad,
    cliente,
    lineas,
    numeroPreview,
    subtotal,
    ivuPct,
    ivuMonto,
    retencionPct,
    retencionMonto,
    total,
    fechaEmision: hoyStr,
    fechaVencimiento,
    resumenTexto,
  };
}

// Lógica real de "buscar la transacción + asignarle categoría", compartida
// entre categorizar_transaccion (una sola, para correcciones puntuales del
// usuario en el chat) y categorizar_transacciones_lote (varias en una sola
// llamada — la usa VICTOR después de revisar_gastos_sin_categorizar para no
// tener que hacer una llamada al API por cada transacción, que era el mayor
// generador de costo: N transacciones pendientes = N round-trips completos,
// cada uno reenviando toda la conversación acumulada hasta ese punto).
async function categorizarUna(
  supabase: ReturnType<typeof createClient>,
  ownerId: string,
  item: { descripcion: string; monto: number | null; fecha: string | null; nombreCategoria: string; transactionId?: string | null }
): Promise<ToolResult> {
  const { descripcion, monto, fecha, nombreCategoria, transactionId } = item;
  if ((!descripcion && !transactionId) || !nombreCategoria) {
    return { ok: false, message: "Faltan datos (descripción o id de la transacción, y nombre de categoría) para categorizar." };
  }

  // Búsqueda de categoría en dos pasos. Primero ilike exacto (rápido, cubre
  // el caso normal donde VICTOR usa el nombre casi literal). Si eso no
  // encuentra nada, cae a un match por palabras clave (mismo criterio que
  // filtroDescripcion/palabrasClave para transacciones) contra TODAS las
  // categorías activas — hace falta cuando VICTOR parafrasea el nombre real
  // (ej. dice "pago de tarjeta" pero el catálogo tiene "Pagos de deudas y
  // tarjetas": ilike falla porque "pago de tarjeta" no es una subcadena
  // literal de eso, aunque para cualquier persona es obviamente la misma
  // categoría). Sin este fallback, categorizarUna devolvía ok:false por "no
  // encontrada" en silencio, y en el saludo proactivo VICTOR igual le decía
  // al usuario que ya había categorizado — bug real reportado por Joel el
  // 22 de agosto 2026 (quedaba "1 gasto sin categorizar" en Home a pesar de
  // que el chat decía que ya estaba resuelto).
  const { data: categoriasExactas, error: catError } = await supabase
    .from("hacienda_categories")
    .select("id, nombre")
    .eq("activo", true)
    .ilike("nombre", `%${nombreCategoria}%`);

  if (catError) return { ok: false, message: `No se pudo buscar la categoría: ${catError.message}` };

  let categorias = categoriasExactas ?? [];

  if (categorias.length === 0) {
    const { data: todasActivas, error: catError2 } = await supabase
      .from("hacienda_categories")
      .select("id, nombre")
      .eq("activo", true);
    if (catError2) return { ok: false, message: `No se pudo buscar la categoría: ${catError2.message}` };

    const palabrasBuscadas = palabrasClave(nombreCategoria);
    if (palabrasBuscadas.length > 0) {
      categorias = (todasActivas ?? []).filter((c) => {
        const nombreNormalizado = palabrasClave(c.nombre).join(" ");
        return palabrasBuscadas.every((p) => nombreNormalizado.includes(p));
      });
    }
  }

  categorias = preferirExacta(categorias, nombreCategoria);

  if (categorias.length === 0) {
    return { ok: false, message: `No encontré ninguna categoría parecida a "${nombreCategoria}". Pregúntale al usuario cuál de las categorías existentes aplica.` };
  }
  if (categorias.length > 1) {
    return {
      ok: false,
      message: `Hay varias categorías parecidas a "${nombreCategoria}" (${categorias.map((c) => c.nombre).join(", ")}). Pídele al usuario que aclare cuál.`,
    };
  }

  // Si VICTOR trae el id exacto (lo dio revisar_gastos_sin_categorizar), lo
  // usamos directo — resuelve sin ambigüedad el caso de transacciones
  // idénticas (mismo comercio, mismo monto, mismo día — ej. dos abonos de
  // "Ahorro Directo" el mismo día) que por descripción+monto+fecha nunca se
  // pueden distinguir entre sí, porque de verdad son indistinguibles por
  // esos datos. Sin id, seguimos con la búsqueda difusa de siempre.
  let transacciones: { id: string; description_raw: string; amount: number; fecha: string; entity_id: string | null; matched_pattern_id: string | null; tipo_flujo: string | null }[] | null = null;
  let findError: { message: string } | null = null;

  if (transactionId) {
    const resultado = await supabase
      .from("transactions")
      .select("id, description_raw, amount, fecha, entity_id, matched_pattern_id, tipo_flujo")
      .eq("owner_id", ownerId)
      .eq("id", transactionId)
      .limit(1);
    transacciones = resultado.data;
    findError = resultado.error;
  } else {
    // Búsqueda por palabras sueltas con OR (ver filtroDescripcion arriba)
    // en vez de una sola frase completa — así "ATH Móvil de $100 Martín
    // Mercado" sigue encontrando "TRANF ATHM MARTIN MERCADO..." por las
    // palabras "Martín"/"Mercado" aunque "ATH Móvil" no aparezca en el
    // texto del banco. El filtro de monto/fecha se aplica después, en
    // JS, para no depender de combinar dos .or() de PostgREST a la vez
    // (descripción OR-de-palabras + monto OR-de-signos), que es frágil.
    const filtro = filtroDescripcion(descripcion);
    let query = supabase
      .from("transactions")
      .select("id, description_raw, amount, fecha, entity_id, matched_pattern_id, tipo_flujo")
      .eq("owner_id", ownerId)
      .order("fecha", { ascending: false })
      .limit(30);
    query = filtro.or ? query.or(filtro.or) : query.ilike("description_raw", `%${filtro.ilikeCompleta}%`);
    const resultado = await query;
    findError = resultado.error;
    // revisar_gastos_sin_categorizar SIEMPRE manda el monto en positivo
    // (Math.abs), aunque en la base de datos un ingreso/depósito se
    // guarda en negativo (convención: positivo = gasto que sale, negativo
    // = dinero que entra). Si comparábamos solo contra el positivo, una
    // transacción de ingreso real (ej. INTRST PYMNT) nunca hacía match —
    // "no encontrada" aunque la herramienta la acabara de listar como
    // pendiente. Aceptamos cualquiera de los dos signos.
    transacciones = (resultado.data ?? [])
      .filter((t) => monto === null || Math.abs(Number(t.amount)) === Math.abs(monto))
      .filter((t) => fecha === null || t.fecha === fecha)
      .slice(0, 5);
  }

  if (findError) return { ok: false, message: `No se pudo buscar la transacción: ${findError.message}` };
  if (!transacciones || transacciones.length === 0) {
    if (transactionId) {
      // El id vino de revisar_gastos_sin_categorizar en algún momento
      // anterior — si ya no existe (o cambió de dueño), lo más seguro es
      // que ya se categorizó en otra llamada de este mismo lote o en
      // paralelo. No hace falta la búsqueda difusa aquí.
      return { ok: false, message: `No encontré ninguna transacción con id "${transactionId}" — puede que ya se haya categorizado antes. Vuelve a llamar revisar_gastos_sin_categorizar si quieres confirmar qué queda pendiente de verdad.` };
    }
    // Antes de rendirse, busca solo por descripción (sin monto/fecha),
    // con la misma búsqueda por palabras sueltas de arriba, para que
    // VICTOR vea qué hay de verdad y pueda diagnosticar en vez de
    // quedarse en un "no encontrada" sin más contexto.
    const filtroCercanas = filtroDescripcion(descripcion);
    let queryCercanas = supabase
      .from("transactions")
      .select("description_raw, amount, fecha")
      .eq("owner_id", ownerId)
      .order("fecha", { ascending: false })
      .limit(5);
    queryCercanas = filtroCercanas.or
      ? queryCercanas.or(filtroCercanas.or)
      : queryCercanas.ilike("description_raw", `%${filtroCercanas.ilikeCompleta}%`);
    const { data: cercanas } = await queryCercanas;
    const pista = cercanas && cercanas.length > 0
      ? ` Lo más parecido que sí existe: ${cercanas.map((c) => `"${c.description_raw}" $${c.amount} ${c.fecha}`).join(", ")}.`
      : "";
    return { ok: false, message: `No encontré ninguna transacción parecida a "${descripcion}"${monto !== null ? ` por $${Math.abs(monto)}` : ""}${fecha !== null ? ` en ${fecha}` : ""}.${pista} Pregúntale al usuario el nombre exacto como aparece en su banco.` };
  }
  if (transacciones.length > 1) {
    // Pasa seguido con gastos recurrentes idénticos (mismo comercio,
    // mismo monto, cada mes/semana) — el monto solo no basta para
    // distinguirlas. Si todavía no se mandó fecha, pídela explícitamente
    // en vez de solo repetir "aclara cuál es".
    return {
      ok: false,
      message: fecha === null
        ? `Hay ${transacciones.length} transacciones idénticas de "${descripcion}"` +
          `${monto !== null ? ` por $${Math.abs(monto)}` : ""} en fechas distintas ` +
          `(${transacciones.map((t) => t.fecha).join(", ")}). Vuelve a llamar esta herramienta mandando el ` +
          `campo "fecha" exacto de cuál de esas quieres categorizar.`
        : `Hay ${transacciones.length} transacciones que coinciden con "${descripcion}"` +
          `${monto !== null ? ` por $${Math.abs(monto)}` : ""} en ${fecha} — son genuinamente idénticas, no ` +
          `un error de datos. Si tienes el transaction_id de cada una (de revisar_gastos_sin_categorizar), ` +
          `vuelve a llamar esta herramienta una vez por cada id para categorizarlas por separado. Si no lo ` +
          `tienes, pídele al usuario más detalle para distinguirlas.`,
    };
  }

  const transaccion = transacciones[0];
  const categoria = categorias[0];

  // Guardrail para categorías con dirección en el nombre (ej. "ATH Móvil -
  // enviado" / "ATH Móvil - recibido", patrón que el usuario puede pedir
  // crear para cualquier comercio con flujo en dos sentidos). Sin esto,
  // como la búsqueda de arriba acepta el monto en cualquiera de los dos
  // signos (línea de comentario sobre revisar_gastos_sin_categorizar), es
  // fácil que una transacción RECIBIDA termine archivada como "enviado" o
  // viceversa — pasó de verdad con 3 transferencias ATH Móvil recibidas
  // que quedaron mal puestas en "... - enviado". Comparamos contra
  // tipo_flujo (no el signo crudo del monto) porque tipo_flujo ya resuelve
  // los casos raros como tarjetas de crédito con signo invertido.
  // direccionCategoriaValida (lib/direccion-categoria.ts) es la MISMA regla
  // que usan el trigger de la base de datos (categoria_direccion_valida en
  // 0017/0019) y la ruta de categorización manual — cubre no solo
  // "... - enviado/recibido" sino cualquier nombre con "ingres*" (ej.
  // "Ingresos y depósitos"), que es justo donde se coló el bug real: una
  // transferencia SALIENTE categorizada como si fuera dinero que entró.
  if (!direccionCategoriaValida(categoria.nombre, transaccion.tipo_flujo)) {
    return {
      ok: false,
      message: `"${transaccion.description_raw}" ($${Math.abs(Number(transaccion.amount))}) tiene tipo_flujo="${transaccion.tipo_flujo}", que no cuadra con la dirección que implica el nombre "${categoria.nombre}" — no la categoricé para no mezclar direcciones. Busca la categoría equivalente del lado correcto, o pregúntale al usuario.`,
    };
  }

  const { error: updateError } = await supabase
    .from("transactions")
    .update({
      hacienda_category_id: categoria.id,
      is_personal: transaccion.entity_id === null,
      category_overridden_by_user: true,
    })
    .eq("id", transaccion.id);

  if (updateError) return { ok: false, message: `No se pudo categorizar la transacción: ${updateError.message}` };

  await supabase.rpc("record_user_correction", {
    p_transaction_id: transaccion.id,
    p_entity_id: transaccion.entity_id,
    p_raw_description: transaccion.description_raw,
    p_confirmed_hacienda_category_id: categoria.id,
    p_matched_pattern_id: transaccion.matched_pattern_id,
    p_actor_role: "owner",
  });

  return { ok: true, message: `"${transaccion.description_raw}" ($${Math.abs(Number(transaccion.amount))}) categorizado como "${categoria.nombre}".` };
}

// Etiqueta de ORIGEN (cuenta + entidad) para una lista de transacciones.
// Bug real (28 oct 2026): VICTOR afirmó que un pago de $2,330.59 venía de
// una cuenta Mercury de WCV cuando venía de la Flexicuenta de VIP Medical,
// porque las tools de búsqueda no devolvían la cuenta y el modelo la
// inventó. Ahora cada línea trae el origen real, o "origen desconocido".
async function etiquetasDeOrigen(
  supabase: ReturnType<typeof createClient>,
  ownerId: string,
  txs: Array<{ id: string; plaid_account_id?: string | null; manual_account_id?: string | null }>
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const plaidIds = Array.from(new Set(txs.map((t) => t.plaid_account_id).filter((x): x is string => !!x)));
  const manualIds = Array.from(new Set(txs.map((t) => t.manual_account_id).filter((x): x is string => !!x)));

  const [plaidRes, manualRes, entRes] = await Promise.all([
    plaidIds.length
      ? supabase.from("plaid_accounts").select("plaid_account_id, name, nickname, mask, entity_id").eq("owner_id", ownerId).in("plaid_account_id", plaidIds)
      : Promise.resolve({ data: [] as Array<{ plaid_account_id: string; name: string | null; nickname: string | null; mask: string | null; entity_id: string | null }> }),
    manualIds.length
      ? supabase.from("manual_accounts").select("id, name, mask, es_negocio, entity_id").eq("owner_id", ownerId).in("id", manualIds)
      : Promise.resolve({ data: [] as Array<{ id: string; name: string | null; mask: string | null; es_negocio: boolean | null; entity_id: string | null }> }),
    supabase.from("business_entities").select("id, name").eq("owner_id", ownerId),
  ]);
  const nombreEntidad = new Map((entRes.data ?? []).map((e) => [e.id as string, e.name as string]));

  // OJO (bug real, 4 dic 2026): transactions.plaid_account_id guarda el account_id
  // DE PLAID (plaid_accounts.plaid_account_id), no nuestro plaid_accounts.id. Antes se
  // buscaba por "id" y TODAS las transacciones de Plaid salían "origen desconocido".
  const plaidPorId = new Map((plaidRes.data ?? []).map((a) => [a.plaid_account_id as string, a]));
  const manualPorId = new Map((manualRes.data ?? []).map((a) => [a.id as string, a]));

  for (const t of txs) {
    const p = t.plaid_account_id ? plaidPorId.get(t.plaid_account_id) : undefined;
    const m = t.manual_account_id ? manualPorId.get(t.manual_account_id) : undefined;
    if (p) {
      const ent = p.entity_id ? nombreEntidad.get(p.entity_id as string) ?? "negocio" : "Personal";
      out.set(t.id, `${p.nickname || p.name || "Cuenta"}${p.mask ? ` ···${p.mask}` : ""} (${ent})`);
    } else if (m) {
      const ent = m.entity_id ? nombreEntidad.get(m.entity_id as string) ?? "negocio" : m.es_negocio ? "negocio" : "Personal";
      out.set(t.id, `${m.name || "Cuenta manual"}${m.mask ? ` ···${m.mask}` : ""} (${ent}, manual)`);
    } else {
      out.set(t.id, "origen desconocido");
    }
  }
  return out;
}

export async function executeVictorTool(
  supabase: ReturnType<typeof createClient>,
  ownerId: string,
  toolName: string,
  input: Record<string, unknown>
): Promise<ToolResult> {
  if (CFO_TOOL_NAMES.has(toolName)) return executeCfoTool(supabase, ownerId, toolName, input);
  switch (toolName) {
    case "crear_meta": {
      const nombre = String(input.nombre ?? "").trim();
      const montoObjetivo = Number(input.monto_objetivo);
      if (!nombre || !Number.isFinite(montoObjetivo) || montoObjetivo <= 0) {
        return { ok: false, message: "Faltan datos válidos (nombre y monto objetivo) para crear la meta." };
      }
      const montoActual = Number.isFinite(Number(input.monto_actual)) ? Number(input.monto_actual) : 0;
      const fechaObjetivo = typeof input.fecha_objetivo === "string" ? input.fecha_objetivo : null;
      const ent = await resolverEntidadDocumento(supabase, ownerId, typeof input.entidad === "string" ? input.entidad : "");
      if (!ent.ok) return { ok: false, message: ent.message };

      const { error } = await supabase.from("goals").insert({
        owner_id: ownerId,
        name: nombre,
        target_amount: montoObjetivo,
        current_amount: montoActual,
        target_date: fechaObjetivo,
        entity_id: ent.entityId,
      });

      if (error) return { ok: false, message: `No se pudo crear la meta: ${error.message}` };
      return { ok: true, message: `Meta "${nombre}" creada en Metas de ${ent.nombre} con objetivo de $${montoObjetivo}.` };
    }

    case "actualizar_progreso_meta": {
      const nombreMeta = String(input.nombre_meta ?? "").trim();
      const nuevoMonto = Number(input.nuevo_monto_actual);
      if (!nombreMeta || !Number.isFinite(nuevoMonto)) {
        return { ok: false, message: "Faltan datos válidos para actualizar la meta." };
      }

      const { data: matches, error: findError } = await supabase
        .from("goals")
        .select("id, name")
        .eq("owner_id", ownerId)
        .eq("status", "activa")
        .ilike("name", `%${nombreMeta}%`);

      if (findError) return { ok: false, message: `No se pudo buscar la meta: ${findError.message}` };
      if (!matches || matches.length === 0) {
        return { ok: false, message: `No encontré ninguna meta activa parecida a "${nombreMeta}". Pregúntale al usuario el nombre exacto.` };
      }
      if (matches.length > 1) {
        return {
          ok: false,
          message: `Hay varias metas parecidas a "${nombreMeta}" (${matches.map((m) => m.name).join(", ")}). Pídele al usuario que aclare cuál.`,
        };
      }

      const { error: updateError } = await supabase
        .from("goals")
        .update({ current_amount: nuevoMonto, updated_at: new Date().toISOString() })
        .eq("id", matches[0].id);

      if (updateError) return { ok: false, message: `No se pudo actualizar la meta: ${updateError.message}` };
      return { ok: true, message: `Meta "${matches[0].name}" actualizada a $${nuevoMonto} acumulado.` };
    }

    case "editar_meta": {
      const nombreMeta = String(input.nombre_meta ?? "").trim();
      if (!nombreMeta) return { ok: false, message: "Falta el nombre de la meta a editar." };

      const nuevoNombre = typeof input.nuevo_nombre === "string" ? input.nuevo_nombre.trim() : null;
      const nuevoMontoObjetivo = Number.isFinite(Number(input.nuevo_monto_objetivo))
        ? Number(input.nuevo_monto_objetivo)
        : null;

      if (!nuevoNombre && nuevoMontoObjetivo === null) {
        return { ok: false, message: "No hay ningún cambio que hacer (falta nuevo nombre o nuevo monto objetivo)." };
      }

      const { data: matches, error: findError } = await supabase
        .from("goals")
        .select("id, name")
        .eq("owner_id", ownerId)
        .eq("status", "activa")
        .ilike("name", `%${nombreMeta}%`);

      if (findError) return { ok: false, message: `No se pudo buscar la meta: ${findError.message}` };
      if (!matches || matches.length === 0) {
        return { ok: false, message: `No encontré ninguna meta activa parecida a "${nombreMeta}". Pregúntale al usuario el nombre exacto.` };
      }
      if (matches.length > 1) {
        return {
          ok: false,
          message: `Hay varias metas parecidas a "${nombreMeta}" (${matches.map((m) => m.name).join(", ")}). Pídele al usuario que aclare cuál.`,
        };
      }

      const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (nuevoNombre) patch.name = nuevoNombre;
      if (nuevoMontoObjetivo !== null) patch.target_amount = nuevoMontoObjetivo;

      const { error: updateError } = await supabase.from("goals").update(patch).eq("id", matches[0].id);
      if (updateError) return { ok: false, message: `No se pudo editar la meta: ${updateError.message}` };
      return { ok: true, message: `Meta "${matches[0].name}" actualizada${nuevoNombre ? ` a "${nuevoNombre}"` : ""}${nuevoMontoObjetivo !== null ? `, objetivo $${nuevoMontoObjetivo}` : ""}.` };
    }

    case "eliminar_meta": {
      const nombreMeta = String(input.nombre_meta ?? "").trim();
      if (!nombreMeta) return { ok: false, message: "Falta el nombre de la meta a eliminar." };

      const { data: matches, error: findError } = await supabase
        .from("goals")
        .select("id, name")
        .eq("owner_id", ownerId)
        .eq("status", "activa")
        .ilike("name", `%${nombreMeta}%`);

      if (findError) return { ok: false, message: `No se pudo buscar la meta: ${findError.message}` };
      if (!matches || matches.length === 0) {
        return { ok: false, message: `No encontré ninguna meta activa parecida a "${nombreMeta}". Pregúntale al usuario el nombre exacto.` };
      }
      if (matches.length > 1) {
        return {
          ok: false,
          message: `Hay varias metas parecidas a "${nombreMeta}" (${matches.map((m) => m.name).join(", ")}). Pídele al usuario que aclare cuál — por ejemplo, si son duplicadas, confirma que quiere borrar solo una.`,
        };
      }

      const { error: deleteError } = await supabase.from("goals").delete().eq("id", matches[0].id);
      if (deleteError) return { ok: false, message: `No se pudo eliminar la meta: ${deleteError.message}` };
      return { ok: true, message: `Meta "${matches[0].name}" eliminada.` };
    }

    case "crear_documento": {
      const nombre = String(input.nombre ?? "").trim();
      if (!nombre) return { ok: false, message: "Falta el nombre del documento." };
      const tipo = typeof input.tipo === "string" ? input.tipo : "otro";
      const fechaVencimiento = typeof input.fecha_vencimiento === "string" ? input.fecha_vencimiento : null;
      const ent = await resolverEntidadDocumento(supabase, ownerId, typeof input.entidad === "string" ? input.entidad : "");
      if (!ent.ok) return { ok: false, message: ent.message };

      const { error } = await supabase.from("documents").insert({
        owner_id: ownerId,
        nombre,
        tipo,
        fecha_vencimiento: fechaVencimiento,
        entity_id: ent.entityId,
      });

      if (error) return { ok: false, message: `No se pudo guardar el documento: ${error.message}` };
      return { ok: true, message: `Documento "${nombre}" guardado en Documentos de ${ent.nombre}${fechaVencimiento ? `, vence ${fechaVencimiento}` : ""}.` };
    }

    case "categorizar_transaccion": {
      const descripcion = String(input.descripcion_transaccion ?? "").trim();
      const nombreCategoria = String(input.nombre_categoria ?? "").trim();
      const monto = Number.isFinite(Number(input.monto)) ? Number(input.monto) : null;
      const fecha = typeof input.fecha === "string" && input.fecha.trim() ? input.fecha.trim() : null;
      const transactionId = typeof input.transaction_id === "string" && input.transaction_id.trim() ? input.transaction_id.trim() : null;
      return categorizarUna(supabase, ownerId, { descripcion, monto, fecha, nombreCategoria, transactionId });
    }

    case "categorizar_transacciones_lote": {
      // Batch real: N transacciones en UNA sola llamada al API, en vez de
      // una llamada por transacción. Esto es lo que de verdad baja el
      // costo — antes, categorizar 20 gastos pendientes eran 20 round-trips
      // a Claude, cada uno reenviando el system prompt (cacheado, pero el
      // 10% del costo igual se paga cada vez) MÁS toda la conversación
      // acumulada hasta ese punto (esa parte nunca se cachea). Con el lote,
      // es 1 sola llamada sin importar cuántas transacciones traiga.
      const itemsRaw = Array.isArray(input.items) ? input.items : [];
      if (itemsRaw.length === 0) {
        return { ok: false, message: "No se recibió ninguna transacción en 'items' para categorizar en lote." };
      }
      // Tope defensivo — evita que una lista descontrolada (o un límite mal
      // pasado a revisar_gastos_sin_categorizar) genere 100+ updates/RPCs
      // seguidos en una sola llamada de tool.
      const LIMITE_LOTE = 60;
      const items = itemsRaw.slice(0, LIMITE_LOTE) as Array<Record<string, unknown>>;

      const resultados: { descripcion: string; ok: boolean; message: string }[] = [];
      for (const raw of items) {
        const descripcion = String(raw.descripcion_transaccion ?? "").trim();
        const nombreCategoria = String(raw.nombre_categoria ?? "").trim();
        const monto = Number.isFinite(Number(raw.monto)) ? Number(raw.monto) : null;
        const fecha = typeof raw.fecha === "string" && raw.fecha.trim() ? raw.fecha.trim() : null;
        const transactionId = typeof raw.transaction_id === "string" && raw.transaction_id.trim() ? raw.transaction_id.trim() : null;
        // Secuencial, no Promise.all — cada una hace update + RPC de
        // aprendizaje (record_user_correction), y el volumen de un usuario
        // Core (decenas, no miles, por lote) hace innecesario el riesgo de
        // mandar todo en paralelo contra Supabase.
        const resultado = await categorizarUna(supabase, ownerId, { descripcion, monto, fecha, nombreCategoria, transactionId });
        resultados.push({ descripcion: descripcion || "(sin descripción)", ok: resultado.ok, message: resultado.message });
      }

      const exitosas = resultados.filter((r) => r.ok);
      const fallidas = resultados.filter((r) => !r.ok);
      const resumenExitosas = exitosas.length > 0
        ? `Categorizadas (${exitosas.length}): ${exitosas.map((r) => r.descripcion).join(", ")}.`
        : "";
      const resumenFallidas = fallidas.length > 0
        ? `\n\nNo se pudieron categorizar (${fallidas.length}) — resuélvelas una por una o pregúntale al usuario:\n` +
          fallidas.map((r) => `- "${r.descripcion}": ${r.message}`).join("\n")
        : "";
      const nota = itemsRaw.length > LIMITE_LOTE
        ? `\n\n(Se procesaron solo las primeras ${LIMITE_LOTE} de ${itemsRaw.length} — vuelve a llamar esta herramienta con el resto.)`
        : "";

      return {
        ok: exitosas.length > 0,
        message: `${resumenExitosas}${resumenFallidas}${nota}`.trim() || "No se pudo categorizar ninguna del lote.",
      };
    }

    case "buscar_transacciones_por_comercio": {
      // A diferencia de revisar_gastos_sin_categorizar (que solo mira lo
      // que todavía no tiene categoría), esta busca en TODO el historial —
      // es lo que le faltaba a VICTOR para poder recategorizar en lote algo
      // que el usuario ya tenía puesto en otra categoría (bug real
      // reportado por Joel, 29 agosto 2026: pidió mover todo lo de "Moela"
      // y "Student Aid" a una categoría nueva de préstamos estudiantiles, y
      // VICTOR no tenía cómo encontrarlas sin que se las dieran una por
      // una).
      const terminosRaw = Array.isArray(input.terminos) ? input.terminos : [];
      const terminos = terminosRaw
        .map((t) => String(t ?? "").trim())
        .filter((t) => t.length > 0);

      if (terminos.length === 0) {
        return { ok: false, message: "Faltan términos de búsqueda (nombre del comercio o patrón) para buscar transacciones." };
      }

      const limite = Number.isFinite(Number(input.limite)) && Number(input.limite) > 0
        ? Math.min(Number(input.limite), 200)
        : 80;

      const filtroOr = terminos.map((t) => `description_raw.ilike.%${t.replace(/[%,()]/g, "")}%`).join(",");
      // 30 nov 2026 (Joel): que VICTOR pueda contestar "¿cuánto pagué de X entre
      // tal y tal fecha?" sin tope de las N más recientes.
      const fechaValida = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v.trim()) ? v.trim() : null);
      const desdeBusqueda = fechaValida(input.desde);
      const hastaBusqueda = fechaValida(input.hasta);

      let consultaConteo = supabase
        .from("transactions")
        .select("id", { count: "exact", head: true })
        .eq("owner_id", ownerId)
        .eq("es_duplicada", false)
        .or(filtroOr);
      if (desdeBusqueda) consultaConteo = consultaConteo.gte("fecha", desdeBusqueda);
      if (hastaBusqueda) consultaConteo = consultaConteo.lte("fecha", hastaBusqueda);
      const { count: totalCoincidencias, error: countError } = await consultaConteo;

      if (countError) return { ok: false, message: `No se pudo contar las transacciones: ${countError.message}` };

      if (!totalCoincidencias || totalCoincidencias === 0) {
        return {
          ok: true,
          message: `No encontré ninguna transacción que contenga ${terminos.map((t) => `"${t}"`).join(", ")}. Confírmale al usuario el nombre exacto como aparece en su banco.`,
        };
      }

      let consultaLista = supabase
        .from("transactions")
        .select("id, description_raw, amount, fecha, hacienda_category_id, plaid_account_id, manual_account_id")
        .eq("owner_id", ownerId)
        .eq("es_duplicada", false)
        .or(filtroOr);
      if (desdeBusqueda) consultaLista = consultaLista.gte("fecha", desdeBusqueda);
      if (hastaBusqueda) consultaLista = consultaLista.lte("fecha", hastaBusqueda);
      const { data: encontradas, error } = await consultaLista.order("fecha", { ascending: false }).limit(limite);

      // Totales sobre TODAS las coincidencias (no solo la lista): salidas
      // (amount > 0, convención Plaid) y entradas (amount < 0), y por mes.
      let consultaTotales = supabase
        .from("transactions")
        .select("amount, fecha")
        .eq("owner_id", ownerId)
        .eq("es_duplicada", false)
        .or(filtroOr);
      if (desdeBusqueda) consultaTotales = consultaTotales.gte("fecha", desdeBusqueda);
      if (hastaBusqueda) consultaTotales = consultaTotales.lte("fecha", hastaBusqueda);
      const { data: paraTotales } = await consultaTotales.limit(5000);
      let totalSalidas = 0;
      let totalEntradas = 0;
      const porMes = new Map<string, { salidas: number; entradas: number; n: number }>();
      for (const t of paraTotales ?? []) {
        const monto = Number(t.amount) || 0;
        const mes = String(t.fecha).slice(0, 7);
        const m = porMes.get(mes) ?? { salidas: 0, entradas: 0, n: 0 };
        if (monto > 0) { totalSalidas += monto; m.salidas += monto; } else { totalEntradas += -monto; m.entradas += -monto; }
        m.n += 1;
        porMes.set(mes, m);
      }
      const r2 = (x: number) => Math.round(x * 100) / 100;
      const resumenTotales =
        `TOTALES de las ${totalCoincidencias} coincidencias${desdeBusqueda ? ` desde ${desdeBusqueda}` : ""}${hastaBusqueda ? ` hasta ${hastaBusqueda}` : ""}: ` +
        `salidas $${r2(totalSalidas)} · entradas $${r2(totalEntradas)}.\nPor mes: ` +
        Array.from(porMes.entries())
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([mes, m]) => `${mes}: ${m.n} mov., salidas $${r2(m.salidas)}${m.entradas ? `, entradas $${r2(m.entradas)}` : ""}`)
          .join(" | ") +
        "\n\n";

      if (error) return { ok: false, message: `No se pudo buscar las transacciones: ${error.message}` };

      // Trae los nombres de categoría solo para los ids que de verdad
      // aparecieron en el resultado, en una sola consulta — para que
      // VICTOR (y de rebote el usuario, si pregunta) sepa de dónde está
      // moviendo cada cosa, no solo hacia dónde.
      const idsCategorias = Array.from(
        new Set((encontradas ?? []).map((t) => t.hacienda_category_id).filter((id): id is string => !!id))
      );
      let nombrePorCategoriaId = new Map<string, string>();
      if (idsCategorias.length > 0) {
        const { data: cats } = await supabase.from("hacienda_categories").select("id, nombre").in("id", idsCategorias);
        nombrePorCategoriaId = new Map((cats ?? []).map((c) => [c.id, c.nombre]));
      }

      const origenes = await etiquetasDeOrigen(supabase, ownerId, (encontradas ?? []) as Array<{ id: string; plaid_account_id?: string | null; manual_account_id?: string | null }>);

      const lista = (encontradas ?? [])
        .map((t) => {
          const categoriaActual = t.hacienda_category_id ? nombrePorCategoriaId.get(t.hacienda_category_id) ?? "categoría desconocida" : "sin categoría";
          return `- [${t.id}] "${t.description_raw}" · ${Number(t.amount) < 0 ? "entrada" : "salida"} $${Math.abs(Number(t.amount))} · ${t.fecha} · cuenta: ${origenes.get(t.id) ?? "origen desconocido"} · actualmente: ${categoriaActual}`;
        })
        .join("\n");

      const quedanFuera = totalCoincidencias - (encontradas?.length ?? 0);
      const avisoTotal = quedanFuera > 0
        ? `\n\nOJO: en total hay ${totalCoincidencias} coincidencias — esta lista trae solo las ${encontradas?.length ?? 0} más recientes. Después de recategorizar estas, vuelve a llamar esta herramienta con los mismos términos para traer las ${quedanFuera} que quedan.`
        : "";

      return {
        ok: true,
        message:
          resumenTotales +
          `${encontradas?.length ?? 0} transacción(es) encontrada(s) (de ${totalCoincidencias} en total) que contienen ${terminos.map((t) => `"${t}"`).join(", ")}:\n${lista}${avisoTotal}\n\n` +
          `Si el usuario pidió moverlas de categoría, recategoriza todas de una vez con UNA sola llamada a categorizar_transacciones_lote, mandando el transaction_id de cada una y el nombre EXACTO de la categoría destino — esto funciona aunque ya tuvieran otra categoría asignada.`,
      };
    }

    case "revisar_gastos_sin_categorizar": {
      const limite = Number.isFinite(Number(input.limite)) && Number(input.limite) > 0
        ? Math.min(Number(input.limite), 100)
        : 40;

      // 9 dic 2026 (bug real, Joel): el saludo diario llama esta herramienta
      // sin argumentos, y antes eso miraba SOLO Personal — VICTOR dijo "no hay
      // gastos nuevos sin categorizar" con pendientes en Personal, VIP y WCV.
      // Ahora, sin entidad_nombre, mira TODO (Personal + entidades), y el
      // resultado siempre trae el desglose real por entidad.
      const alcance = await resolverAlcanceTransacciones(
        supabase,
        ownerId,
        typeof input.entidad_nombre === "string" && input.entidad_nombre.trim() ? input.entidad_nombre : "todas"
      );
      if (!alcance.ok) return { ok: false, message: alcance.message };

      // Desglose real de pendientes por Personal y por cada entidad activa,
      // sin importar el alcance pedido — para que VICTOR nunca diga "no hay
      // nada" mirando solo un pedazo.
      const [{ data: filasDesglose }, { data: entidadesDesglose }] = await Promise.all([
        supabase
          .from("transactions")
          .select("entity_id")
          .eq("owner_id", ownerId)
          .is("hacienda_category_id", null)
          .eq("es_duplicada", false)
          .limit(10000),
        supabase.from("business_entities").select("id, name").eq("owner_id", ownerId).eq("active", true),
      ]);
      const nombreEntidad = new Map<string, string>((entidadesDesglose ?? []).map((e) => [e.id as string, e.name as string]));
      const porEntidad = new Map<string, number>();
      for (const f of filasDesglose ?? []) {
        const k = (f.entity_id as string | null) ?? "";
        porEntidad.set(k, (porEntidad.get(k) ?? 0) + 1);
      }
      const desglose = [
        `Personal: ${porEntidad.get("") ?? 0}`,
        ...(entidadesDesglose ?? []).map((e) => `${e.name}: ${porEntidad.get(e.id as string) ?? 0}`),
      ].join(" · ");
      const totalTodas = (filasDesglose ?? []).length;

      let countQuery = supabase
        .from("transactions")
        .select("id", { count: "exact", head: true })
        .eq("owner_id", ownerId)
        .is("hacienda_category_id", null)
        .eq("es_duplicada", false);
      if (alcance.modo === "personal") countQuery = countQuery.is("entity_id", null);
      if (alcance.modo === "entidad") countQuery = countQuery.eq("entity_id", alcance.entityId);
      // modo "todas": sin filtro de entity_id — Personal + todas las entidades.

      // Antes solo se traía este lote (hasta `limite`, tope 100) y el
      // mensaje reportaba nada más `pendientes.length` — si había 142 sin
      // categorizar y venían con el default de 40, VICTOR veía "40 sin
      // categorizar", categorizaba esas, y como el mensaje nunca decía que
      // había 102 más, terminaba diciéndole al usuario "ya está todo" sin
      // serlo. Ahora se pide también el TOTAL real (count exact, sin traer
      // las filas) con el mismo filtro, para que VICTOR sepa siempre cuánto
      // falta de verdad y nunca declare terminado algo que no lo está.
      const { count: totalPendientes, error: countError } = await countQuery;

      if (countError) return { ok: false, message: `No se pudo contar las transacciones pendientes: ${countError.message}` };

      if (!totalPendientes || totalPendientes === 0) {
        if (totalTodas > 0) {
          return {
            ok: true,
            message:
              `En ${alcance.alcanceLabel} no queda nada sin categorizar, PERO en otras cuentas sí hay pendientes ` +
              `(${desglose}). NO le digas al usuario que no hay nada pendiente: llama otra vez ` +
              `revisar_gastos_sin_categorizar sin entidad_nombre para traerlas todas.`,
          };
        }
        return {
          ok: true,
          message: `No hay transacciones sin categorizar en ${alcance.alcanceLabel} en este momento — todo lo que ha llegado del banco ya tiene categoría.`,
        };
      }

      let dataQuery = supabase
        .from("transactions")
        .select("id, description_raw, amount, fecha, pending, plaid_account_id, manual_account_id, entity_id")
        .eq("owner_id", ownerId)
        .is("hacienda_category_id", null)
        .eq("es_duplicada", false);
      if (alcance.modo === "personal") dataQuery = dataQuery.is("entity_id", null);
      if (alcance.modo === "entidad") dataQuery = dataQuery.eq("entity_id", alcance.entityId);

      const { data: pendientes, error } = await dataQuery.order("fecha", { ascending: false }).limit(limite);

      if (error) return { ok: false, message: `No se pudo traer las transacciones pendientes: ${error.message}` };

      const { data: categorias } = await supabase
        .from("hacienda_categories")
        .select("nombre")
        .eq("activo", true)
        .order("nombre");
      const listaCategorias = (categorias ?? []).map((c) => c.nombre).join(", ");

      // El [id] al inicio es para uso interno tuyo (transaction_id en
      // categorizar_transacciones_lote), nunca lo repitas en el chat al
      // usuario — es lo que te deja categorizar transacciones genuinamente
      // idénticas (mismo comercio, monto y fecha) sin ambigüedad.
      //
      // (PENDIENTE) al final marca las que el banco todavía no liquida —
      // Plaid puede corregir su descripción/monto más adelante sin avisar
      // de otra forma que reemplazando la misma fila (bug real, 22 agosto
      // 2026: VICTOR categorizó un cargo pendiente por su nombre genérico,
      // el banco lo liquidó con un nombre y monto totalmente distintos, y
      // pareció que la transacción "desapareció"). Puedes categorizarlas
      // igual si reconoces el comercio con confianza, pero avísale al
      // usuario que es un estimado y que podría cambiar cuando el banco lo
      // liquide — nunca lo presentes como un dato ya cerrado.
      const origenesPend = await etiquetasDeOrigen(supabase, ownerId, (pendientes ?? []) as Array<{ id: string; plaid_account_id?: string | null; manual_account_id?: string | null }>);
      const lista = (pendientes ?? [])
        .map(
          (t) =>
            `- [${t.id}] "${t.description_raw}" · $${Math.abs(Number(t.amount))} · ${t.fecha} · ${t.entity_id ? nombreEntidad.get(t.entity_id as string) ?? "Negocio" : "Personal"} · cuenta: ${origenesPend.get(t.id) ?? "origen desconocido"}${t.pending ? " (PENDIENTE)" : ""}`
        )
        .join("\n");

      const quedanFuera = totalPendientes - (pendientes?.length ?? 0);
      const avisoTotal =
        quedanFuera > 0
          ? `\n\nOJO: en total hay ${totalPendientes} transacciones sin categorizar — esta lista trae solo las ` +
            `${pendientes?.length ?? 0} más recientes. Después de categorizar estas, vuelve a llamar ` +
            `revisar_gastos_sin_categorizar para traer las ${quedanFuera} que quedan. NUNCA le digas al usuario ` +
            `"ya está todo" o "ya no queda nada" mientras el total siga siendo mayor que cero — si no te da ` +
            `tiempo de terminarlas todas en este turno, dile honestamente cuántas categorizaste y cuántas ` +
            `quedan pendientes (el número real, no una aproximación).`
          : "";

      return {
        ok: true,
        message:
          `${pendientes?.length ?? 0} transacción(es) sin categorizar en ${alcance.alcanceLabel} (de ${totalPendientes} en total):\n${lista}\n\n` +
          `Pendientes por cuenta ahora mismo: ${desglose}.\n` +
          `Cuando le hables de esto al usuario, sepáralo por Personal y por cada negocio.\n` +
          `Categorías disponibles: ${listaCategorias}.\n` +
          `Categoriza ahora mismo, en UNA sola llamada a categorizar_transacciones_lote con todas juntas (NO ` +
          `una por una con categorizar_transaccion), las que reconozcas con alta confianza por el nombre del ` +
          `comercio — no le preguntes al usuario esas. Para las que no estés seguro, agrúpalas en un solo ` +
          `mensaje y pregúntale.${avisoTotal}`,
      };
    }

    case "verificar_cuentas_conectadas": {
      // 4 sept 2026 — Joel confirmó que la cuenta de VIP Medical YA estaba
      // asignada a esa entidad cuando le preguntó a VICTOR si la veía, y
      // aun así VICTOR contestó que no estaba conectada y le sugirió
      // conectarla de nuevo. El bloque "Entidades de negocio activas" del
      // contexto (buildUserContextBlock, system-prompt.ts) ya trae esta
      // misma información y ya trae una instrucción explícita de no decir
      // eso — pero confiar en que el modelo recuerde y aplique un párrafo
      // de contexto en medio de un system prompt largo demostró fallar dos
      // veces (el bug original del 2 sept, y este). Esta tool obliga a
      // VICTOR a consultar el dato en vivo, justo antes de contestar, en
      // vez de recordarlo — mismo principio que ya se usa en
      // revisar_gastos_sin_categorizar en vez de dejarlo adivinar.
      const alcance = await resolverAlcanceTransacciones(
        supabase,
        ownerId,
        typeof input.entidad_nombre === "string" ? input.entidad_nombre : null
      );
      if (!alcance.ok) return { ok: false, message: alcance.message };

      function etiquetaCuenta(c: { name: string | null; nickname?: string | null; mask: string | null; type: string | null; subtype?: string | null; current_balance: number | string | null }, origen: string): string {
        const nombre = (c.nickname || c.name || "Cuenta") + (c.mask ? ` ···${c.mask}` : "");
        const tipo = c.subtype ? `${c.type}/${c.subtype}` : c.type ?? "?";
        return `${nombre} (${origen}, ${tipo}, saldo $${Number(c.current_balance || 0).toFixed(2)})`;
      }

      const lineas: string[] = [];

      if (alcance.modo === "personal" || alcance.modo === "todas") {
        const [{ data: plaidPersonal }, { data: manualesPersonal }] = await Promise.all([
          supabase.from("plaid_accounts").select("name, nickname, mask, type, subtype, current_balance").eq("owner_id", ownerId).is("entity_id", null),
          supabase.from("manual_accounts").select("name, mask, type, current_balance").eq("owner_id", ownerId).eq("es_negocio", false),
        ]);
        for (const c of plaidPersonal ?? []) lineas.push(`Personal — ${etiquetaCuenta(c, "Plaid")}`);
        for (const c of manualesPersonal ?? []) lineas.push(`Personal — ${etiquetaCuenta(c, "manual")}`);
      }

      if (alcance.modo === "entidad" || alcance.modo === "todas") {
        const { data: entidadesActivas } = await supabase
          .from("business_entities")
          .select("id, name, ath_movil_business_path")
          .eq("owner_id", ownerId)
          .eq("active", true);
        const entidadesARevisar = alcance.modo === "entidad" ? (entidadesActivas ?? []).filter((e) => e.id === alcance.entityId) : (entidadesActivas ?? []);
        const soloUnaEntidad = (entidadesActivas ?? []).length === 1;

        for (const e of entidadesARevisar) {
          const { data: plaidEntidad } = await supabase
            .from("plaid_accounts")
            .select("name, nickname, mask, type, subtype, current_balance")
            .eq("owner_id", ownerId)
            .eq("entity_id", e.id);
          for (const c of plaidEntidad ?? []) lineas.push(`"${e.name}" — ${etiquetaCuenta(c, "Plaid")}`);

          // manual_accounts ya tiene entity_id real (migración 0075, 8 sept
          // 2026) — se usa directo cuando está puesto. Las cuentas manuales
          // VIEJAS de negocio sin entity_id (creadas antes de esa migración)
          // solo se pueden atribuir con certeza si esta es la ÚNICA entidad
          // activa del usuario — mismo criterio de siempre, ahora solo como
          // fallback para lo viejo, no para todo.
          const { data: manualesEntidad } = await supabase
            .from("manual_accounts")
            .select("name, mask, type, current_balance")
            .eq("owner_id", ownerId)
            .eq("entity_id", e.id);
          for (const c of manualesEntidad ?? []) lineas.push(`"${e.name}" — ${etiquetaCuenta(c, "manual")}`);

          if (soloUnaEntidad) {
            const { data: manualesSinAsignar } = await supabase
              .from("manual_accounts")
              .select("name, mask, type, current_balance")
              .eq("owner_id", ownerId)
              .eq("es_negocio", true)
              .is("entity_id", null);
            for (const c of manualesSinAsignar ?? []) lineas.push(`"${e.name}" — ${etiquetaCuenta(c, "manual")}`);
          }

          if (e.ath_movil_business_path) lineas.push(`"${e.name}" — pATH de ATH Móvil Business: ${e.ath_movil_business_path}`);
        }
      }

      if (lineas.length === 0) {
        return {
          ok: true,
          message:
            `Confirmado en vivo: no hay NINGUNA cuenta conectada (ni Plaid ni manual, ni pATH) en ${alcance.alcanceLabel} en este momento. ` +
            `Aquí sí es correcto ofrecer conectar un banco por Plaid o subir un estado de cuenta en CSV/PDF.`,
        };
      }

      return {
        ok: true,
        message:
          `Confirmado en vivo — esto SÍ está conectado ahora mismo en ${alcance.alcanceLabel}:\n${lineas.map((l) => `- ${l}`).join("\n")}\n\n` +
          `Usa esta lista tal cual para contestar — no digas que falta conectar algo que ya aparece aquí arriba.`,
      };
    }

    case "consultar_transacciones_de_cuenta": {
      // 7 sept 2026 — Joel subió un CSV de estado de cuenta directo en la
      // Flexicuenta de Negocios BPPR y le preguntó a VICTOR por esas
      // transacciones; VICTOR no tenía ninguna herramienta que buscara por
      // NOMBRE DE CUENTA (solo por comercio/patrón, o solo la lista de
      // archivos subidos) y terminó preguntándole al founder si hacía
      // falta construir algo — cuando lo que hacía falta era esto: buscar
      // la cuenta por nombre (Plaid o manual) y traer su actividad real,
      // venga de Plaid o de un CSV/PDF importado.
      const nombreCuenta = typeof input.nombre_cuenta === "string" ? input.nombre_cuenta.trim() : "";
      if (!nombreCuenta) return { ok: false, message: "Falta el nombre de la cuenta a buscar." };

      // 30 nov 2026: Joel pidió los cargos bancarios de junio y julio y VICTOR
      // dijo que "no estaban en la base de datos" — sí estaban (la cuenta tiene
      // historial desde enero), pero esta herramienta solo traía las N más
      // recientes. Ahora acepta rango de fechas y filtro de texto.
      const fechaOk = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v.trim()) ? v.trim() : null);
      const fechaDesde = fechaOk(input.fecha_desde);
      const fechaHasta = fechaOk(input.fecha_hasta);
      const textoFiltro = typeof input.texto === "string" ? input.texto.trim().replace(/[%,()]/g, "") : "";
      const conFiltro = !!(fechaDesde || fechaHasta || textoFiltro);
      const limite =
        Number.isFinite(Number(input.limite)) && Number(input.limite) > 0
          ? Math.min(Number(input.limite), conFiltro ? 500 : 150)
          : conFiltro ? 500 : 40;

      const [{ data: plaidMatches }, { data: manualMatches }] = await Promise.all([
        supabase
          .from("plaid_accounts")
          .select("id, plaid_account_id, name, nickname, official_name, mask, entity_id")
          .eq("owner_id", ownerId)
          .or(`name.ilike.%${nombreCuenta}%,nickname.ilike.%${nombreCuenta}%,official_name.ilike.%${nombreCuenta}%`),
        supabase
          .from("manual_accounts")
          .select("id, name, mask, es_negocio")
          .eq("owner_id", ownerId)
          .ilike("name", `%${nombreCuenta}%`),
      ]);

      const plaidIds = (plaidMatches ?? []).map((c) => c.plaid_account_id).filter(Boolean);
      const manualIds = (manualMatches ?? []).map((c) => c.id);

      if (plaidIds.length === 0 && manualIds.length === 0) {
        return {
          ok: true,
          message:
            `No encontré ninguna cuenta conectada con un nombre parecido a "${nombreCuenta}". Usa verificar_cuentas_conectadas para ` +
            `ver el nombre exacto de lo que sí está conectado, y confírmaselo al usuario en vez de asumir que no existe nada.`,
        };
      }

      // Etiqueta de cada cuenta encontrada (para el mensaje final, y para
      // distinguirlas si el nombre matcheó más de una).
      const entityIds = Array.from(new Set((plaidMatches ?? []).map((c) => c.entity_id).filter((id): id is string => !!id)));
      let nombrePorEntidad = new Map<string, string>();
      if (entityIds.length > 0) {
        const { data: entidades } = await supabase.from("business_entities").select("id, name").in("id", entityIds);
        nombrePorEntidad = new Map((entidades ?? []).map((e) => [e.id, e.name]));
      }
      const etiquetaPorPlaidId = new Map(
        (plaidMatches ?? []).map((c) => [
          c.plaid_account_id,
          `${c.nickname || c.name || "Cuenta"}${c.mask ? ` ···${c.mask}` : ""} (${c.entity_id ? nombrePorEntidad.get(c.entity_id) ?? "negocio" : "Personal"})`,
        ])
      );
      const etiquetaPorManualId = new Map(
        (manualMatches ?? []).map((c) => [c.id, `${c.name || "Cuenta manual"}${c.mask ? ` ···${c.mask}` : ""} (${c.es_negocio ? "negocio" : "Personal"})`])
      );

      const filtroOr = [
        plaidIds.length > 0 ? `plaid_account_id.in.(${plaidIds.join(",")})` : null,
        manualIds.length > 0 ? `manual_account_id.in.(${manualIds.join(",")})` : null,
      ]
        .filter(Boolean)
        .join(",");

      let consultaTx = supabase
        .from("transactions")
        .select("id, description_raw, amount, fecha, hacienda_category_id, plaid_account_id, manual_account_id, origen")
        .eq("owner_id", ownerId)
        .or(filtroOr);
      if (fechaDesde) consultaTx = consultaTx.gte("fecha", fechaDesde);
      if (fechaHasta) consultaTx = consultaTx.lte("fecha", fechaHasta);
      if (textoFiltro) consultaTx = consultaTx.ilike("description_raw", `%${textoFiltro}%`);
      const { data: transacciones, error } = await consultaTx.order("fecha", { ascending: false }).limit(limite);

      if (error) return { ok: false, message: `No se pudo consultar las transacciones de esa cuenta: ${error.message}` };

      const cuentasEncontradas = [...(plaidMatches ?? []).map((c) => c.nickname || c.name), ...(manualMatches ?? []).map((c) => c.name)];

      if ((!transacciones || transacciones.length === 0) && conFiltro) {
        return {
          ok: true,
          message: `La cuenta (${cuentasEncontradas.join(", ")}) no tiene transacciones${fechaDesde ? ` desde ${fechaDesde}` : ""}${fechaHasta ? ` hasta ${fechaHasta}` : ""}${textoFiltro ? ` que digan "${textoFiltro}"` : ""}. Prueba otro texto o rango antes de concluir que no hay nada.`,
        };
      }
      if (!transacciones || transacciones.length === 0) {
        return {
          ok: true,
          message:
            `Encontré la cuenta (${cuentasEncontradas.join(", ")}) pero no tiene ninguna transacción guardada todavía — si el usuario ` +
            `dice que subió un CSV o PDF, puede que la subida haya fallado o esté en otra cuenta; usa consultar_estados_cuenta_subidos ` +
            `para revisar el historial de archivos subidos a esta cuenta.`,
        };
      }

      const idsCategorias = Array.from(new Set(transacciones.map((t) => t.hacienda_category_id).filter((id): id is number => !!id)));
      let nombrePorCategoriaId = new Map<number, string>();
      if (idsCategorias.length > 0) {
        const { data: cats } = await supabase.from("hacienda_categories").select("id, nombre").in("id", idsCategorias);
        nombrePorCategoriaId = new Map((cats ?? []).map((c) => [c.id, c.nombre]));
      }

      const totalMonto = transacciones.reduce((s, t) => s + Number(t.amount), 0);

      const lista = transacciones
        .map((t) => {
          const categoria = t.hacienda_category_id ? nombrePorCategoriaId.get(t.hacienda_category_id) ?? "categoría desconocida" : "sin categoría";
          const etiquetaCuenta = t.plaid_account_id
            ? etiquetaPorPlaidId.get(t.plaid_account_id)
            : t.manual_account_id
              ? etiquetaPorManualId.get(t.manual_account_id)
              : "";
          return `- ${t.fecha} · "${t.description_raw}" · $${Number(t.amount).toFixed(2)} · ${categoria}${etiquetaCuenta ? ` · ${etiquetaCuenta}` : ""}`;
        })
        .join("\n");

      return {
        ok: true,
        message:
          `${transacciones.length} transacción(es) encontrada(s) en "${cuentasEncontradas.join(", ")}" (las más recientes primero, neto: ` +
          `$${totalMonto.toFixed(2)}):\n${lista}\n\n` +
          `Si el usuario esperaba ver algo que subió y no aparece aquí, puede que lo haya subido a OTRA cuenta por error — pregúntale ` +
          `el nombre exacto de la cuenta a la que quiso subirlo, o usa verificar_cuentas_conectadas para mostrarle todas.`,
      };
    }

    case "consultar_transacciones_de_subida": {
      // 7 sept 2026 — Joel subió un CSV de Flexicuenta Negocio BPPR
      // (enero-junio, para rellenar lo que Plaid no trajo) y le pidió a
      // VICTOR que lo ayudara a categorizarlo. VICTOR llamó
      // revisar_gastos_sin_categorizar y encontró solo 1 pendiente —
      // porque el trigger de auto-categorización ya les había puesto
      // categoría a casi todas al importarlas (aunque fuera una genérica
      // por patrón, no necesariamente la correcta) — y llamó
      // consultar_transacciones_de_cuenta, pero esa trae las N más
      // recientes DE TODA LA CUENTA (mezclando Plaid con CSV, sin poder
      // distinguir "esto es del archivo de hoy" de forma exacta, y
      // topándose con el límite antes de cubrir las 391 filas reales).
      // Esta tool usa statement_uploads (migración 0072, ya diseñada para
      // "deshacer" una subida exacta) para lo mismo pero de lectura: traer
      // TODAS las filas de la subida más reciente de esa cuenta, tengan
      // categoría o no, paginando si hace falta.
      const nombreCuentaSubida = typeof input.nombre_cuenta === "string" ? input.nombre_cuenta.trim() : "";
      if (!nombreCuentaSubida) return { ok: false, message: "Falta el nombre de la cuenta." };

      const offset = Number.isFinite(Number(input.offset)) && Number(input.offset) >= 0 ? Number(input.offset) : 0;
      const limiteSubida = Number.isFinite(Number(input.limite)) && Number(input.limite) > 0 ? Math.min(Number(input.limite), 250) : 150;

      const [{ data: plaidMatchesSub }, { data: manualMatchesSub }] = await Promise.all([
        supabase.from("plaid_accounts").select("plaid_account_id, name, nickname").eq("owner_id", ownerId).or(`name.ilike.%${nombreCuentaSubida}%,nickname.ilike.%${nombreCuentaSubida}%`),
        supabase.from("manual_accounts").select("id, name").eq("owner_id", ownerId).ilike("name", `%${nombreCuentaSubida}%`),
      ]);

      const plaidIdsSub = (plaidMatchesSub ?? []).map((c) => c.plaid_account_id).filter(Boolean);
      const manualIdsSub = (manualMatchesSub ?? []).map((c) => c.id);

      if (plaidIdsSub.length === 0 && manualIdsSub.length === 0) {
        return { ok: true, message: `No encontré ninguna cuenta con un nombre parecido a "${nombreCuentaSubida}". Usa verificar_cuentas_conectadas para confirmar el nombre exacto.` };
      }

      const filtroOrCuentas = [
        plaidIdsSub.length > 0 ? `plaid_account_id.in.(${plaidIdsSub.join(",")})` : null,
        manualIdsSub.length > 0 ? `manual_account_id.in.(${manualIdsSub.join(",")})` : null,
      ]
        .filter(Boolean)
        .join(",");

      // Trae varias subidas recientes, no solo la última — si el usuario
      // resubió el MISMO rango de fechas por error (ej. re-subir enero-mayo
      // que ya estaba importado), esa subida más nueva legítimamente no
      // insertó ninguna fila (todo salió duplicado) y statement_upload_id
      // no enlaza a NADA. Antes esta tool se quedaba fija en esa subida
      // vacía y VICTOR concluía "no hay transacciones de ese rango" — una
      // fabricación real (11 sept 2026, reportado por Joel: subió un CSV a
      // Flexicuenta Negocios, VICTOR dijo que no había nada antes del 10 de
      // junio, cuando sí estaba todo, solo que enlazado a una subida
      // ANTERIOR que sí había insertado las filas de verdad — la más nueva
      // solo las volvió a traer y encontró que ya existían). Ahora se
      // recorren las últimas subidas hasta encontrar una con
      // total_importadas > 0 — esa es la que de verdad tiene datos.
      const { data: subidasRecientes, error: errorSubida } = await supabase
        .from("statement_uploads")
        .select("id, origen, nombre_archivo, created_at, total_importadas, total_duplicadas")
        .eq("owner_id", ownerId)
        .or(filtroOrCuentas)
        .order("created_at", { ascending: false })
        .limit(10);

      if (errorSubida) return { ok: false, message: `No se pudo consultar el historial de subidas: ${errorSubida.message}` };

      if (!subidasRecientes || subidasRecientes.length === 0) {
        return {
          ok: true,
          message:
            `Esa cuenta no tiene ninguna subida de CSV/PDF registrada (statement_uploads) — sus transacciones vinieron directo de Plaid, ` +
            `o se importaron antes de que este registro existiera. Usa consultar_transacciones_de_cuenta en su lugar para ver su actividad.`,
        };
      }

      const subidaMasReciente = subidasRecientes[0];
      const subida = subidasRecientes.find((s) => (s.total_importadas ?? 0) > 0) ?? subidaMasReciente;
      const avisoResubida =
        subida.id !== subidaMasReciente.id
          ? `\n\nOJO: la subida MÁS RECIENTE de esta cuenta ("${subidaMasReciente.nombre_archivo ?? "sin nombre"}", ` +
            `${subidaMasReciente.created_at.slice(0, 10)}) no agregó ninguna fila nueva — todo lo que traía ya estaba en el sistema ` +
            `(${subidaMasReciente.total_duplicadas} marcadas duplicadas). Eso NO significa que la cuenta esté vacía en ese rango de fechas — ` +
            `lo de abajo es la subida anterior real que sí insertó esos datos.`
          : "";

      const { count: totalFilasSubida } = await supabase
        .from("transactions")
        .select("id", { count: "exact", head: true })
        .eq("statement_upload_id", subida.id);

      const { data: filasSubida, error: errorFilas } = await supabase
        .from("transactions")
        .select("id, description_raw, amount, fecha, hacienda_category_id")
        .eq("statement_upload_id", subida.id)
        .order("fecha", { ascending: true })
        .range(offset, offset + limiteSubida - 1);

      if (errorFilas) return { ok: false, message: `No se pudo traer las transacciones de esa subida: ${errorFilas.message}` };

      const idsCategoriasSub = Array.from(new Set((filasSubida ?? []).map((t) => t.hacienda_category_id).filter((id): id is number => !!id)));
      let nombrePorCategoriaIdSub = new Map<number, string>();
      if (idsCategoriasSub.length > 0) {
        const { data: cats } = await supabase.from("hacienda_categories").select("id, nombre").in("id", idsCategoriasSub);
        nombrePorCategoriaIdSub = new Map((cats ?? []).map((c) => [c.id, c.nombre]));
      }

      const listaSubida = (filasSubida ?? [])
        .map((t) => {
          const categoria = t.hacienda_category_id ? nombrePorCategoriaIdSub.get(t.hacienda_category_id) ?? "categoría desconocida" : "sin categoría";
          return `- [${t.id}] ${t.fecha} · "${t.description_raw}" · $${Number(t.amount).toFixed(2)} · ${categoria}`;
        })
        .join("\n");

      const traidas = filasSubida?.length ?? 0;
      const quedanFueraSubida = (totalFilasSubida ?? 0) - offset - traidas;
      const avisoSubida =
        quedanFueraSubida > 0
          ? `\n\nOJO: esta subida tiene ${totalFilasSubida} filas en total — esta página trajo ${traidas} (offset ${offset}). Vuelve a llamar ` +
            `consultar_transacciones_de_subida con offset=${offset + traidas} para traer las ${quedanFueraSubida} que quedan.`
          : "";

      return {
        ok: true,
        message:
          `Subida: "${subida.nombre_archivo ?? "sin nombre"}" (${subida.origen.toUpperCase()}), del ${subida.created_at.slice(0, 10)} — ` +
          `${subida.total_importadas} importadas en su momento, ${subida.total_duplicadas} duplicadas. ${totalFilasSubida} fila(s) reales hoy en la base de datos.` +
          `${avisoResubida}\n\n` +
          `${listaSubida}${avisoSubida}\n\n` +
          `El [id] al inicio de cada línea es para uso interno tuyo (transaction_id en categorizar_transacciones_lote) — nunca lo repitas ` +
          `en el chat. Estas SÍ pueden tener categoría ya puesta por el trigger automático (por patrón de comercio) — si el usuario quiere ` +
          `recategorizarlas a las categorías reales de Hacienda, usa categorizar_transacciones_lote con todas las que reconozcas con ` +
          `confianza, en una sola llamada (funciona aunque ya tuvieran otra categoría antes), y pregúntale agrupadas las que sean ambiguas.`,
      };
    }

    case "verificar_programa_referidos": {
      // 5 sept 2026 — Joel pegó una conversación real donde un usuario le
      // preguntó a VICTOR por su programa de referidos (el de Victor-a-
      // Victor, vía ?ref=, NO el Programa de Socios de CPAs/influencers) y
      // VICTOR admitió no tener forma de verlo. Instrucción explícita de
      // Joel: "Hay que darle las herramientas a Victor". referral_rewards
      // (migración 0062) tiene RLS encendido SIN políticas — a propósito,
      // solo el webhook con service role puede tocarla — así que aquí hace
      // falta el cliente admin, igual que el webhook, pero cada consulta va
      // filtrada explícitamente por el id del usuario que está hablando
      // (ownerId), nunca por datos sueltos que vengan del modelo.
      const admin = createAdminClient();

      const { data: yo, error: errorYo } = await admin
        .from("users")
        .select("plan, referred_by")
        .eq("id", ownerId)
        .maybeSingle();
      if (errorYo || !yo) {
        return { ok: false, message: "No se pudo verificar el programa de referidos en este momento." };
      }

      const inicioAñoISO = `${new Date().getUTCFullYear()}-01-01T00:00:00.000Z`;
      const { data: creditos } = await admin
        .from("referral_rewards")
        .select("credit_cents, created_at")
        .eq("referrer_id", ownerId)
        .order("created_at", { ascending: true });

      const totalHistorico = (creditos ?? []).reduce((sum, r) => sum + Number(r.credit_cents), 0);
      const acumuladoEsteAño = (creditos ?? [])
        .filter((r) => (r.created_at as string) >= inicioAñoISO)
        .reduce((sum, r) => sum + Number(r.credit_cents), 0);

      // Mismo tope y misma regla de "según tu plan" que
      // procesarCreditoReferido en app/api/stripe/webhook/route.ts — si eso
      // cambia allá, hay que cambiarlo aquí también.
      const TOPE_ANUAL_CORE_CENTAVOS = 17_500; // $175/año
      const TOPE_ANUAL_PRO_CENTAVOS = 50_000; // $500/año
      const topeAnual = yo.plan === "pro" || yo.plan === "proplus" ? TOPE_ANUAL_PRO_CENTAVOS : TOPE_ANUAL_CORE_CENTAVOS;
      const disponibleEsteAño = Math.max(0, topeAnual - acumuladoEsteAño);

      const link = `https://www.victorcfo.com/registro?ref=${ownerId}`;
      const numReferidosPremiados = (creditos ?? []).length;

      const partes: string[] = [];
      partes.push(`Link personal de referido: ${link}`);
      partes.push(
        numReferidosPremiados === 0
          ? "Todavía no tiene ningún referido que haya empezado a pagar de verdad, así que no ha generado crédito."
          : `${numReferidosPremiados} referido(s) ya generaron crédito (pagaron su primera factura real). Total acumulado histórico: $${(totalHistorico / 100).toFixed(2)}.`
      );
      partes.push(
        `Este año calendario lleva $${(acumuladoEsteAño / 100).toFixed(2)} acumulado, de un tope de $${(topeAnual / 100).toFixed(2)} (según su plan actual, ${yo.plan}). Le queda disponible $${(disponibleEsteAño / 100).toFixed(2)} en lo que resta del año.`
      );
      partes.push(
        yo.referred_by
          ? "Este usuario SÍ fue referido por otra persona al registrarse."
          : "Este usuario no fue referido por nadie — entró por su cuenta."
      );

      return {
        ok: true,
        message:
          `Confirmado en vivo sobre el programa de referidos (Victor-a-Victor):\n${partes.map((p) => `- ${p}`).join("\n")}\n\n` +
          `Usa estos datos tal cual para contestar — no inventes montos ni digas que no tienes forma de verlo.`,
      };
    }

    case "calcular_impuestos_estimados": {
      // 8 oct 2026 (pedido de Joel: "que VICTOR calcule cuánto apartar para
      // el IRS y Hacienda"). Reusa EXACTAMENTE el mismo cálculo de la
      // tarjeta "Impuestos" del Inicio (lib/impuestos-estimados*.ts) para
      // que lo que dice VICTOR nunca difiera de lo que ve el usuario.
      const nombre = typeof input.entidad_nombre === "string" ? input.entidad_nombre.trim() : "";
      let entityId: string | null = null;
      let etiquetaAmbito = "Personal";
      if (nombre) {
        // 9 oct 2026: el estimado por entidad se apagó (Joel: las estimadas
        // normalmente se pagan por la persona, no por la entidad; falta
        // confirmar con el contable). Solo se calcula lo personal.
        return {
          ok: false,
          message:
            "El estimado de impuestos por negocio no está disponible todavía: las contribuciones estimadas normalmente se pagan a nivel personal " +
            "del dueño (o de la corporación según su tipo) y hay que confirmarlo con su contador. Dile eso en una frase y, si quiere, " +
            "ofrécele el estimado personal (llama la herramienta sin entidad_nombre).",
        };
      }

      const est = await obtenerEstimadoImpuestos(supabase, ownerId, entityId, fechaHoyPR());
      if (!est) {
        return {
          ok: false,
          message:
            "No se pudo calcular el estimado de impuestos en este momento (puede que las tablas de tramos todavía no estén cargadas). " +
            "Dile al usuario que lo intente más tarde o que lo vea en la tarjeta 'Impuestos' del Inicio.",
        };
      }
      const r = est.resultado;
      const p = est.perfil;
      const $ = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
      const partes: string[] = [];
      partes.push(
        `Ámbito: ${etiquetaAmbito}. Perfil usado: ${p.tipo === "cuenta_propia" ? "cuenta propia" : p.tipo === "corporacion" ? "corporación" : "empleado"}, ` +
          `reside en ${p.residencia === "pr" ? "Puerto Rico" : "EE.UU. continental"}` +
          (est.perfilGuardado ? "." : " (valores por defecto: el usuario todavía no ha ajustado sus datos en la tarjeta Impuestos del Inicio — avísale que puede afinarlo ahí).")
      );
      partes.push(`Ingresos del año a la fecha: ${$(est.ingresosYTD)}. Proyección a fin de año: ${$(r.ingresoBrutoProyectado)} brutos, ${$(r.netoProyectado)} netos.`);
      if (r.tasaApartado > 0) {
        partes.push(
          `Debe apartar aprox. ${Math.round(r.tasaApartado * 1000) / 10}% de cada ingreso. De lo que entró este mes: ${$(r.apartadoMes)}. ` +
            `Debería tener apartado a hoy: ${$(r.apartadoYTD)}.`
        );
      }
      partes.push(
        `Impuesto total estimado del año: ${$(r.totalImpuesto)} — al IRS ${$(r.totalIRS)}` +
          (r.seTax > 0 ? ` (self-employment 15.3%: ${$(r.seTax)}${r.impuestoFederal > 0 ? `; federal: ${$(r.impuestoFederal)}` : ""})` : "") +
          `, a Hacienda de PR ${$(r.totalHacienda)}.`
      );
      if (r.pagadoYTD > 0) partes.push(`Ya pagado/retenido (dato que escribió el usuario): ${$(r.pagadoYTD)}.`);
      partes.push(
        r.balance < 0
          ? `Reintegro estimado: ${$(Math.abs(r.balance))}.`
          : `Balance estimado a pagar: ${$(r.balance)}.`
      );
      if (r.calendario.length > 0) {
        partes.push(
          "Calendario de estimadas (cada una = 1/4 del impuesto proyectado): " +
            r.calendario
              .map(
                (c) =>
                  `${c.etiqueta} → ${$(c.total)} (IRS ${$(c.irs)}, Hacienda ${$(c.hacienda)}) [${c.estado}${c.pendiente > 0 && c.estado !== "futura" ? `, falta ${$(c.pendiente)}` : ""}]`
              )
              .join("; ") +
            `.${r.atrasado > 0 ? ` Atrasado: ${$(r.atrasado)} (cuotas vencidas; puede haber recargos).` : ""} ` +
            `La diferencia final se salda con la planilla (${r.fechaPlanilla}): se paga el balance o se recibe el reintegro.`
        );
      }
      if (r.proyeccionTemprana) partes.push("Llevan pocos días del año con datos: la proyección es poco confiable todavía.");
      return {
        ok: true,
        message:
          `Estimado de impuestos (tramos federal ${est.anioDatosFederal} / PR ${est.anioDatosPR}):\n${partes.map((x) => `- ${x}`).join("\n")}\n\n` +
          `Supuestos: ${r.supuestos.join(" ")} No incluye exenciones/deducciones personales de PR, créditos, CBA/AMT ni impuesto estatal. ` +
          `Usa estos números tal cual — no los recalcules ni inventes otros — y recuérdale que es un estimado, no asesoría fiscal: que lo confirme con su contador.`,
      };
    }

    case "verificar_uso_ia": {
      // 5 sept 2026 — Joel vio una conversación real donde un usuario le
      // preguntó a VICTOR cuántos "tokens" le quedaban y VICTOR no tenía
      // forma de verlo ni de explicar cómo funciona el sistema — pidió
      // explícitamente que se le diera esta visibilidad, igual que ya se
      // hizo con cuentas conectadas y el programa de referidos. Reusa
      // exactamente el mismo cálculo (mismas tablas, mismo ritmo-parejo)
      // que app/api/victor/route.ts usa para decidir si el turno se
      // bloquea — si eso cambia allá, hay que cambiarlo aquí también.
      const { data: yo, error: errorYo } = await supabase
        .from("users")
        .select("plan, email, ciclo_inicio, ciclo_fin, billed_by_firma_id, prueba_hasta")
        .eq("id", ownerId)
        .maybeSingle();
      if (errorYo || !yo) {
        return { ok: false, message: "No se pudo verificar el uso de IA en este momento." };
      }

      // Gasto de HOY en centavos reales (9 sept 2026, pedido de Joel de
      // viaje: "vamos a verificar cuanto Victor ha gastado hoy desde que
      // me levante" — no sabía cuánto llevaba ayer para restar a mano del
      // total del ciclo). uso_ia_log guarda costo_centavos YA calculado por
      // turno (costoEnCentavos() en app/api/victor/route.ts, vía la RPC
      // registrar_uso_ia_detalle) — sumar esa columna es más simple y
      // siempre correcto que recalcular desde tokens, porque no depende de
      // qué modelo se usó ese turno. "Hoy" es medianoche en hora de Puerto
      // Rico, no UTC (mismo criterio que fechaHoyPR() en todo el resto de
      // la app).
      const inicioHoyPR = `${fechaHoyPR()}T00:00:00-04:00`;
      const { data: logHoy } = await supabase
        .from("uso_ia_log")
        .select("costo_centavos")
        .eq("owner_id", ownerId)
        .gte("creado_en", inicioHoyPR);
      const gastoHoyCentavos = (logHoy ?? []).reduce((sum, fila) => sum + Number(fila.costo_centavos ?? 0), 0);

      if (esFounder(yo.email)) {
        // El founder SÍ puede hablar en dólares reales (es el dueño del
        // negocio revisando costo operativo, no un cliente al que se le
        // vende un plan de microtokens) — la regla de "nunca menciones
        // dinero" de más abajo es específicamente para el usuario cliente.
        const gastoHoyDolares = (gastoHoyCentavos / 100).toFixed(2);
        return {
          ok: true,
          message:
            `Este usuario es el founder de VICTOR CFO — no tiene tope de gasto de IA aplicado (uso libre para ` +
            `poder probar la app). Gasto REAL de IA de hoy (desde medianoche, hora de Puerto Rico): $${gastoHoyDolares}. ` +
            `Contéstale este número en dólares tal cual — para él sí aplica hablar de costo real, es el dueño ` +
            `revisando gasto operativo, no un cliente. No hace falta explicarle el límite de microtokens que no le ` +
            `aplica a él, salvo que pregunte específicamente cómo funciona el sistema para los demás usuarios.`,
        };
      }

      // OJO: este cálculo tiene que ser un espejo EXACTO del gate real en
      // app/api/victor/route.ts (ritmo-parejo + umbral de 85% para "aviso"
      // + PRESUPUESTO_MINIMO_CENTAVOS) — si los dos divergen, VICTOR le
      // podría decir a alguien que está bien cuando en realidad ya está en
      // "aviso" o "restringido_hora", o viceversa. Si ese archivo cambia
      // estos números, hay que actualizarlos aquí también.
      const PRESUPUESTO_MINIMO_CENTAVOS = 100;
      const cicloClave = claveCicloUso(yo);
      const { diaDelPeriodo, diasEnElPeriodo } = progresoCicloUso(yo);
      const planActual = yo.plan ?? "core";
      const limiteMensual = limiteMensualIaCentavos(planActual, yo.billed_by_firma_id, yo.prueba_hasta);

      const [{ data: usoCiclo }, { data: creditosCiclo }] = await Promise.all([
        supabase.from("uso_ia_mensual").select("costo_centavos").eq("owner_id", ownerId).eq("ciclo_clave", cicloClave).maybeSingle(),
        supabase.from("creditos_ia_ciclo").select("credito_centavos").eq("owner_id", ownerId).eq("ciclo_clave", cicloClave).maybeSingle(),
      ]);

      const costoCicloHastaAhora = Number(usoCiclo?.costo_centavos ?? 0);
      const creditosCicloCentavos = Number(creditosCiclo?.credito_centavos ?? 0);
      const presupuestoHastaHoy =
        Math.max((limiteMensual * diaDelPeriodo) / diasEnElPeriodo, PRESUPUESTO_MINIMO_CENTAVOS) + creditosCicloCentavos;
      const presupuestoTotalCiclo = limiteMensual + creditosCicloCentavos;
      const disponibleHoy = Math.max(0, presupuestoHastaHoy - costoCicloHastaAhora);
      const pctUsadoDelCiclo = presupuestoTotalCiclo > 0 ? Math.round((costoCicloHastaAhora / presupuestoTotalCiclo) * 100) : 0;
      const diasRestantes = Math.max(0, diasEnElPeriodo - diaDelPeriodo);
      const nombrePlan = planActual === "pro" ? "Pro" : "Core";

      let estado: "normal" | "aviso" | "restringido_hora" = "normal";
      if (costoCicloHastaAhora >= presupuestoHastaHoy) estado = "restringido_hora";
      else if (costoCicloHastaAhora >= presupuestoHastaHoy * 0.85) estado = "aviso";

      // 8 sept 2026 — Joel pidió invertir el enfoque: de cara al usuario
      // NUNCA se menciona dinero/costo real ni "presupuesto en dólares" —
      // todo se habla en "microtokens" (unidad propia de VICTOR, ver
      // lib/limites-ia.ts). El cálculo real sigue siendo en centavos por
      // debajo (nada de esto cambia el enforcement, solo la presentación).
      const presupuestoTotalMicrotokens = centavosAMicrotokens(presupuestoTotalCiclo);
      const limiteMensualMicrotokens = centavosAMicrotokens(limiteMensual);
      const creditosCicloMicrotokens = centavosAMicrotokens(creditosCicloCentavos);
      const usadoMicrotokens = centavosAMicrotokens(costoCicloHastaAhora);
      const disponibleMicrotokens = centavosAMicrotokens(disponibleHoy);
      const gastoHoyMicrotokens = centavosAMicrotokens(gastoHoyCentavos);
      const fmt = (n: number) => n.toLocaleString("en-US");

      const partes: string[] = [];
      partes.push(`Plan actual: ${nombrePlan}.`);
      partes.push(
        `Presupuesto de microtokens de todo este ciclo: ${fmt(limiteMensualMicrotokens)} microtokens` +
          (creditosCicloCentavos > 0
            ? ` + ${fmt(creditosCicloMicrotokens)} microtokens en créditos extra comprados = ${fmt(presupuestoTotalMicrotokens)} microtokens total.`
            : ".")
      );
      partes.push(
        `Lleva usados ${fmt(usadoMicrotokens)} microtokens en lo que va de este ciclo (${pctUsadoDelCiclo}% del total del ciclo).`
      );
      partes.push(
        `Le quedan disponibles AHORA MISMO ${fmt(disponibleMicrotokens)} microtokens — este número ya tiene en cuenta que el presupuesto se reparte a ritmo parejo durante el ciclo (no todo se libera desde el día 1), así que puede ser menor que el total del ciclo si aún faltan días por correr.`
      );
      partes.push(
        `Va en el día ${diaDelPeriodo} de ${diasEnElPeriodo} de este ciclo de facturación — le quedan ${diasRestantes} día(s) antes de que se renueve y el presupuesto de microtokens vuelva a empezar.`
      );
      partes.push(
        `Hoy específicamente (desde medianoche, hora de Puerto Rico) lleva usados ${fmt(gastoHoyMicrotokens)} microtokens.`
      );
      partes.push(
        estado === "normal"
          ? "Estado actual: normal, sin restricción."
          : estado === "aviso"
            ? "Estado actual: aviso — ya pasó el 85% de lo que le toca usado hasta hoy, pero todavía puede seguir hablando sin límite de mensajes."
            : "Estado actual: restringido — ya llegó o pasó su presupuesto de microtokens de hoy, así que está limitado a 1 mensaje por hora hasta que se renueve el ciclo (o hasta que pase una hora desde su último mensaje)."
      );

      return {
        ok: true,
        message:
          `Confirmado en vivo sobre el uso de IA de este usuario:\n${partes.map((p) => `- ${p}`).join("\n")}\n\n` +
          `Usa estos números tal cual para contestar — no inventes cifras. IMPORTANTE: sé transparente SIEMPRE, no ` +
          `solo si pregunta explícitamente "cómo funciona" — aunque solo haya preguntado cuánto le queda, ` +
          `explícale también brevemente cómo funciona el sistema en la misma respuesta (en tus propias palabras, ` +
          `sin sonar a copia-pega): se mide en "microtokens", un presupuesto por ciclo de facturación (el mismo ` +
          `ciclo mensual que se le cobra el plan), repartido a ritmo parejo durante el ciclo para que no se le ` +
          `acabe todo de golpe al principio. REGLA DURA: NUNCA menciones dinero, dólares, "$", "costo real", ` +
          `"cuánto cuesta" ni ningún equivalente monetario — para el usuario esto es un presupuesto de microtokens, ` +
          `punto, igual que un plan de datos o minutos; no es información que exista en dólares de cara a él. Si lo ` +
          `agota, VICTOR nunca lo deja sin poder hablar del todo — sigue funcionando pero limitado a 1 mensaje por ` +
          `hora hasta que se renueve el ciclo. Puede subir de plan o comprar más microtokens desde Configuración ` +
          `si necesita más antes de eso (esa compra sí se paga en dólares, como cualquier cargo — pero eso lo ` +
          `maneja la pantalla de Stripe, no es algo que tú tengas que explicar en números).`,
      };
    }

    case "revisar_documentos_por_vencer": {
      // Fix (19 sept 2026, bug real reportado por Joel): el tope estaba en
      // 120 días, así que aunque VICTOR pidiera una ventana más ancha (ej.
      // 400 días) para buscar un documento con vencimiento a más de un año
      // (marbete de motora, vence 8/31/2027), el tope lo cortaba en
      // silencio y el documento JAMÁS podía aparecer sin importar qué
      // ventana se pasara. Subido a 400 para cubrir documentos con
      // renovación anual o multianual.
      const diasVentana = Number.isFinite(Number(input.dias)) && Number(input.dias) > 0
        ? Math.min(Number(input.dias), 400)
        : 30;
      // fechaHoyPR()/diasHastaPR() en vez de new Date() crudo — ver la nota
      // grande junto a diasHastaPR() en lib/hora-pr.ts: comparar un
      // INSTANTE real (new Date()) contra fechas de calendario hacía que,
      // pasada cierta hora de la tarde/noche en Puerto Rico, un documento
      // que vence MAÑANA se reportara como que vence HOY (bug real, 30
      // agosto 2026, reportado por Joel).
      const hoyStr = fechaHoyPR();
      const limite = new Date(new Date(`${hoyStr}T00:00:00Z`).getTime() + diasVentana * 24 * 60 * 60 * 1000)
        .toISOString()
        .slice(0, 10);

      const { data: docs, error } = await supabase
        .from("documents")
        .select("nombre, fecha_vencimiento")
        .eq("owner_id", ownerId)
        .eq("estado", "activo")
        .not("fecha_vencimiento", "is", null)
        .lte("fecha_vencimiento", limite)
        .order("fecha_vencimiento", { ascending: true });

      if (error) return { ok: false, message: `No se pudo revisar los documentos de Documentos: ${error.message}` };
      if (!docs || docs.length === 0) {
        return { ok: true, message: `No hay documentos venciendo en los próximos ${diasVentana} días.` };
      }

      const lista = docs
        .map((d) => {
          const dias = diasHastaPR(d.fecha_vencimiento as string);
          const cuando =
            dias < 0
              ? `venció hace ${Math.abs(dias)} día(s)`
              : dias === 0
                ? "vence hoy"
                : `vence en ${dias} día(s) (${d.fecha_vencimiento})`;
          return `"${d.nombre}" ${cuando}`;
        })
        .join("; ");

      return { ok: true, message: `Documentos por vencer o vencidos: ${lista}.` };
    }

    case "actualizar_documento": {
      const nombreBuscado = String(input.nombre_documento ?? "").trim();
      if (!nombreBuscado) return { ok: false, message: "Falta el nombre del documento a actualizar." };

      const nuevaFecha = input.nueva_fecha_vencimiento ? String(input.nueva_fecha_vencimiento).trim() : null;
      const nuevoNombre = input.nuevo_nombre ? String(input.nuevo_nombre).trim() : null;
      const textoEntidad = typeof input.nueva_entidad === "string" ? input.nueva_entidad.trim() : "";
      if (!nuevaFecha && !nuevoNombre && !textoEntidad) {
        return { ok: false, message: "No hay nada que actualizar — falta la nueva fecha, el nuevo nombre o a quién pertenece." };
      }
      let nuevaEntidad: { entityId: string | null; nombre: string } | null = null;
      if (textoEntidad) {
        const ent = await resolverEntidadDocumento(supabase, ownerId, textoEntidad);
        if (!ent.ok) return { ok: false, message: ent.message };
        nuevaEntidad = { entityId: ent.entityId, nombre: ent.nombre };
      }

      const { data: candidatos, error: buscarError } = await supabase
        .from("documents")
        .select("id, nombre, fecha_vencimiento")
        .eq("owner_id", ownerId)
        .eq("estado", "activo")
        .ilike("nombre", `%${nombreBuscado}%`);

      if (buscarError) return { ok: false, message: `No se pudo buscar el documento: ${buscarError.message}` };
      if (!candidatos || candidatos.length === 0) {
        return { ok: false, message: `No encontré ningún documento parecido a "${nombreBuscado}" en Documentos.` };
      }
      if (candidatos.length > 1) {
        return {
          ok: false,
          message: `Hay varios documentos parecidos a "${nombreBuscado}" (${candidatos.map((d) => d.nombre).join(", ")}). Pídele al usuario que aclare cuál.`,
        };
      }

      const doc = candidatos[0];
      const cambioFecha = nuevaFecha !== null && nuevaFecha !== doc.fecha_vencimiento;

      const cambios: Record<string, unknown> = {};
      if (nuevoNombre) cambios.nombre = nuevoNombre;
      if (nuevaFecha) cambios.fecha_vencimiento = nuevaFecha;
      if (nuevaEntidad) cambios.entity_id = nuevaEntidad.entityId;
      // Igual que en el formulario de editar: si cambió la fecha, resetea
      // las 3 banderas de alerta para que el ciclo 90/30/7 arranque de
      // cero con la nueva fecha — si no, un documento que ya había avisado
      // antes de renovarse se queda silenciado para siempre.
      if (cambioFecha) {
        cambios.alerta_90 = false;
        cambios.alerta_30 = false;
        cambios.alerta_7 = false;
      }

      const { error: updateError } = await supabase.from("documents").update(cambios).eq("id", doc.id);
      if (updateError) return { ok: false, message: `No se pudo actualizar el documento: ${updateError.message}` };

      return {
        ok: true,
        message: `Actualicé "${nuevoNombre ?? doc.nombre}"${nuevaFecha ? ` — nueva fecha de vencimiento: ${nuevaFecha}` : ""}${nuevaEntidad ? ` — ahora está en Documentos de ${nuevaEntidad.nombre}` : ""}.`,
      };
    }

    case "eliminar_documento": {
      const nombreBuscado = String(input.nombre_documento ?? "").trim();
      if (!nombreBuscado) return { ok: false, message: "Falta el nombre del documento a eliminar." };

      const { data: candidatos, error: buscarError } = await supabase
        .from("documents")
        .select("id, nombre")
        .eq("owner_id", ownerId)
        .eq("estado", "activo")
        .ilike("nombre", `%${nombreBuscado}%`);

      if (buscarError) return { ok: false, message: `No se pudo buscar el documento: ${buscarError.message}` };
      if (!candidatos || candidatos.length === 0) {
        return { ok: false, message: `No encontré ningún documento parecido a "${nombreBuscado}" en Documentos.` };
      }
      if (candidatos.length > 1) {
        return {
          ok: false,
          message: `Hay varios documentos parecidos a "${nombreBuscado}" (${candidatos.map((d) => d.nombre).join(", ")}). Pídele al usuario que aclare cuál.`,
        };
      }

      const doc = candidatos[0];
      const { error: deleteError } = await supabase.from("documents").delete().eq("id", doc.id);
      if (deleteError) return { ok: false, message: `No se pudo eliminar el documento: ${deleteError.message}` };

      return { ok: true, message: `Eliminé "${doc.nombre}" de Documentos.` };
    }

    case "crear_cita": {
      const titulo = String(input.titulo ?? "").trim();
      const fecha = String(input.fecha ?? "").trim();
      if (!titulo || !fecha) return { ok: false, message: "Faltan datos válidos (título y fecha) para anotar la cita." };

      const hora = typeof input.hora === "string" && input.hora.trim() ? input.hora.trim() : null;
      const costoEstimado = Number.isFinite(Number(input.costo_estimado)) ? Number(input.costo_estimado) : null;
      const notas = typeof input.notas === "string" && input.notas.trim() ? input.notas.trim() : null;
      const ent = await resolverEntidadDocumento(supabase, ownerId, typeof input.entidad === "string" ? input.entidad : "");
      if (!ent.ok) return { ok: false, message: ent.message };

      const { error } = await supabase.from("citas").insert({
        owner_id: ownerId,
        titulo,
        fecha,
        hora,
        costo_estimado: costoEstimado,
        notas,
        entity_id: ent.entityId,
      });

      if (error) return { ok: false, message: `No se pudo guardar la cita: ${error.message}` };
      return {
        ok: true,
        message:
          `Cita "${titulo}" guardada para ${fecha}${hora ? ` a las ${hora}` : ""}` +
          `${costoEstimado !== null ? `, costo estimado $${costoEstimado}` : ""}. ` +
          `Se le avisará al usuario un día antes y el mismo día.`,
      };
    }

    case "revisar_citas_proximas": {
      const diasVentana = Number.isFinite(Number(input.dias)) && Number(input.dias) > 0
        ? Math.min(Number(input.dias), 90)
        : 14;
      // fechaHoyPR() en vez de new Date().toISOString() crudo — ver la nota
      // grande junto a diasHastaPR() en lib/hora-pr.ts. Bug real más grave
      // aquí que en documentos: hoyISO calculado con new Date() crudo (hora
      // UTC del servidor) podía adelantarse al día siguiente todavía de
      // noche en Puerto Rico, y el filtro .gte("fecha", hoyISO) EXCLUÍA por
      // completo una cita de HOY mismo (en hora de PR) de "citas próximas"
      // — no solo se veía mal etiquetada, directamente desaparecía.
      const hoyStr = fechaHoyPR();
      const limite = new Date(new Date(`${hoyStr}T00:00:00Z`).getTime() + diasVentana * 24 * 60 * 60 * 1000)
        .toISOString()
        .slice(0, 10);

      const { data: citasProximas, error } = await supabase
        .from("citas")
        .select("id, titulo, fecha, hora, costo_estimado, notas")
        .eq("owner_id", ownerId)
        .eq("hecha", false)
        .gte("fecha", hoyStr)
        .lte("fecha", limite)
        .order("fecha", { ascending: true });

      if (error) return { ok: false, message: `No se pudo revisar las citas: ${error.message}` };
      if (!citasProximas || citasProximas.length === 0) {
        return { ok: true, message: `No hay citas pendientes en los próximos ${diasVentana} días.` };
      }

      // Historial acumulado (0080) — para que VICTOR "recuerde" notas de
      // seguimiento (diagnóstico, acuerdos) sin que el usuario tenga que
      // repetirlas cada vez que pregunta por sus próximas citas.
      const citaIds = citasProximas.map((c) => c.id);
      const { data: notasHistorial } = await supabase
        .from("cita_notas")
        .select("cita_id, nota, created_at")
        .in("cita_id", citaIds)
        .order("created_at", { ascending: true });

      const notasPorCita = new Map<string, string[]>();
      for (const n of notasHistorial ?? []) {
        const lista = notasPorCita.get(n.cita_id as string) ?? [];
        lista.push(n.nota as string);
        notasPorCita.set(n.cita_id as string, lista);
      }

      const lista = citasProximas
        .map((c) => {
          const dias = diasHastaPR(c.fecha as string);
          const cuando = dias === 0 ? "hoy" : dias === 1 ? "mañana" : `en ${dias} días (${c.fecha})`;
          const todasLasNotas = [c.notas as string | null, ...(notasPorCita.get(c.id as string) ?? [])].filter(Boolean);
          return (
            `"${c.titulo}" ${cuando}${c.hora ? ` a las ${c.hora}` : ""}` +
            `${c.costo_estimado !== null ? ` (costo estimado $${c.costo_estimado})` : ""}` +
            `${todasLasNotas.length > 0 ? ` [historial de notas: ${todasLasNotas.join(" | ")}]` : ""}`
          );
        })
        .join("; ");

      return { ok: true, message: `Citas próximas: ${lista}.` };
    }

    case "actualizar_cita": {
      const tituloBuscado = String(input.titulo_cita ?? "").trim();
      if (!tituloBuscado) return { ok: false, message: "Falta el título de la cita a actualizar." };

      const nuevaFecha = input.nueva_fecha ? String(input.nueva_fecha).trim() : null;
      const nuevaHora = input.nueva_hora ? String(input.nueva_hora).trim() : null;
      const nuevoCosto = Number.isFinite(Number(input.nuevo_costo_estimado)) ? Number(input.nuevo_costo_estimado) : null;
      const nuevoTitulo = input.nuevo_titulo ? String(input.nuevo_titulo).trim() : null;
      const marcarHecha = typeof input.marcar_hecha === "boolean" ? input.marcar_hecha : null;
      const nuevaNota = typeof input.nueva_nota === "string" && input.nueva_nota.trim() ? input.nueva_nota.trim() : null;

      if (!nuevaFecha && !nuevaHora && nuevoCosto === null && !nuevoTitulo && marcarHecha === null && !nuevaNota) {
        return { ok: false, message: "No hay ningún cambio que hacer en la cita." };
      }

      const { data: candidatos, error: buscarError } = await supabase
        .from("citas")
        .select("id, titulo, fecha, hora")
        .eq("owner_id", ownerId)
        .eq("hecha", false)
        .ilike("titulo", `%${tituloBuscado}%`);

      if (buscarError) return { ok: false, message: `No se pudo buscar la cita: ${buscarError.message}` };
      if (!candidatos || candidatos.length === 0) {
        return { ok: false, message: `No encontré ninguna cita pendiente parecida a "${tituloBuscado}".` };
      }
      if (candidatos.length > 1) {
        return {
          ok: false,
          message: `Hay varias citas parecidas a "${tituloBuscado}" (${candidatos.map((c) => c.titulo).join(", ")}). Pídele al usuario que aclare cuál.`,
        };
      }

      const cita = candidatos[0];
      const cambioFechaUOra = (nuevaFecha !== null && nuevaFecha !== cita.fecha) || (nuevaHora !== null && nuevaHora !== cita.hora);

      const cambios: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (nuevoTitulo) cambios.titulo = nuevoTitulo;
      if (nuevaFecha) cambios.fecha = nuevaFecha;
      if (nuevaHora) cambios.hora = nuevaHora;
      if (nuevoCosto !== null) cambios.costo_estimado = nuevoCosto;
      if (marcarHecha !== null) cambios.hecha = marcarHecha;
      // Si cambió fecha u hora, los avisos arrancan de cero — igual que
      // el reset de alerta_90/30/7 en actualizar_documento.
      if (cambioFechaUOra) {
        cambios.recordatorio_1dia = false;
        cambios.recordatorio_mismodia = false;
      }

      const { error: updateError } = await supabase.from("citas").update(cambios).eq("id", cita.id);
      if (updateError) return { ok: false, message: `No se pudo actualizar la cita: ${updateError.message}` };

      // Historial acumulado (0080) — nunca sobreescribe citas.notas, siempre
      // añade una fila nueva a cita_notas. Ver comentario grande en la
      // migración sobre por qué esto vive separado del campo notas original.
      let notaFallo = false;
      if (nuevaNota) {
        const { error: notaError } = await supabase.from("cita_notas").insert({ cita_id: cita.id, nota: nuevaNota });
        notaFallo = !!notaError;
      }

      return {
        ok: true,
        message:
          `Actualicé "${nuevoTitulo ?? cita.titulo}"${nuevaFecha ? ` — nueva fecha: ${nuevaFecha}` : ""}${nuevaHora ? ` a las ${nuevaHora}` : ""}${marcarHecha ? " — marcada como hecha" : ""}` +
          `${nuevaNota ? (notaFallo ? " (no se pudo guardar la nota nueva)" : " — nota añadida al historial") : ""}.`,
      };
    }

    case "historial_notas_cita": {
      const busqueda = String(input.titulo_o_contacto ?? "").trim();
      if (!busqueda) return { ok: false, message: "Falta qué cita o contacto buscar." };

      const { data: citasEncontradas, error: buscarError } = await supabase
        .from("citas")
        .select("id, titulo, fecha, hora, notas, hecha")
        .eq("owner_id", ownerId)
        .ilike("titulo", `%${busqueda}%`)
        .order("fecha", { ascending: false })
        .limit(10);

      if (buscarError) return { ok: false, message: `No se pudo buscar el historial: ${buscarError.message}` };
      if (!citasEncontradas || citasEncontradas.length === 0) {
        return { ok: true, message: `No encontré ninguna cita (pasada o futura) parecida a "${busqueda}".` };
      }

      const citaIds = citasEncontradas.map((c) => c.id);
      const { data: notasHistorial } = await supabase
        .from("cita_notas")
        .select("cita_id, nota, created_at")
        .in("cita_id", citaIds)
        .order("created_at", { ascending: true });

      const notasPorCita = new Map<string, string[]>();
      for (const n of notasHistorial ?? []) {
        const lista = notasPorCita.get(n.cita_id as string) ?? [];
        lista.push(n.nota as string);
        notasPorCita.set(n.cita_id as string, lista);
      }

      const lista = citasEncontradas
        .map((c) => {
          const todasLasNotas = [c.notas as string | null, ...(notasPorCita.get(c.id as string) ?? [])].filter(Boolean);
          return (
            `"${c.titulo}" (${c.fecha}${c.hora ? ` ${c.hora}` : ""}, ${c.hecha ? "hecha" : "pendiente"})` +
            `${todasLasNotas.length > 0 ? ` — notas: ${todasLasNotas.join(" | ")}` : " — sin notas guardadas"}`
          );
        })
        .join("; ");

      return { ok: true, message: `Historial encontrado: ${lista}.` };
    }

    case "eliminar_cita": {
      const tituloBuscado = String(input.titulo_cita ?? "").trim();
      if (!tituloBuscado) return { ok: false, message: "Falta el título de la cita a eliminar." };

      const { data: candidatos, error: buscarError } = await supabase
        .from("citas")
        .select("id, titulo")
        .eq("owner_id", ownerId)
        .ilike("titulo", `%${tituloBuscado}%`);

      if (buscarError) return { ok: false, message: `No se pudo buscar la cita: ${buscarError.message}` };
      if (!candidatos || candidatos.length === 0) {
        return { ok: false, message: `No encontré ninguna cita parecida a "${tituloBuscado}".` };
      }
      if (candidatos.length > 1) {
        return {
          ok: false,
          message: `Hay varias citas parecidas a "${tituloBuscado}" (${candidatos.map((c) => c.titulo).join(", ")}). Pídele al usuario que aclare cuál.`,
        };
      }

      const cita = candidatos[0];
      const { error: deleteError } = await supabase.from("citas").delete().eq("id", cita.id);
      if (deleteError) return { ok: false, message: `No se pudo eliminar la cita: ${deleteError.message}` };

      return { ok: true, message: `Eliminé "${cita.titulo}" de las citas.` };
    }

    case "crear_cuenta_manual": {
      const nombre = String(input.nombre ?? "").trim();
      const tipo = String(input.tipo ?? "").trim();
      const tiposValidos = ["depository", "credit", "loan", "investment"];
      if (!nombre || !tiposValidos.includes(tipo)) {
        return { ok: false, message: `Faltan datos válidos — nombre y tipo (uno de: ${tiposValidos.join(", ")}) para crear la cuenta.` };
      }
      const saldoInicial = Number.isFinite(Number(input.saldo_inicial)) ? Number(input.saldo_inicial) : 0;
      const esNegocio = input.es_negocio === true;

      // 8 sept 2026 — manual_accounts ya tiene entity_id real (migración
      // 0075). Si es de negocio, se resuelve la entidad igual que en
      // crear_cliente/crear_factura: si el owner solo tiene una entidad
      // activa se usa esa sola, si tiene varias hace falta entidad_nombre
      // (y si no vino, la cuenta queda creada igual pero sin entidad — el
      // usuario la asigna después desde /dashboard/cuentas).
      let entityId: string | null = null;
      if (esNegocio) {
        const { data: entidades } = await supabase.from("business_entities").select("id, name").eq("owner_id", ownerId).eq("active", true);
        const nombrePista = typeof input.entidad_nombre === "string" ? input.entidad_nombre.trim() : "";
        if (entidades && entidades.length === 1) {
          entityId = entidades[0].id;
        } else if (entidades && entidades.length > 1 && nombrePista) {
          const match = entidades.filter((e) => e.name.toLowerCase().includes(nombrePista.toLowerCase()));
          if (match.length === 1) entityId = match[0].id;
        }
      }

      const { error } = await supabase.from("manual_accounts").insert({
        owner_id: ownerId,
        name: nombre,
        type: tipo,
        current_balance: saldoInicial,
        es_negocio: esNegocio,
        entity_id: entityId,
      });

      if (error) return { ok: false, message: `No se pudo crear la cuenta: ${error.message}` };
      const aviso =
        esNegocio && !entityId
          ? ` Como el usuario tiene varias entidades y no dijo cuál, quedó sin asignar a ninguna — dile que la puede asignar desde el tab de esa entidad en Cuentas, o pregúntale a cuál entidad pertenece y créala de nuevo con entidad_nombre.`
          : "";
      return { ok: true, message: `Cuenta manual "${nombre}" creada en Cuentas con balance $${saldoInicial}.${aviso}` };
    }

    case "actualizar_saldo_cuenta_manual": {
      // Este tool no existía hasta ahora — VICTOR solo LEÍA manual_accounts
      // (para tener contexto de balance total, ver app/api/victor/route.ts)
      // pero nunca podía escribir en ella. Bug real reportado por Joel (29
      // agosto 2026): le dijo a VICTOR que ya había saldado la Apple Card,
      // VICTOR contestó que la había puesto en $0 — pero como no existía
      // ninguna herramienta para eso, esa "acción" fue inventada de
      // principio a fin. Este case cierra el hueco de verdad.
      const nombreBuscado = String(input.nombre_cuenta ?? "").trim();
      const nuevoSaldo = Number(input.nuevo_saldo);
      if (!nombreBuscado || !Number.isFinite(nuevoSaldo)) {
        return { ok: false, message: "Faltan datos válidos (nombre de la cuenta y nuevo saldo) para actualizar el balance." };
      }

      const { data: candidatos, error: buscarError } = await supabase
        .from("manual_accounts")
        .select("id, name, current_balance")
        .eq("owner_id", ownerId)
        .ilike("name", `%${nombreBuscado}%`);

      if (buscarError) return { ok: false, message: `No se pudo buscar la cuenta: ${buscarError.message}` };
      if (!candidatos || candidatos.length === 0) {
        return {
          ok: false,
          message: `No encontré ninguna cuenta MANUAL parecida a "${nombreBuscado}". Si es una cuenta conectada por Plaid (banco), esa no se puede editar desde aquí — se actualiza sola cuando sincroniza. Dile eso al usuario en vez de asumir que ya quedó cambiada.`,
        };
      }
      if (candidatos.length > 1) {
        return {
          ok: false,
          message: `Hay varias cuentas manuales parecidas a "${nombreBuscado}" (${candidatos.map((c) => c.name).join(", ")}). Pídele al usuario que aclare cuál.`,
        };
      }

      const cuenta = candidatos[0];
      const { error: updateError } = await supabase
        .from("manual_accounts")
        .update({ current_balance: nuevoSaldo, balance_actualizado_en: new Date().toISOString() })
        .eq("id", cuenta.id);

      if (updateError) return { ok: false, message: `No se pudo actualizar el balance: ${updateError.message}` };

      return {
        ok: true,
        message: `Actualicé "${cuenta.name}" — balance anterior $${Number(cuenta.current_balance)}, nuevo balance $${nuevoSaldo}.`,
      };
    }

    case "eliminar_cuenta_manual": {
      const nombreBuscado = String(input.nombre_cuenta ?? "").trim();
      if (!nombreBuscado) return { ok: false, message: "Falta el nombre de la cuenta manual a eliminar." };

      const { data: candidatos, error: buscarError } = await supabase
        .from("manual_accounts")
        .select("id, name")
        .eq("owner_id", ownerId)
        .ilike("name", `%${nombreBuscado}%`);

      if (buscarError) return { ok: false, message: `No se pudo buscar la cuenta: ${buscarError.message}` };
      if (!candidatos || candidatos.length === 0) {
        return { ok: false, message: `No encontré ninguna cuenta MANUAL parecida a "${nombreBuscado}". Si es una cuenta de Plaid, esa se desconecta desde la pantalla de Cuentas, no por chat.` };
      }
      if (candidatos.length > 1) {
        return {
          ok: false,
          message: `Hay varias cuentas manuales parecidas a "${nombreBuscado}" (${candidatos.map((c) => c.name).join(", ")}). Pídele al usuario que aclare cuál.`,
        };
      }

      const cuenta = candidatos[0];
      // ON DELETE CASCADE en transactions.manual_account_id ya borra las
      // transacciones importadas de esta cuenta junto con ella (migración
      // 0013), igual que hace la ruta DELETE de /api/cuentas-manuales/[id].
      const { error: deleteError } = await supabase.from("manual_accounts").delete().eq("id", cuenta.id);
      if (deleteError) return { ok: false, message: `No se pudo eliminar la cuenta: ${deleteError.message}` };

      return { ok: true, message: `Eliminé la cuenta manual "${cuenta.name}" y sus transacciones importadas.` };
    }

    case "consultar_estados_cuenta_subidos": {
      // 6 sept 2026 — pedido de Joel: "necesito que Victor pueda leer esos
      // CSV/excel o PDF para que pueda analizar y ver balances y los
      // intereses de esas tarjetas". Los estados ya se guardan (migración
      // 0072) con metadata_extraida (APR/balance/mínimo/límite/período) para
      // PDFs, capturada en el mismo tool-call de Claude que ya extraía las
      // transacciones — no hace falta volver a mandarle el PDF a Claude
      // aquí. Para CSV (que no trae esos campos) se usa un respaldo: buscar
      // cargos de interés/mora entre las transacciones ya importadas de esa
      // cuenta. Mismo principio de siempre: VICTOR consulta datos ya
      // guardados en vivo, nunca re-procesa el documento original ni inventa
      // cifras.
      type FilaEstado = {
        id: string;
        origen: "csv" | "pdf";
        nombre_archivo: string | null;
        total_importadas: number;
        created_at: string;
        metadata_extraida: { apr?: string; balance_nuevo?: number; pago_minimo?: number; limite_credito?: number; periodo?: string } | null;
      };

      function formatearMetadata(m: FilaEstado["metadata_extraida"]): string | null {
        if (!m) return null;
        const partes: string[] = [];
        if (m.apr) partes.push(`APR ${m.apr}`);
        if (m.balance_nuevo != null) partes.push(`Balance $${Number(m.balance_nuevo).toFixed(2)}`);
        if (m.pago_minimo != null) partes.push(`Pago mínimo $${Number(m.pago_minimo).toFixed(2)}`);
        if (m.limite_credito != null) partes.push(`Límite $${Number(m.limite_credito).toFixed(2)}`);
        if (m.periodo) partes.push(`Período ${m.periodo}`);
        return partes.length > 0 ? partes.join(", ") : null;
      }

      async function resumenCargosInteres(columna: "plaid_account_id" | "manual_account_id", cuentaId: string): Promise<string | null> {
        const patrones = ["%INTEREST%", "%FINANCE CHARGE%", "%INTERES%", "%RECARGO%", "%MORA%"];
        const orFiltro = patrones.map((p) => `description_raw.ilike.${p}`).join(",");
        const { data: cargos } = await supabase
          .from("transactions")
          .select("fecha, description_raw, amount")
          .eq("owner_id", ownerId)
          .eq(columna, cuentaId)
          .or(orFiltro)
          .order("fecha", { ascending: false })
          .limit(12);
        if (!cargos || cargos.length === 0) return null;
        const total = cargos.reduce((acc: number, c: { amount: number | string }) => acc + Math.abs(Number(c.amount) || 0), 0);
        return `${cargos.length} cargo(s) de interés/mora encontrados en las transacciones importadas (últimos, no necesariamente el ciclo completo), total $${total.toFixed(2)}. Ejemplo más reciente: "${cargos[0].description_raw}" el ${cargos[0].fecha}.`;
      }

      const nombreBuscado = typeof input.nombre_cuenta === "string" ? input.nombre_cuenta.trim() : "";

      if (nombreBuscado) {
        const [{ data: candidatosPlaid }, { data: candidatosManual }] = await Promise.all([
          supabase.from("plaid_accounts").select("plaid_account_id, name, nickname").eq("owner_id", ownerId).or(`name.ilike.%${nombreBuscado}%,nickname.ilike.%${nombreBuscado}%`),
          supabase.from("manual_accounts").select("id, name").eq("owner_id", ownerId).ilike("name", `%${nombreBuscado}%`),
        ]);

        const opciones: { columna: "plaid_account_id" | "manual_account_id"; id: string; label: string }[] = [
          ...(candidatosPlaid ?? []).map((c: { plaid_account_id: string; name: string | null; nickname: string | null }) => ({
            columna: "plaid_account_id" as const,
            id: c.plaid_account_id,
            label: c.nickname || c.name || "Cuenta Plaid",
          })),
          ...(candidatosManual ?? []).map((c: { id: string; name: string | null }) => ({
            columna: "manual_account_id" as const,
            id: c.id,
            label: c.name || "Cuenta manual",
          })),
        ];

        if (opciones.length === 0) {
          return { ok: false, message: `No encontré ninguna cuenta parecida a "${nombreBuscado}". Verifica el nombre en Cuentas.` };
        }
        if (opciones.length > 1) {
          return {
            ok: false,
            message: `Hay varias cuentas parecidas a "${nombreBuscado}" (${opciones.map((o) => o.label).join(", ")}). Pídele al usuario que aclare cuál.`,
          };
        }

        const { columna, id, label } = opciones[0];
        const { data: estados, error: errorEstados } = await supabase
          .from("statement_uploads")
          .select("id, origen, nombre_archivo, total_importadas, created_at, metadata_extraida")
          .eq("owner_id", ownerId)
          .eq(columna, id)
          .order("created_at", { ascending: false })
          .limit(6);

        if (errorEstados) return { ok: false, message: `No se pudo consultar los estados subidos: ${errorEstados.message}` };
        if (!estados || estados.length === 0) {
          return {
            ok: true,
            message: `"${label}" no tiene ningún estado de cuenta (CSV/PDF) subido todavía. Sugiérele al usuario subir uno (idealmente en PDF) en Cuentas para poder analizar APR, balance y límite — sin eso no hay forma de saber esos datos, no los inventes.`,
          };
        }

        const filas = estados as FilaEstado[];
        const lineas = filas.map((e) => {
          const meta = formatearMetadata(e.metadata_extraida);
          const fecha = new Date(e.created_at).toLocaleDateString("es-PR");
          return `${fecha} · ${e.origen.toUpperCase()} "${e.nombre_archivo || "(sin nombre)"}" — ${e.total_importadas} transacción(es)${meta ? ` — ${meta}` : " — sin datos de tarjeta extraídos (solo transacciones)"}`;
        });

        const hayMetadata = filas.some((e) => formatearMetadata(e.metadata_extraida));
        let fallback: string | null = null;
        if (!hayMetadata) fallback = await resumenCargosInteres(columna, id);

        return {
          ok: true,
          message:
            `Estados subidos para "${label}" (${filas.length} más reciente(s)):\n${lineas.join("\n")}` +
            (fallback ? `\n\nComo ningún estado en PDF trajo APR/balance explícitos, este respaldo de las transacciones: ${fallback}` : "") +
            (!hayMetadata && !fallback
              ? "\n\nNinguno de estos estados trae APR/balance/límite explícitos (probablemente son CSV, o el PDF no los mostraba), y tampoco encontré cargos de interés en las transacciones. No inventes esos números — dile al usuario que suba el estado en PDF si los necesita."
              : ""),
        };
      }

      // Sin nombre_cuenta: resumen de TODAS las cuentas con al menos un estado subido.
      const { data: todosLosEstados, error: errorTodos } = await supabase
        .from("statement_uploads")
        .select("id, origen, nombre_archivo, total_importadas, created_at, metadata_extraida, plaid_account_id, manual_account_id")
        .eq("owner_id", ownerId)
        .order("created_at", { ascending: false });

      if (errorTodos) return { ok: false, message: `No se pudo consultar los estados subidos: ${errorTodos.message}` };
      if (!todosLosEstados || todosLosEstados.length === 0) {
        return { ok: true, message: "El usuario no tiene ningún estado de cuenta (CSV/PDF) subido todavía en ninguna cuenta." };
      }

      type FilaEstadoConCuenta = FilaEstado & { plaid_account_id: string | null; manual_account_id: string | null };
      const porCuenta = new Map<string, FilaEstadoConCuenta>();
      for (const e of todosLosEstados as FilaEstadoConCuenta[]) {
        const clave = e.plaid_account_id ? `plaid:${e.plaid_account_id}` : `manual:${e.manual_account_id}`;
        if (!porCuenta.has(clave)) porCuenta.set(clave, e); // ya viene ordenado desc, así que el primero es el más reciente
      }

      const idsPlaid = [...porCuenta.values()].map((e) => e.plaid_account_id).filter((v): v is string => !!v);
      const idsManual = [...porCuenta.values()].map((e) => e.manual_account_id).filter((v): v is string => !!v);

      const [{ data: nombresPlaid }, { data: nombresManual }] = await Promise.all([
        idsPlaid.length > 0
          ? supabase.from("plaid_accounts").select("plaid_account_id, name, nickname").in("plaid_account_id", idsPlaid)
          : Promise.resolve({ data: [] as { plaid_account_id: string; name: string | null; nickname: string | null }[] }),
        idsManual.length > 0
          ? supabase.from("manual_accounts").select("id, name").in("id", idsManual)
          : Promise.resolve({ data: [] as { id: string; name: string | null }[] }),
      ]);

      const mapaNombres = new Map<string, string>();
      for (const c of nombresPlaid ?? []) mapaNombres.set(`plaid:${c.plaid_account_id}`, c.nickname || c.name || "Cuenta Plaid");
      for (const c of nombresManual ?? []) mapaNombres.set(`manual:${c.id}`, c.name || "Cuenta manual");

      const lineas = [...porCuenta.entries()].map(([clave, e]) => {
        const label = mapaNombres.get(clave) || "Cuenta";
        const meta = formatearMetadata(e.metadata_extraida);
        const fecha = new Date(e.created_at).toLocaleDateString("es-PR");
        return `"${label}" — más reciente ${fecha} (${e.origen.toUpperCase()})${meta ? `: ${meta}` : " — sin datos de tarjeta extraídos"}`;
      });

      return {
        ok: true,
        message: `Cuentas con estados de cuenta subidos:\n${lineas.join("\n")}\n\nPara el detalle completo o el respaldo de cargos de interés de una cuenta específica, vuelve a llamar esta herramienta con nombre_cuenta.`,
      };
    }

    case "crear_cliente": {
      const nombre = String(input.nombre ?? "").trim();
      if (!nombre) return { ok: false, message: "Falta el nombre del cliente." };

      const entidadResult = await resolverEntidadFacturacion(
        supabase,
        ownerId,
        typeof input.entidad_nombre === "string" ? input.entidad_nombre : null
      );
      if (!entidadResult.ok) return entidadResult;
      const entidad = entidadResult.entidad;

      const telefono = typeof input.telefono === "string" && input.telefono.trim() ? input.telefono.trim() : null;
      const email = typeof input.email === "string" && input.email.trim() ? input.email.trim() : null;
      const direccion = typeof input.direccion === "string" && input.direccion.trim() ? input.direccion.trim() : null;
      const esNegocio = input.es_negocio === true;
      const retencionPct = esNegocio && Number.isFinite(Number(input.retencion_pct)) ? Number(input.retencion_pct) : 0;

      const { error } = await supabase.from("clients").insert({
        owner_id: ownerId,
        entity_id: entidad.id,
        name: nombre,
        telefono,
        email,
        address: direccion,
        es_negocio: esNegocio,
        retention_pct: retencionPct,
      });

      if (error) return { ok: false, message: `No se pudo crear el cliente: ${error.message}` };
      return {
        ok: true,
        message: `Cliente "${nombre}" creado en ${entidad.name}${telefono ? `, tel. ${telefono}` : ""}. Ya se puede facturar.`,
      };
    }

    case "previsualizar_factura": {
      const resultado = await calcularFactura(supabase, ownerId, {
        cliente_nombre: String(input.cliente_nombre ?? ""),
        lineas: (Array.isArray(input.lineas) ? input.lineas : []) as LineaFacturaInput[],
        entidad_nombre: typeof input.entidad_nombre === "string" ? input.entidad_nombre : null,
        fecha_vencimiento: typeof input.fecha_vencimiento === "string" ? input.fecha_vencimiento : null,
      });
      if (!resultado.ok) return resultado;

      return {
        ok: true,
        message:
          `${resultado.resumenTexto}\n\nMuéstrale este desglose EXACTO al usuario (no lo redondees ni lo ` +
          `cambies) y espera su confirmación explícita antes de llamar crear_factura con los mismos datos.`,
      };
    }

    case "crear_factura": {
      const resultado = await calcularFactura(supabase, ownerId, {
        cliente_nombre: String(input.cliente_nombre ?? ""),
        lineas: (Array.isArray(input.lineas) ? input.lineas : []) as LineaFacturaInput[],
        entidad_nombre: typeof input.entidad_nombre === "string" ? input.entidad_nombre : null,
        fecha_vencimiento: typeof input.fecha_vencimiento === "string" ? input.fecha_vencimiento : null,
      });
      if (!resultado.ok) return resultado;

      // servicio_id de la factura (compatibilidad con vistas viejas) apunta
      // al servicio de la primera línea del catálogo, si hay alguna — mismo
      // criterio que guardar() en nueva-factura-form.tsx.
      const primerServicioId = resultado.lineas.find((l) => l.servicioId)?.servicioId ?? null;

      const { data: factura, error: insertError } = await supabase
        .from("invoices")
        .insert({
          owner_id: ownerId,
          entity_id: resultado.entidad.id,
          client_id: resultado.cliente.id,
          servicio_id: primerServicioId,
          numero: resultado.numeroPreview,
          subtotal: resultado.subtotal,
          ivu_pct: resultado.ivuPct,
          ivu_monto: resultado.ivuMonto,
          retencion_pct: resultado.retencionPct,
          retencion_monto: resultado.retencionMonto,
          total: resultado.total,
          // Siempre "borrador" — nunca "enviada" — aunque el usuario haya
          // confirmado el resumen: así la revisa en pantalla y la manda él
          // mismo (WhatsApp/PDF), en vez de que VICTOR decida por él que ya
          // salió del lado de la app.
          estado: "borrador",
          fecha_emision: resultado.fechaEmision,
          fecha_vencimiento: resultado.fechaVencimiento,
        })
        .select("id")
        .maybeSingle();

      if (insertError || !factura) {
        return { ok: false, message: `No se pudo crear la factura: ${insertError?.message ?? "error desconocido"}.` };
      }

      const { error: itemsError } = await supabase.from("invoice_items").insert(
        resultado.lineas.map((l) => ({
          invoice_id: factura.id,
          service_id: l.servicioId,
          descripcion: l.descripcion,
          detalle: l.detalle,
          cantidad: l.cantidad,
          precio_unitario: l.precioUnitario,
          subtotal_linea: l.subtotalLinea,
        }))
      );

      if (itemsError) {
        return {
          ok: false,
          message: `La factura ${resultado.numeroPreview} se creó pero hubo un problema guardando las líneas: ${itemsError.message}. Dile al usuario que la revise en Facturación.`,
        };
      }

      return {
        ok: true,
        message:
          `Factura ${resultado.numeroPreview} creada como BORRADOR para ${resultado.cliente.name} — total ` +
          `$${resultado.total.toFixed(2)}. Queda en la pantalla de Facturación para que el usuario la revise y ` +
          `la envíe él mismo (WhatsApp/PDF) cuando quiera.`,
      };
    }

    case "buscar_factura_pendiente": {
      const nombreCliente = typeof input.cliente_nombre === "string" ? input.cliente_nombre.trim() : "";
      const numeroFactura = typeof input.numero_factura === "string" ? input.numero_factura.trim() : "";
      if (!nombreCliente && !numeroFactura) {
        return { ok: false, message: "Falta el nombre del cliente o el número de factura para buscarla." };
      }

      let query = supabase
        .from("invoices")
        .select("id, numero, total, estado, fecha_emision, fecha_vencimiento, client_id, clients(name)")
        .eq("owner_id", ownerId)
        .neq("estado", "pagada")
        .neq("estado", "anulada")
        .order("fecha_emision", { ascending: false })
        .limit(15);
      if (numeroFactura) query = query.ilike("numero", `%${numeroFactura}%`);

      const { data: facturas, error } = await query;
      if (error) return { ok: false, message: `No se pudo buscar la factura: ${error.message}` };

      let candidatas = facturas ?? [];
      if (nombreCliente) {
        const buscado = nombreCliente.toLowerCase();
        candidatas = candidatas.filter((f) => ((f.clients as { name?: string } | null)?.name ?? "").toLowerCase().includes(buscado));
      }

      if (candidatas.length === 0) {
        return {
          ok: true,
          message:
            `No encontré ninguna factura sin pagar que coincida` +
            `${nombreCliente ? ` con "${nombreCliente}"` : ""}${numeroFactura ? ` (número ${numeroFactura})` : ""}. ` +
            `Puede que ya esté pagada, o el nombre/número no coincida exactamente — pregúntale al usuario.`,
        };
      }

      const lista = candidatas
        .slice(0, 8)
        .map((f) => {
          const nombreC = (f.clients as { name?: string } | null)?.name ?? "sin cliente";
          return `Factura ${f.numero} — ${nombreC} — $${Number(f.total).toFixed(2)} — estado: ${f.estado}${f.fecha_vencimiento ? ` — vence ${f.fecha_vencimiento}` : ""}`;
        })
        .join("\n");

      return {
        ok: true,
        message:
          `Facturas sin pagar encontradas:\n${lista}\n\nMuéstraselas al usuario tal cual y pídele que confirme ` +
          `el número exacto de la que quiere marcar pagada y cómo le llegó el pago (método), antes de llamar ` +
          `marcar_factura_pagada. Nunca la marques pagada sin esa confirmación explícita.`,
      };
    }

    case "marcar_factura_pagada": {
      const numeroFactura = typeof input.factura_numero === "string" ? input.factura_numero.trim() : "";
      if (!numeroFactura) return { ok: false, message: "Falta el número de factura a marcar como pagada." };

      const metodoPago = typeof input.metodo_pago === "string" && input.metodo_pago.trim() ? input.metodo_pago.trim() : null;
      if (!metodoPago) return { ok: false, message: "Falta el método de pago — pregúntaselo al usuario, no lo asumas." };
      const fechaPago = typeof input.fecha_pago === "string" && input.fecha_pago.trim() ? input.fecha_pago.trim() : fechaHoyPR();

      const { data: candidatas, error: buscarError } = await supabase
        .from("invoices")
        .select("id, numero, total, estado, entity_id, client_id, clients(name)")
        .eq("owner_id", ownerId)
        .neq("estado", "pagada")
        .neq("estado", "anulada")
        .ilike("numero", `%${numeroFactura}%`);

      if (buscarError) return { ok: false, message: `No se pudo buscar la factura: ${buscarError.message}` };
      if (!candidatas || candidatas.length === 0) {
        return {
          ok: false,
          message: `No encontré ninguna factura sin pagar con número "${numeroFactura}". Usa buscar_factura_pendiente primero para confirmar el número exacto.`,
        };
      }
      if (candidatas.length > 1) {
        return {
          ok: false,
          message: `Hay varias facturas sin pagar que coinciden con "${numeroFactura}" (${candidatas.map((f) => f.numero).join(", ")}). Pídele al usuario el número exacto.`,
        };
      }

      const factura = candidatas[0];
      const nombreCliente = (factura.clients as { name?: string } | null)?.name ?? "cliente";

      const { error: updateError } = await supabase
        .from("invoices")
        .update({ estado: "pagada", metodo_pago: metodoPago, fecha_pago: fechaPago })
        .eq("id", factura.id);

      if (updateError) return { ok: false, message: `No se pudo marcar la factura como pagada: ${updateError.message}` };

      // Mismo efecto secundario que el botón manual "Registrar pago" en
      // Facturación (factura-detalle.tsx, crearSeguimientosSiAplica) — si
      // alguna línea usa un servicio del catálogo con seguimiento
      // configurado, crea/actualiza ese seguimiento. Nunca bloquea la
      // respuesta si falla — el pago ya quedó registrado, que es lo que
      // importa; el seguimiento es secundario.
      try {
        const { data: items } = await supabase.from("invoice_items").select("service_id").eq("invoice_id", factura.id);
        const serviceIds = Array.from(new Set((items ?? []).map((it) => it.service_id).filter((id): id is string => !!id)));
        if (serviceIds.length > 0) {
          const { data: servicios } = await supabase
            .from("services")
            .select("id, intervalo_seguimiento_meses")
            .in("id", serviceIds);
          const conSeguimiento = (servicios ?? []).filter(
            (s): s is { id: string; intervalo_seguimiento_meses: number } => !!s.intervalo_seguimiento_meses
          );
          for (const s of conSeguimiento) {
            const fechaProximoD = new Date(`${fechaPago}T00:00:00Z`);
            fechaProximoD.setUTCMonth(fechaProximoD.getUTCMonth() + s.intervalo_seguimiento_meses);
            const fechaProximo = fechaProximoD.toISOString().slice(0, 10);

            const { data: existente } = await supabase
              .from("seguimientos_clientes")
              .select("id")
              .eq("client_id", factura.client_id)
              .eq("service_id", s.id)
              .in("estado", ["pendiente", "contactado", "agendado"])
              .maybeSingle();

            if (existente) {
              await supabase
                .from("seguimientos_clientes")
                .update({
                  fecha_servicio: fechaPago,
                  fecha_proximo: fechaProximo,
                  factura_origen_id: factura.id,
                  estado: "pendiente",
                  ultimo_recordatorio_enviado_en: null,
                  updated_at: new Date().toISOString(),
                })
                .eq("id", existente.id);
            } else {
              await supabase.from("seguimientos_clientes").insert({
                owner_id: ownerId,
                entity_id: factura.entity_id,
                client_id: factura.client_id,
                service_id: s.id,
                factura_origen_id: factura.id,
                fecha_servicio: fechaPago,
                fecha_proximo: fechaProximo,
                estado: "pendiente",
              });
            }
          }
        }
      } catch {
        // Silencioso a propósito — ver comentario arriba.
      }

      return {
        ok: true,
        message: `Factura ${factura.numero} de ${nombreCliente} marcada como pagada vía ${metodoPago} el ${fechaPago}.`,
      };
    }

    case "crear_categoria_personal": {
      const nombre = String(input.nombre ?? "").trim();
      if (!nombre) return { ok: false, message: "Falta el nombre de la categoría a crear." };

      // Evita duplicados — RLS ya limita esta lectura al catálogo global +
      // las categorías personales de este mismo usuario, así que si algo
      // parecido aparece aquí, es de verdad relevante para él.
      const { data: existentes, error: buscarError } = await supabase
        .from("hacienda_categories")
        .select("id, nombre")
        .eq("activo", true)
        .ilike("nombre", `%${nombre}%`);

      if (buscarError) return { ok: false, message: `No se pudo verificar categorías existentes: ${buscarError.message}` };
      if (existentes && existentes.length > 0) {
        return {
          ok: false,
          message: `Ya existe una categoría parecida: "${existentes.map((c) => c.nombre).join('", "')}". Usa esa en vez de crear una nueva, a menos que el usuario confirme que de verdad quiere una distinta.`,
        };
      }

      const { data: nueva, error } = await supabase
        .from("hacienda_categories")
        .insert({ nombre, owner_id: ownerId, activo: true })
        .select("id, nombre")
        .single();

      if (error) return { ok: false, message: `No se pudo crear la categoría: ${error.message}` };
      return { ok: true, message: `Categoría personal "${nueva.nombre}" creada — ya la puedes usar con categorizar_transaccion.` };
    }

    case "reporte_gasto_por_categoria": {
      const nombreCategoria = String(input.nombre_categoria ?? "").trim();
      if (!nombreCategoria) return { ok: false, message: "Falta el nombre de la categoría para el reporte." };

      const { data: categoriasRaw, error: catError } = await supabase
        .from("hacienda_categories")
        .select("id, nombre")
        .eq("activo", true)
        .ilike("nombre", `%${nombreCategoria}%`);

      if (catError) return { ok: false, message: `No se pudo buscar la categoría: ${catError.message}` };
      const categorias = preferirExacta(categoriasRaw ?? [], nombreCategoria);
      if (!categorias || categorias.length === 0) {
        return {
          ok: true,
          message: `No existe ninguna categoría (global ni personal) parecida a "${nombreCategoria}", así que no hay gastos que reportar en ella. Si el usuario la usa seguido, ofrécele crearla con crear_categoria_personal para el futuro.`,
        };
      }
      if (categorias.length > 1) {
        return {
          ok: false,
          message: `Hay varias categorías parecidas a "${nombreCategoria}" (${categorias.map((c) => c.nombre).join(", ")}). Pídele al usuario que aclare cuál.`,
        };
      }

      const alcance = await resolverAlcanceTransacciones(
        supabase,
        ownerId,
        typeof input.entidad_nombre === "string" ? input.entidad_nombre : null
      );
      if (!alcance.ok) return { ok: false, message: alcance.message };

      const categoria = categorias[0];
      const hoy = new Date();
      const desde =
        typeof input.desde === "string" && input.desde.trim()
          ? input.desde.trim()
          : new Date(hoy.getFullYear(), hoy.getMonth(), 1).toISOString().slice(0, 10);
      const hasta =
        typeof input.hasta === "string" && input.hasta.trim() ? input.hasta.trim() : hoy.toISOString().slice(0, 10);

      let txQuery = supabase
        .from("transactions")
        .select("amount, fecha, description_raw, tipo_flujo")
        .eq("owner_id", ownerId)
        .eq("hacienda_category_id", categoria.id)
        .eq("es_duplicada", false)
        .gte("fecha", desde)
        .lte("fecha", hasta);
      if (alcance.modo === "personal") txQuery = txQuery.is("entity_id", null);
      if (alcance.modo === "entidad") txQuery = txQuery.eq("entity_id", alcance.entityId);
      // modo "todas": sin filtro de entity_id — Personal + todas las entidades.

      const { data: transacciones, error: txError } = await txQuery.order("fecha", { ascending: false });

      if (txError) return { ok: false, message: `No se pudo calcular el reporte: ${txError.message}` };

      // Solo gastos reales (tipo_flujo === "gasto") — un ingreso/depósito o
      // una transferencia interna (ej. pago de tarjeta) mal categorizados en
      // esta categoría no deben inflar el total de gasto. Antes esto miraba
      // solo el signo de amount, que es justo el bug que mezclaba ingresos
      // en el reporte de gastos.
      const gastos = (transacciones ?? []).filter((t) => t.tipo_flujo === "gasto");
      const total = gastos.reduce((sum, t) => sum + Number(t.amount), 0);

      if (gastos.length === 0) {
        return { ok: true, message: `No hay gastos en la categoría "${categoria.nombre}" entre ${desde} y ${hasta} (${alcance.alcanceLabel}).` };
      }

      const detalle = gastos
        .slice(0, 10)
        .map((t) => `- ${t.fecha} · ${t.description_raw} · $${Number(t.amount).toFixed(2)}`)
        .join("\n");
      const nota = gastos.length > 10 ? `\n(mostrando las 10 más recientes de ${gastos.length} en total)` : "";

      return {
        ok: true,
        message:
          `Gasto total en "${categoria.nombre}" entre ${desde} y ${hasta} (${alcance.alcanceLabel}): $${total.toFixed(2)} ` +
          `(${gastos.length} transacción${gastos.length > 1 ? "es" : ""}).\n${detalle}${nota}`,
      };
    }

    case "reporte_top_categorias": {
      // 7 sept 2026 — pedido de Joel: "que en la parte de cuentas... le
      // pueda decir es que mayor gasto es xx en tal categoria... y lo mismo
      // en negocios que puedas hacer un analisis de la situacion actual".
      // Hueco real: reporte_gasto_por_categoria (arriba) exige que VICTOR ya
      // sepa el NOMBRE de la categoría — no había forma de preguntarle "¿en
      // qué gasto más?" sin que VICTOR adivinara o inventara una respuesta.
      // Mismo cálculo de agrupar+ordenar que usa la pantalla de Gastos
      // (app/dashboard/gastos/page.tsx, gastoPorCategoria/reporteCategoria)
      // — Personal y Negocio siempre vienen de la MISMA lógica, solo cambia
      // el alcance (resolverAlcanceTransacciones), nunca un cálculo aparte
      // "para negocio" que se pueda desalinear del real.
      const tipo = input.tipo === "ingreso" ? "ingreso" : "gasto";
      const limite = Number.isFinite(Number(input.limite)) && Number(input.limite) > 0 ? Math.floor(Number(input.limite)) : 8;

      const alcance = await resolverAlcanceTransacciones(
        supabase,
        ownerId,
        typeof input.entidad_nombre === "string" ? input.entidad_nombre : null
      );
      if (!alcance.ok) return { ok: false, message: alcance.message };

      const hoy = new Date();
      const desde =
        typeof input.desde === "string" && input.desde.trim()
          ? input.desde.trim()
          : new Date(hoy.getFullYear(), hoy.getMonth(), 1).toISOString().slice(0, 10);
      const hasta =
        typeof input.hasta === "string" && input.hasta.trim() ? input.hasta.trim() : hoy.toISOString().slice(0, 10);

      let txQuery = supabase
        .from("transactions")
        .select("amount, tipo_flujo, hacienda_category_id")
        .eq("owner_id", ownerId)
        .eq("tipo_flujo", tipo)
        .eq("es_duplicada", false)
        .gte("fecha", desde)
        .lte("fecha", hasta);
      if (alcance.modo === "personal") txQuery = txQuery.is("entity_id", null);
      if (alcance.modo === "entidad") txQuery = txQuery.eq("entity_id", alcance.entityId);
      // modo "todas": sin filtro de entity_id — Personal + todas las entidades.

      const { data: transacciones, error: txError } = await txQuery;
      if (txError) return { ok: false, message: `No se pudo calcular el ranking: ${txError.message}` };

      if (!transacciones || transacciones.length === 0) {
        return {
          ok: true,
          message: `No hay ${tipo === "gasto" ? "gastos" : "ingresos"} registrados entre ${desde} y ${hasta} (${alcance.alcanceLabel}).`,
        };
      }

      const idsCategorias = Array.from(
        new Set(transacciones.map((t) => t.hacienda_category_id).filter((id): id is number => id != null))
      );
      let nombrePorCategoria = new Map<number, string>();
      if (idsCategorias.length > 0) {
        const { data: cats } = await supabase.from("hacienda_categories").select("id, nombre").in("id", idsCategorias);
        nombrePorCategoria = new Map((cats ?? []).map((c) => [c.id, c.nombre]));
      }

      const porCategoria = new Map<string, { nombre: string; monto: number; cuenta: number }>();
      let totalGeneral = 0;
      for (const t of transacciones) {
        const montoAbs = Math.abs(Number(t.amount));
        totalGeneral += montoAbs;
        const catKey = t.hacienda_category_id != null ? String(t.hacienda_category_id) : "sin_categorizar";
        const nombre = t.hacienda_category_id != null ? nombrePorCategoria.get(t.hacienda_category_id) ?? "Sin categorizar" : "Sin categorizar";
        const actual = porCategoria.get(catKey) ?? { nombre, monto: 0, cuenta: 0 };
        actual.monto += montoAbs;
        actual.cuenta += 1;
        porCategoria.set(catKey, actual);
      }

      const ranking = Array.from(porCategoria.values()).sort((a, b) => b.monto - a.monto);
      const top = ranking.slice(0, limite);
      const lineas = top.map((c, i) => {
        const pct = totalGeneral > 0 ? Math.round((c.monto / totalGeneral) * 100) : 0;
        return `${i + 1}. ${c.nombre} — $${c.monto.toFixed(2)} (${pct}%, ${c.cuenta} transacción${c.cuenta > 1 ? "es" : ""})`;
      });
      const notaResto = ranking.length > top.length ? `\n(+ ${ranking.length - top.length} categoría(s) más pequeña(s), no mostradas)` : "";

      return {
        ok: true,
        message:
          `Ranking de ${tipo === "gasto" ? "gastos" : "ingresos"} por categoría entre ${desde} y ${hasta} (${alcance.alcanceLabel}), ` +
          `total $${totalGeneral.toFixed(2)}:\n${lineas.join("\n")}${notaResto}\n\n` +
          `El de mayor monto es "${top[0].nombre}" con $${top[0].monto.toFixed(2)}.`,
      };
    }

    case "reporte_flujo_mensual": {
      // 7 sept 2026 — Joel: "tengo que llamar la herramienta 9 veces para
      // ver enero vs. febrero vs. septiembre" — hueco real confirmado (el
      // propio system-prompt.txt ya lo admitía: "hoy eso requiere que tú lo
      // calcules a mano llamando las herramientas dos veces"). Esta
      // herramienta agrupa ingreso/gasto/margen por mes en UN SOLO query,
      // mismo alcance/filtros que reporte_top_categorias (tipo_flujo,
      // es_duplicada, entity_id) — nunca un cálculo aparte que se pueda
      // desalinear del real.
      const alcance = await resolverAlcanceTransacciones(
        supabase,
        ownerId,
        typeof input.entidad_nombre === "string" ? input.entidad_nombre : null
      );
      if (!alcance.ok) return { ok: false, message: alcance.message };

      const hoy = new Date();
      const hasta =
        typeof input.hasta === "string" && input.hasta.trim() ? input.hasta.trim() : hoy.toISOString().slice(0, 10);
      const desde =
        typeof input.desde === "string" && input.desde.trim()
          ? input.desde.trim()
          : new Date(hoy.getFullYear(), hoy.getMonth() - 5, 1).toISOString().slice(0, 10);

      let txQuery = supabase
        .from("transactions")
        .select("amount, tipo_flujo, fecha")
        .eq("owner_id", ownerId)
        .in("tipo_flujo", ["gasto", "ingreso"])
        .eq("es_duplicada", false)
        .gte("fecha", desde)
        .lte("fecha", hasta);
      if (alcance.modo === "personal") txQuery = txQuery.is("entity_id", null);
      if (alcance.modo === "entidad") txQuery = txQuery.eq("entity_id", alcance.entityId);
      // modo "todas": sin filtro de entity_id — Personal + todas las entidades.

      const { data: transacciones, error: txError } = await txQuery;
      if (txError) return { ok: false, message: `No se pudo calcular el flujo mensual: ${txError.message}` };

      if (!transacciones || transacciones.length === 0) {
        return { ok: true, message: `No hay transacciones entre ${desde} y ${hasta} (${alcance.alcanceLabel}).` };
      }

      const porMes = new Map<string, { ingreso: number; gasto: number }>();
      for (const t of transacciones as { amount: number; tipo_flujo: string; fecha: string }[]) {
        const mes = String(t.fecha).slice(0, 7);
        const actual = porMes.get(mes) ?? { ingreso: 0, gasto: 0 };
        const monto = Math.abs(Number(t.amount));
        if (t.tipo_flujo === "ingreso") actual.ingreso += monto;
        else actual.gasto += monto;
        porMes.set(mes, actual);
      }

      const meses = [...porMes.keys()].sort();
      let margenAnterior: number | null = null;
      const lineas = meses.map((mes) => {
        const { ingreso, gasto } = porMes.get(mes)!;
        const margen = ingreso - gasto;
        const etiquetaMes = new Date(`${mes}-01T12:00:00Z`).toLocaleDateString("es-PR", { month: "long", year: "numeric" });
        let cambio = "";
        if (margenAnterior != null) {
          const delta = margen - margenAnterior;
          const flecha = delta >= 0 ? "▲" : "▼";
          cambio = ` (${flecha} ${delta >= 0 ? "+" : ""}$${delta.toFixed(2)} vs. mes anterior)`;
        }
        margenAnterior = margen;
        return `${etiquetaMes}: Ingreso $${ingreso.toFixed(2)}, Gasto $${gasto.toFixed(2)}, Margen $${margen.toFixed(2)}${cambio}`;
      });

      const totalIngreso = meses.reduce((s, m) => s + porMes.get(m)!.ingreso, 0);
      const totalGasto = meses.reduce((s, m) => s + porMes.get(m)!.gasto, 0);

      return {
        ok: true,
        message:
          `Flujo mensual entre ${desde} y ${hasta} (${alcance.alcanceLabel}), ${meses.length} mes(es):\n${lineas.join("\n")}\n\n` +
          `Total del rango: Ingreso $${totalIngreso.toFixed(2)}, Gasto $${totalGasto.toFixed(2)}, Margen $${(totalIngreso - totalGasto).toFixed(2)}.`,
      };
    }

    case "reporte_ingresos_por_cliente": {
      // 7 sept 2026 — Joel preguntó si VICTOR podía hacer "un análisis
      // completo de negocio" y VICTOR contestó (correctamente) que no
      // tenía NINGUNA visibilidad de Facturación — cero tools tocaban
      // invoices/clients. Mismo cálculo exacto que ReportesTab de
      // facturacion-portal.tsx: "Facturado" = subtotal (ingreso bruto,
      // antes de retención — invoices.total ya viene neto de retención,
      // ver nota junto a feeProcesamiento en ese archivo), "Cobrado" =
      // total de facturas pagadas, y "vencida" = misma función
      // estaVencida() de esa pantalla (no pagada, no borrador, fecha de
      // vencimiento ya pasó).
      let alcance = await resolverAlcanceTransacciones(
        supabase,
        ownerId,
        typeof input.entidad_nombre === "string" ? input.entidad_nombre : null
      );
      if (!alcance.ok) return { ok: false, message: alcance.message };
      // Facturación no tiene alcance "Personal" (es exclusivamente de
      // negocio) — si no se especificó entidad, se asumen todas juntas en
      // vez del default "Personal" de resolverAlcanceTransacciones (que
      // aquí siempre estaría vacío).
      if (alcance.modo === "personal" && typeof input.entidad_nombre !== "string") {
        alcance = { ok: true, modo: "todas", entityId: null, alcanceLabel: "todas las entidades de negocio" };
      }

      const limite = Number.isFinite(Number(input.limite)) && Number(input.limite) > 0 ? Math.floor(Number(input.limite)) : 8;
      const hoy = new Date();
      const desde =
        typeof input.desde === "string" && input.desde.trim()
          ? input.desde.trim()
          : new Date(hoy.getFullYear(), hoy.getMonth(), 1).toISOString().slice(0, 10);
      const hasta =
        typeof input.hasta === "string" && input.hasta.trim() ? input.hasta.trim() : hoy.toISOString().slice(0, 10);
      const hoyStr = fechaHoyPR();

      let query = supabase
        .from("invoices")
        .select("id, numero, subtotal, total, deposito_monto, estado, fecha_emision, fecha_vencimiento, client_id, clients(name)")
        .eq("owner_id", ownerId)
        .neq("estado", "borrador")
        .gte("fecha_emision", desde)
        .lte("fecha_emision", hasta);
      if (alcance.modo === "entidad") query = query.eq("entity_id", alcance.entityId);
      // modo "todas": sin filtro de entity_id.

      const { data: facturas, error: facturasError } = await query;
      if (facturasError) return { ok: false, message: `No se pudo calcular el reporte: ${facturasError.message}` };

      // Segunda consulta, SIN restricción de fecha (17 sept 2026, bug real
      // reportado por Joel): "Pendiente por cobrar" y "Vencidas" son un
      // estado ACTUAL de la cartera, no algo que deba limitarse a facturas
      // emitidas dentro del rango pedido — una factura de hace 2 meses que
      // sigue sin pagarse tiene que aparecer igual aunque el usuario haya
      // preguntado "cómo van mis ingresos este mes". Antes esta tool solo
      // miraba `facturas` (ya filtradas por fecha_emision dentro de
      // desde/hasta), así que facturas más viejas sin pagar desaparecían
      // por completo del reporte sin ningún aviso — Joel reportó 2 facturas
      // reales (Preventive Health y Dra. Bennyvette) que nunca salían.
      let queryTodas = supabase
        .from("invoices")
        .select("id, numero, total, deposito_monto, estado, fecha_vencimiento, client_id, clients(name)")
        .eq("owner_id", ownerId)
        .neq("estado", "borrador");
      if (alcance.modo === "entidad") queryTodas = queryTodas.eq("entity_id", alcance.entityId);
      const { data: facturasTodas, error: facturasTodasError } = await queryTodas;
      if (facturasTodasError) return { ok: false, message: `No se pudo calcular la cartera pendiente: ${facturasTodasError.message}` };

      if ((!facturas || facturas.length === 0) && (!facturasTodas || facturasTodas.length === 0)) {
        return { ok: true, message: `No hay facturas (enviadas o más) en ${alcance.alcanceLabel}.` };
      }

      function estaVencidaFactura(f: { estado: string; fecha_vencimiento: string | null }): boolean {
        return f.estado !== "pagada" && f.estado !== "anulada" && !!f.fecha_vencimiento && f.fecha_vencimiento < hoyStr;
      }

      // "Pendiente" REAL de una factura: si ya está pagada, $0 (así tenga
      // retención — la retención NO es dinero que el cliente todavía deba,
      // es un crédito que su contable ya depositó en Hacienda a nombre del
      // usuario). Si no está pagada, es el total NETO (ya viene descontada
      // la retención, ver nota junto a "Facturado" abajo) menos cualquier
      // depósito ya recibido. Bug real reportado por Joel (17 sept 2026):
      // antes esto se derivaba como Facturado(bruto)-Cobrado(neto), lo cual
      // dejaba exactamente el monto de la retención como "pendiente" en
      // facturas YA pagadas — VICTOR le reportó $291 de "pendiente" a Joel
      // en 3 facturas que en realidad estaban saldadas al 100%.
      function pendienteRealDeFactura(f: { estado: string; total: number; deposito_monto: number | null }): number {
        if (f.estado === "pagada") return 0;
        return Math.max(0, Number(f.total) - Number(f.deposito_monto ?? 0));
      }

      const porCliente = new Map<string, { nombre: string; facturado: number; cobrado: number; pendienteReal: number; count: number }>();
      for (const f of (facturas ?? []) as unknown as {
        subtotal: number;
        total: number;
        estado: string;
        client_id: string | null;
        clients: { name: string } | null;
      }[]) {
        const key = f.client_id ?? "sin-cliente";
        const nombre = f.clients?.name ?? "Sin cliente";
        const actual = porCliente.get(key) ?? { nombre, facturado: 0, cobrado: 0, pendienteReal: 0, count: 0 };
        actual.facturado += Number(f.subtotal);
        if (f.estado === "pagada") actual.cobrado += Number(f.total);
        actual.count += 1;
        porCliente.set(key, actual);
      }

      const vencidas: { cliente: string; numero: string; monto: number; dias: number }[] = [];
      for (const f of (facturasTodas ?? []) as unknown as {
        numero: string;
        total: number;
        deposito_monto: number | null;
        estado: string;
        fecha_vencimiento: string | null;
        client_id: string | null;
        clients: { name: string } | null;
      }[]) {
        const key = f.client_id ?? "sin-cliente";
        const nombre = f.clients?.name ?? "Sin cliente";
        // Puede ser un cliente que no tenga ninguna factura DENTRO del
        // período (por eso no está en porCliente todavía) pero sí tenga
        // saldo pendiente de fuera del período — se agrega igual para que
        // no desaparezca de la cartera.
        const actual = porCliente.get(key) ?? { nombre, facturado: 0, cobrado: 0, pendienteReal: 0, count: 0 };
        actual.pendienteReal += pendienteRealDeFactura(f);
        porCliente.set(key, actual);

        if (estaVencidaFactura(f)) {
          const dias = Math.round(
            (new Date(`${hoyStr}T00:00:00Z`).getTime() - new Date(`${f.fecha_vencimiento}T00:00:00Z`).getTime()) / (24 * 60 * 60 * 1000)
          );
          vencidas.push({ cliente: nombre, numero: f.numero, monto: pendienteRealDeFactura(f), dias });
        }
      }

      const ranking = [...porCliente.values()].sort((a, b) => b.pendienteReal - a.pendienteReal || b.facturado - a.facturado);
      const top = ranking.slice(0, limite);
      const totalFacturado = ranking.reduce((s, c) => s + c.facturado, 0);
      const totalCobrado = ranking.reduce((s, c) => s + c.cobrado, 0);
      // Pendiente REAL = suma directa de pendienteRealDeFactura() sobre
      // TODAS las facturas sin pagar (cualquier fecha) — nunca una resta de
      // Facturado-Cobrado, esos dos son conceptos distintos (bruto vs.
      // neto-solo-si-pagada) y restarlos da un número que parece plausible
      // pero está mal.
      const totalPendienteReal = ranking.reduce((s, c) => s + c.pendienteReal, 0);

      const lineasClientes = top.map((c, i) => {
        const pct = totalFacturado > 0 ? Math.round((c.facturado / totalFacturado) * 100) : 0;
        return `${i + 1}. ${c.nombre} — Facturado (periodo) $${c.facturado.toFixed(2)} (${pct}%), Cobrado (periodo) $${c.cobrado.toFixed(2)}, Pendiente real (cartera completa, cualquier fecha) $${c.pendienteReal.toFixed(2)}, ${c.count} factura(s) en el periodo`;
      });

      vencidas.sort((a, b) => b.dias - a.dias);
      const lineasVencidas = vencidas
        .slice(0, 10)
        .map((v) => `- ${v.cliente} — factura ${v.numero}, $${v.monto.toFixed(2)}, vencida hace ${v.dias} día${v.dias === 1 ? "" : "s"}`);

      return {
        ok: true,
        message:
          `Ingresos por cliente entre ${desde} y ${hasta} (${alcance.alcanceLabel}): Facturado total del periodo $${totalFacturado.toFixed(2)} (bruto, ANTES de retención), ` +
          `Cobrado del periodo $${totalCobrado.toFixed(2)}.\n\n` +
          `Pendiente por cobrar REAL (toda la cartera sin pagar, sin importar cuándo se emitió, YA neto de retención — este es el número que le debes decir al usuario si pregunta "quién me debe" o "cuánto tengo pendiente"): $${totalPendienteReal.toFixed(2)}.\n` +
          `IMPORTANTE: nunca calcules "pendiente" restando Facturado-Cobrado de esta respuesta — usa siempre el campo "Pendiente real" de cada cliente o el total de arriba, ya vienen correctos (netos de retención, e incluyen facturas de CUALQUIER fecha, no solo del periodo consultado).\n\n` +
          `Top clientes por pendiente real:\n${lineasClientes.join("\n")}` +
          (vencidas.length > 0
            ? `\n\nFacturas VENCIDAS (${vencidas.length}, de toda la cartera, no solo del periodo):\n${lineasVencidas.join("\n")}${vencidas.length > 10 ? `\n(+ ${vencidas.length - 10} más)` : ""}`
            : "\n\nNo hay facturas vencidas."),
      };
    }

    case "resumen_nomina":
    case "estimar_costo_empleado": {
      // Módulo Nómina (19 oct 2026). Mismo gate que exigirNomina(): Pro/Business activo
      // + addon activo (o Business, que lo incluye).
      const { data: perfilNom } = await supabase
        .from("users")
        .select("plan, plan_status, addon_nomina_status, nomina_fundador")
        .eq("id", ownerId)
        .maybeSingle();
      const esProNom = perfilNom?.plan === "pro" || perfilNom?.plan === "proplus";
      const incluidoNom = nominaIncluidaEnPlan(perfilNom);
      if (!esProNom || (!incluidoNom && perfilNom?.addon_nomina_status !== "activo")) {
        return {
          ok: true,
          message: "El módulo Nómina no está activo en esta cuenta. Es un addon de $24.99/mes (incluido en Business solo para los primeros 100 clientes Business); se activa en el ícono Nómina del menú del negocio.",
        };
      }

      const pistaNom = typeof input.entidad_nombre === "string" ? input.entidad_nombre.trim() : "";
      let entidadesNom = (
        (await supabase.from("business_entities").select("id, name").eq("owner_id", ownerId).eq("active", true).order("name", { ascending: true })).data ?? []
      ) as { id: string; name: string }[];
      if (pistaNom) {
        const p = pistaNom.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
        const f = entidadesNom.filter((e) => e.name.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().includes(p));
        if (f.length === 0) return { ok: false, message: `No encontré una entidad que se parezca a "${pistaNom}".` };
        entidadesNom = f;
      }
      if (entidadesNom.length === 0) return { ok: true, message: "No hay entidades de negocio activas, así que no hay nómina que consultar." };
      const anioNom = Number(fechaHoyPR().slice(0, 4));

      if (toolName === "resumen_nomina") {
        const ids = entidadesNom.map((e) => e.id);
        const nombreDe = new Map(entidadesNom.map((e) => [e.id, e.name]));
        const { data: emps } = await supabase
          .from("payroll_employees")
          .select("entity_id, nombre, frecuencia, tipo_pago, tarifa, activo")
          .eq("owner_id", ownerId)
          .in("entity_id", ids)
          .eq("activo", true);
        const { data: corridas } = await supabase
          .from("payroll_runs")
          .select("entity_id, periodo_inicio, periodo_fin, fecha_pago, totales, depositos")
          .eq("owner_id", ownerId)
          .in("entity_id", ids)
          .eq("estado", "aprobada")
          .order("fecha_pago", { ascending: false })
          .limit(50);
        const m = (n: unknown) => `$${Number(n ?? 0).toFixed(2)}`;
        const partes: string[] = [];
        for (const e of entidadesNom) {
          const es = (emps ?? []).filter((x) => x.entity_id === e.id);
          const cs = (corridas ?? []).filter((x) => x.entity_id === e.id);
          const delAnio = cs.filter((c) => String(c.fecha_pago).startsWith(String(anioNom)));
          let bruto = 0, neto = 0, ret = 0, patr = 0;
          for (const c of delAnio) {
            const t = (c.totales ?? {}) as Record<string, number>;
            bruto += Number(t.bruto ?? 0);
            neto += Number(t.neto ?? 0);
            ret += Number(t.retencionesEmpleado ?? 0);
            patr += Number(t.contribucionesPatronales ?? 0);
          }
          const lineasEmp = es.map((x) => `  - ${x.nombre}: ${x.tipo_pago === "hora" ? `${m(x.tarifa)}/hora` : `${m(x.tarifa)}/periodo`}, ${x.frecuencia}`);
          const lineasCor = cs.slice(0, 3).map((c) => {
            const t = (c.totales ?? {}) as Record<string, number>;
            const d = (c.depositos ?? {}) as Record<string, number>;
            return (
              `  - Pago ${c.fecha_pago} (periodo ${c.periodo_inicio} a ${c.periodo_fin}): bruto ${m(t.bruto)}, neto ${m(t.neto)}, costo total patrono ${m(t.costoTotalPatrono)}. ` +
              `Depósitos: IRS 941-PR ${m(d.irs941)}, Hacienda 499 R-1B ${m(d.hacienda499R1B)}, DTRH ${m(d.dtrh)}, FUTA ${m(d.futa)}, provisión CFSE ${m(d.provisionCfse)}`
            );
          });
          partes.push(
            `${nombreDe.get(e.id)}: ${es.length} empleado(s) activo(s).` +
              (lineasEmp.length ? `\n${lineasEmp.join("\n")}` : "") +
              `\n  Acumulado ${anioNom} (${delAnio.length} corrida(s) aprobada(s)): bruto ${m(bruto)}, neto ${m(neto)}, retenciones del empleado ${m(ret)}, contribuciones patronales ${m(patr)}.` +
              (lineasCor.length ? `\n  Últimas corridas:\n${lineasCor.join("\n")}` : "\n  Todavía no hay corridas aprobadas.")
          );
        }
        return {
          ok: true,
          message:
            `Nómina (VICTOR calcula; no radica ni deposita — los vencimientos y las tasas "por confirmar" deben validarse con el contable):\n\n${partes.join("\n\n")}`,
        };
      }

      // estimar_costo_empleado
      const frecNom = String(input.frecuencia ?? "");
      if (!["semanal", "bisemanal", "quincenal", "mensual"].includes(frecNom)) return { ok: false, message: "Frecuencia inválida (semanal, bisemanal, quincenal o mensual)." };
      const tipoNom = input.tipo_pago === "hora" ? "hora" : "salario";
      const tarifaNom = Number(input.tarifa);
      if (!Number.isFinite(tarifaNom) || tarifaNom <= 0) return { ok: false, message: "Necesito una tarifa mayor que cero." };
      const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0);
      const cargados = await cargarParametros(supabase as any, anioNom);
      const cfgNom = await cargarConfigEntidad(supabase as any, entidadesNom[0].id);
      const emp: EmpleadoNomina = {
        id: "hipotetico",
        nombre: "Empleado hipotético",
        frecuencia: frecNom as Frecuencia,
        tipoPago: tipoNom,
        tarifa: tarifaNom,
        estadoCivil: ["casado_conjunto", "casado_separado"].includes(String(input.estado_civil)) ? (input.estado_civil as "casado_conjunto" | "casado_separado") : "soltero",
        exencionPersonal: ["compartida", "ninguna"].includes(String(input.exencion_personal)) ? (input.exencion_personal as "compartida" | "ninguna") : "completa",
        dependientes: Math.round(num(input.dependientes) * 2) / 2,
        allowancesDeduccion: Math.floor(num(input.allowances_deduccion)),
        veterano: input.veterano === true,
        deduccionEspecial: input.deduccion_especial === true,
        retencionAdicional: 0,
        deduccionMedico: 0,
        aporte401k: 0,
        esChofer: false,
        exentoSinot: false,
        jovenExento: input.joven_exento === true,
      };
      const lin = calcularEmpleado(
        emp,
        { horasRegulares: tipoNom === "hora" ? num(input.horas_regulares) : undefined, horasExtra: num(input.horas_extra) },
        { bruto: 0, sinotBase: 0, sutaBase: 0, futaBase: 0 },
        cargados.valores,
        cargados.tramos,
        cfgNom
      );
      const mm = (n: number) => `$${n.toFixed(2)}`;
      const patronal = lin.ssPat + lin.medicarePat + lin.futa + lin.suta + lin.sinotPat + lin.cfse;
      const periodos = PERIODOS_POR_ANIO[emp.frecuencia];
      return {
        ok: true,
        message:
          `Estimado de UN periodo ${frecNom} (${entidadesNom[0].name}, principio de año, sin acumulados previos; no se guardó nada):\n` +
          `- Bruto: ${mm(lin.bruto)}\n` +
          `- Retenciones al empleado: Seguro Social ${mm(lin.ssEmp)}, Medicare ${mm(lin.medicareEmp + lin.medicareAdic)}, Hacienda ${mm(lin.hacienda)}, SINOT ${mm(lin.sinotEmp)}\n` +
          `- Neto que cobra: ${mm(lin.neto)}\n` +
          `- Costo patronal adicional: FICA ${mm(lin.ssPat + lin.medicarePat)}, SUTA ${mm(lin.suta)}, FUTA ${mm(lin.futa)}, SINOT ${mm(lin.sinotPat)}, CFSE ${mm(lin.cfse)} = ${mm(patronal)}\n` +
          `- Costo total para el patrono este periodo: ${mm(lin.bruto + patronal)} (aprox. ${mm((lin.bruto + patronal) * periodos)} al año; SUTA/FUTA/SINOT tienen tope anual, así que luego baja el costo patronal por periodo).\n` +
          (cargados.porConfirmar.length > 0
            ? `AVISO: estas tasas están "por confirmar" con el contable: ${cargados.porConfirmar.join(", ")}. Es un ESTIMADO.`
            : "") +
          (lin.advertencias.length ? `\nNotas: ${lin.advertencias.join(" ")}` : ""),
      };
    }

    case "listar_seguimientos_pendientes": {
      // "Seguimientos de clientes" (24 sept 2026) — ver comentario grande en
      // factura-detalle.tsx y migración 0095. Mismo criterio que
      // reporte_ingresos_por_cliente: sin alcance "Personal" (Facturación es
      // exclusivamente de negocio), default a todas las entidades juntas.
      let alcanceSeg = await resolverAlcanceTransacciones(
        supabase,
        ownerId,
        typeof input.entidad_nombre === "string" ? input.entidad_nombre : null
      );
      if (!alcanceSeg.ok) return { ok: false, message: alcanceSeg.message };
      if (alcanceSeg.modo === "personal" && typeof input.entidad_nombre !== "string") {
        alcanceSeg = { ok: true, modo: "todas", entityId: null, alcanceLabel: "todas las entidades de negocio" };
      }

      let querySeg = supabase
        .from("seguimientos_clientes")
        .select("id, fecha_proximo, estado, notas, clients(name, telefono, address), services(nombre), technicians(name)")
        .eq("owner_id", ownerId)
        .in("estado", ["pendiente", "contactado", "agendado"])
        .order("fecha_proximo", { ascending: true });
      if (alcanceSeg.modo === "entidad") querySeg = querySeg.eq("entity_id", alcanceSeg.entityId);

      const { data: seguimientosData, error: seguimientosDataError } = await querySeg;
      if (seguimientosDataError) return { ok: false, message: `No se pudo revisar los seguimientos: ${seguimientosDataError.message}` };
      if (!seguimientosData || seguimientosData.length === 0) {
        return { ok: true, message: `No hay seguimientos pendientes en ${alcanceSeg.alcanceLabel}.` };
      }

      const hoySeg = fechaHoyPR();
      const lineasSeg = seguimientosData.map((s) => {
        const clienteJoin = Array.isArray(s.clients) ? s.clients[0] : s.clients;
        const servicioJoin = Array.isArray(s.services) ? s.services[0] : s.services;
        const tecnicoJoin = Array.isArray((s as any).technicians) ? (s as any).technicians[0] : (s as any).technicians;
        const vencidoSeg = (s.fecha_proximo as string) < hoySeg;
        const cuando = vencidoSeg ? `VENCIDO desde ${s.fecha_proximo}` : `le toca el ${s.fecha_proximo}`;
        return (
          `- ${clienteJoin?.name ?? "Cliente"} — ${servicioJoin?.nombre ?? "servicio"}, ${cuando}` +
          `${clienteJoin?.telefono ? `, tel. ${clienteJoin.telefono}` : ""}` +
          `${clienteJoin?.address ? `, dirección: ${clienteJoin.address}` : ""}` +
          `${s.estado !== "pendiente" ? ` [${s.estado}]` : ""}` +
          `${tecnicoJoin?.name ? `, asignado a ${tecnicoJoin.name}` : ""}` +
          `${s.notas ? `, nota: "${s.notas}"` : ""}`
        );
      });

      return { ok: true, message: `Seguimientos pendientes en ${alcanceSeg.alcanceLabel} (${seguimientosData.length}):\n${lineasSeg.join("\n")}` };
    }

    case "actualizar_seguimiento_estado": {
      const clienteBuscado = String(input.cliente_nombre ?? "").trim();
      const nuevoEstadoSegCrudo = typeof input.nuevo_estado === "string" ? input.nuevo_estado.trim() : "";
      const notaSeg = typeof input.nota === "string" && input.nota.trim() ? input.nota.trim() : null;
      // "Pendiente (nota)" desde el chat (24 sept 2026) — nuevo_estado es
      // opcional: si el usuario solo dejó una nota sin resolver nada (ej.
      // "está de viaje, llamar la próxima semana"), se omite y el
      // seguimiento se queda en el estado que ya tenía.
      if (nuevoEstadoSegCrudo && !["contactado", "agendado", "completado", "descartado"].includes(nuevoEstadoSegCrudo)) {
        return { ok: false, message: `Estado inválido: "${nuevoEstadoSegCrudo}".` };
      }
      if (!clienteBuscado || (!nuevoEstadoSegCrudo && !notaSeg)) {
        return { ok: false, message: "Falta el cliente y al menos un nuevo estado o una nota para actualizar el seguimiento." };
      }
      const servicioBuscado = typeof input.servicio_nombre === "string" ? input.servicio_nombre.trim() : "";

      const { data: candidatosSeg, error: buscarSegError } = await supabase
        .from("seguimientos_clientes")
        .select("id, notas, clients(name), services(nombre)")
        .eq("owner_id", ownerId)
        .in("estado", ["pendiente", "contactado", "agendado"]);
      if (buscarSegError) return { ok: false, message: `No se pudo buscar el seguimiento: ${buscarSegError.message}` };

      const normalizadaCliente = clienteBuscado.toLowerCase();
      let matches = (candidatosSeg ?? []).filter((s) => {
        const clienteJoin = Array.isArray(s.clients) ? s.clients[0] : s.clients;
        return (clienteJoin?.name ?? "").toLowerCase().includes(normalizadaCliente);
      });
      if (servicioBuscado) {
        const normalizadaServicio = servicioBuscado.toLowerCase();
        matches = matches.filter((s) => {
          const servicioJoin = Array.isArray(s.services) ? s.services[0] : s.services;
          return (servicioJoin?.nombre ?? "").toLowerCase().includes(normalizadaServicio);
        });
      }

      if (matches.length === 0) {
        return { ok: false, message: `No encontré ningún seguimiento pendiente parecido a "${clienteBuscado}".` };
      }
      if (matches.length > 1) {
        const nombres = matches.map((s) => {
          const clienteJoin = Array.isArray(s.clients) ? s.clients[0] : s.clients;
          const servicioJoin = Array.isArray(s.services) ? s.services[0] : s.services;
          return `${clienteJoin?.name ?? "?"} (${servicioJoin?.nombre ?? "?"})`;
        });
        return {
          ok: false,
          message: `Hay varios seguimientos parecidos a "${clienteBuscado}" (${nombres.join(", ")}). Pídele al usuario que aclare cuál (o el servicio).`,
        };
      }

      // Reprogramar fecha opcional (24 sept 2026, pedido de Joel) — VICTOR ya
      // calculó la fecha real a partir de "la semana que viene"/etc. en el
      // texto libre; aquí solo se valida el formato YYYY-MM-DD.
      const nuevaFechaSegCrudo = typeof input.nueva_fecha === "string" ? input.nueva_fecha.trim() : "";
      const fechaValida = /^\d{4}-\d{2}-\d{2}$/.test(nuevaFechaSegCrudo) ? nuevaFechaSegCrudo : null;

      const seguimientoObjetivo = matches[0];
      const { error: updateSegError } = await supabase
        .from("seguimientos_clientes")
        .update({
          ...(nuevoEstadoSegCrudo ? { estado: nuevoEstadoSegCrudo } : {}),
          // La nota reemplaza a la anterior (mismo comportamiento que el
          // botón "Pendiente (nota)"/"Editar nota" del portal) — no se
          // acumula histórico.
          ...(notaSeg ? { notas: notaSeg } : {}),
          ...(fechaValida ? { fecha_proximo: fechaValida } : {}),
          updated_at: new Date().toISOString(),
        })
        .eq("id", seguimientoObjetivo.id);
      if (updateSegError) return { ok: false, message: `No se pudo actualizar el seguimiento: ${updateSegError.message}` };

      const clienteJoinObjetivo = Array.isArray(seguimientoObjetivo.clients) ? seguimientoObjetivo.clients[0] : seguimientoObjetivo.clients;
      const nombreClienteObjetivo = clienteJoinObjetivo?.name ?? clienteBuscado;
      const sufijoFecha = fechaValida ? `, reprogramado para ${fechaValida}` : "";
      if (nuevoEstadoSegCrudo) {
        return { ok: true, message: `Seguimiento de "${nombreClienteObjetivo}" actualizado a "${nuevoEstadoSegCrudo}"${notaSeg ? ", con nota guardada" : ""}${sufijoFecha}.` };
      }
      return { ok: true, message: `Nota guardada en el seguimiento de "${nombreClienteObjetivo}"${sufijoFecha} — se queda activo, listo para reintentar.` };
    }

    case "reporte_pagos_contratistas": {
      // 7 sept 2026, mismo hueco reportado por Joel — VICTOR tampoco veía
      // NADA del módulo Pagos (vendors/vendor_retenciones). Mismo cálculo
      // exacto que ReportesTab de pagos-portal.tsx (y su export CSV/PDF):
      // agrupa por contratista sumando gross_amount/retention_amount/net_paid.
      let alcance = await resolverAlcanceTransacciones(
        supabase,
        ownerId,
        typeof input.entidad_nombre === "string" ? input.entidad_nombre : null
      );
      if (!alcance.ok) return { ok: false, message: alcance.message };
      if (alcance.modo === "personal" && typeof input.entidad_nombre !== "string") {
        alcance = { ok: true, modo: "todas", entityId: null, alcanceLabel: "todas las entidades de negocio" };
      }

      const hoy = new Date();
      const desde =
        typeof input.desde === "string" && input.desde.trim()
          ? input.desde.trim()
          : new Date(hoy.getFullYear(), hoy.getMonth(), 1).toISOString().slice(0, 10);
      const hasta =
        typeof input.hasta === "string" && input.hasta.trim() ? input.hasta.trim() : hoy.toISOString().slice(0, 10);

      const vendorNombre = typeof input.vendor_nombre === "string" ? input.vendor_nombre.trim() : "";
      let vendorIds: string[] | null = null;
      if (vendorNombre) {
        const { data: vendorsMatch, error: vendorError } = await supabase
          .from("vendors")
          .select("id, name")
          .eq("owner_id", ownerId)
          .ilike("name", `%${vendorNombre}%`);
        if (vendorError) return { ok: false, message: `No se pudo buscar el contratista: ${vendorError.message}` };
        if (!vendorsMatch || vendorsMatch.length === 0) {
          return { ok: true, message: `No encontré ningún contratista parecido a "${vendorNombre}".` };
        }
        vendorIds = vendorsMatch.map((v) => v.id);
      }

      let query = supabase
        .from("vendor_retenciones")
        .select("vendor_id, gross_amount, retention_amount, net_paid, period_end, created_at, vendors(name, tax_id)")
        .eq("owner_id", ownerId)
        .gte("period_end", desde)
        .lte("period_end", hasta);
      if (alcance.modo === "entidad") query = query.eq("entity_id", alcance.entityId);
      if (vendorIds) query = query.in("vendor_id", vendorIds);

      const { data: retenciones, error: retencionesError } = await query;
      if (retencionesError) return { ok: false, message: `No se pudo calcular el reporte: ${retencionesError.message}` };

      if (!retenciones || retenciones.length === 0) {
        return { ok: true, message: `No hay pagos a contratistas registrados entre ${desde} y ${hasta} en ${alcance.alcanceLabel}.` };
      }

      const porContratista = new Map<string, { nombre: string; bruto: number; retenido: number; neto: number; count: number }>();
      for (const r of retenciones as unknown as {
        vendor_id: string;
        gross_amount: number;
        retention_amount: number;
        net_paid: number;
        vendors: { name: string; tax_id: string | null } | null;
      }[]) {
        const nombre = r.vendors?.name ?? "Contratista eliminado";
        const actual = porContratista.get(r.vendor_id) ?? { nombre, bruto: 0, retenido: 0, neto: 0, count: 0 };
        actual.bruto += Number(r.gross_amount);
        actual.retenido += Number(r.retention_amount);
        actual.neto += Number(r.net_paid);
        actual.count += 1;
        porContratista.set(r.vendor_id, actual);
      }

      const ranking = [...porContratista.values()].sort((a, b) => b.retenido - a.retenido);
      const totalBruto = ranking.reduce((s, c) => s + c.bruto, 0);
      const totalRetenido = ranking.reduce((s, c) => s + c.retenido, 0);
      const totalNeto = ranking.reduce((s, c) => s + c.neto, 0);

      const lineas = ranking.map(
        (c) => `- ${c.nombre} — Bruto $${c.bruto.toFixed(2)}, Retenido $${c.retenido.toFixed(2)}, Neto $${c.neto.toFixed(2)} (${c.count} pago(s))`
      );

      // Fix (19 sept 2026, bug real reportado por Joel): VICTOR vio un lote
      // ACH de $4,043.86 salir del banco un día y lo trató como si fuera un
      // monto FIJO de nómina que se repite cada 2 semanas, cuando en
      // realidad es la suma variable de varios pagos de Pagos ejecutados
      // ese mismo día (contratistas + el draw del dueño), y el monto cambia
      // según a quién se le pague ese ciclo. Se añade aquí el desglose
      // INDIVIDUAL fecha por fecha (no solo agregado por contratista) para
      // que VICTOR pueda explicar exactamente qué compone un depósito/lote
      // bancario específico en vez de adivinar un patrón.
      const detalleIndividual = (retenciones as unknown as {
        vendor_id: string;
        net_paid: number;
        created_at: string;
        vendors: { name: string; tax_id: string | null } | null;
      }[])
        .slice()
        .sort((a, b) => a.created_at.localeCompare(b.created_at))
        .map((r) => `${(r.created_at || "").slice(0, 10)} — ${r.vendors?.name ?? "Contratista eliminado"}: neto $${Number(r.net_paid).toFixed(2)}`)
        .join("; ");

      return {
        ok: true,
        message:
          `Pagos a contratistas entre ${desde} y ${hasta} (${alcance.alcanceLabel}): Bruto $${totalBruto.toFixed(2)}, ` +
          `Retenido (crédito para remesar) $${totalRetenido.toFixed(2)}, Neto pagado $${totalNeto.toFixed(2)}.\n\n` +
          `Por contratista:\n${lineas.join("\n")}\n\n` +
          `Detalle individual por fecha (usa esto para explicar qué compone un depósito/lote bancario de una fecha específica — filtra por la fecha exacta que te interese, no asumas un patrón fijo): ${detalleIndividual}\n\n` +
          `REGLA DURA: la nómina/los pagos a contratistas y el draw del dueño se ejecutan MANUALMENTE desde Pagos, no siguen un monto fijo automático — el usuario decide cada vez a quién paga y cuánto se asigna a sí mismo. NUNCA extrapoles un "monto de nómina" futuro a partir del patrón de montos bancarios pasados (ej. "la próxima corrida será ~$X"). Si el usuario pregunta cuánto será la próxima corrida de pago, dile que eso lo define él mismo cuando la ejecute, y ofrécete a calcular el impacto en cash una vez él te dé el monto real. Tampoco confundas el TOTAL pagado a todos (contratistas + dueño) con lo que le queda a el dueño — son cosas distintas.`,
      };
    }

    case "proyeccion_margen_negocio": {
      // 7 sept 2026 — Joel: "no me dice dónde queda el margen si cobro esos
      // $2,333" — hueco real: nadie combinaba las cuentas por cobrar
      // pendientes de Facturación con el ritmo de gasto real del negocio
      // para proyectar el margen resultante. Mismo cálculo de proyección de
      // fin de año que usa el bloque "Resumen financiero" de cada turno
      // (app/api/victor/route.ts: ritmo diario real YTD * días restantes
      // del año), pero aquí SUMÁNDOLE lo que aún falta por cobrar de
      // Facturación, que ese resumen no incluye porque es efectivo YTD, no
      // facturado.
      const nombrePista = typeof input.entidad_nombre === "string" ? input.entidad_nombre.trim() : "";
      const { data: entidadesActivas, error: errorEntidades } = await supabase
        .from("business_entities")
        .select("id, name")
        .eq("owner_id", ownerId)
        .eq("active", true);
      if (errorEntidades) return { ok: false, message: `No se pudo buscar las entidades de negocio: ${errorEntidades.message}` };
      if (!entidadesActivas || entidadesActivas.length === 0) {
        return {
          ok: false,
          message: "El usuario no tiene ninguna entidad de negocio configurada todavía — esta proyección es exclusivamente de negocio.",
        };
      }

      let entidadesObjetivo = entidadesActivas;
      let alcanceLabel = "todas las entidades de negocio";
      const normalizadaPista = nombrePista
        .normalize("NFD")
        .replace(/[̀-ͯ]/g, "")
        .toLowerCase();
      if (nombrePista && !["todas", "todo", "todas las entidades", "todo el negocio"].includes(normalizadaPista)) {
        const match = entidadesActivas.filter((e) => e.name.toLowerCase().includes(normalizadaPista));
        if (match.length === 0) {
          return {
            ok: false,
            message: `No encontré ninguna entidad de negocio activa parecida a "${nombrePista}". Las entidades activas son: ${entidadesActivas.map((e) => e.name).join(", ")}.`,
          };
        }
        if (match.length > 1) {
          return {
            ok: false,
            message: `Hay varias entidades parecidas a "${nombrePista}" (${match.map((e) => e.name).join(", ")}). Pídele al usuario que aclare cuál.`,
          };
        }
        entidadesObjetivo = match;
        alcanceLabel = match[0].name;
      }
      const idsObjetivo = entidadesObjetivo.map((e) => e.id);

      const hoyStrLocal = fechaHoyPR();
      const [anioActualStrLocal] = hoyStrLocal.split("-");
      const anioActualLocal = Number(anioActualStrLocal);
      const inicioAñoStrLocal = `${anioActualStrLocal}-01-01`;
      const MS_POR_DIA = 24 * 60 * 60 * 1000;
      const inicioAñoUTC = new Date(`${inicioAñoStrLocal}T00:00:00Z`).getTime();
      const finAñoExclusivoUTC = new Date(`${anioActualLocal + 1}-01-01T00:00:00Z`).getTime();
      const hoyUTC = new Date(`${hoyStrLocal}T00:00:00Z`).getTime();
      const diasEnAño = Math.round((finAñoExclusivoUTC - inicioAñoUTC) / MS_POR_DIA);
      const diasTranscurridosAño = Math.max(1, Math.round((hoyUTC - inicioAñoUTC) / MS_POR_DIA) + 1);
      const diasRestantesAño = Math.max(0, diasEnAño - diasTranscurridosAño);

      const { data: transYTD, error: txError } = await supabase
        .from("transactions")
        .select("amount, tipo_flujo, entity_id")
        .eq("owner_id", ownerId)
        .eq("es_duplicada", false)
        .in("entity_id", idsObjetivo)
        .gte("fecha", inicioAñoStrLocal)
        .lte("fecha", hoyStrLocal);
      if (txError) return { ok: false, message: `No se pudo calcular la proyección: ${txError.message}` };

      const filasTx = transYTD ?? [];
      const ingresoYTD = filasTx.reduce((s, t) => (t.tipo_flujo === "ingreso" ? s + Math.abs(Number(t.amount)) : s), 0);
      const gastoYTD = filasTx.reduce((s, t) => (t.tipo_flujo === "gasto" ? s + Math.abs(Number(t.amount)) : s), 0);
      const ritmoDiarioIngreso = ingresoYTD / diasTranscurridosAño;
      const ritmoDiarioGasto = gastoYTD / diasTranscurridosAño;
      const ingresoProyectado = ingresoYTD + ritmoDiarioIngreso * diasRestantesAño;
      const gastoProyectado = gastoYTD + ritmoDiarioGasto * diasRestantesAño;
      const margenYTD = ingresoYTD - gastoYTD;
      const margenProyectado = ingresoProyectado - gastoProyectado;

      // Cuentas por cobrar pendientes (Facturación).
      // Fix (17 sept 2026, mismo bug que reporte_ingresos_por_cliente reportado
      // por Joel): NO se deriva como Facturado(bruto)-Cobrado(neto) porque eso
      // deja exactamente el monto de la retención como "pendiente" en facturas
      // ya pagadas al 100%. Se calcula el pendiente REAL factura por factura:
      // $0 si está pagada, si no total NETO (ya sin retención) menos depósito.
      // Tampoco se restringe por fecha — se incluye CUALQUIER factura no-borrador
      // pendiente sin importar cuándo se emitió.
      const { data: facturas, error: facturasError } = await supabase
        .from("invoices")
        .select("subtotal, total, deposito_monto, estado, entity_id")
        .eq("owner_id", ownerId)
        .neq("estado", "borrador")
        .in("entity_id", idsObjetivo);
      if (facturasError) return { ok: false, message: `No se pudo calcular las cuentas por cobrar: ${facturasError.message}` };

      function pendienteRealDeFacturaProyeccion(f: { estado: string; total: number; deposito_monto: number | null }): number {
        if (f.estado === "pagada") return 0;
        return Math.max(0, Number(f.total) - Number(f.deposito_monto ?? 0));
      }

      const pendienteCobrar = (facturas ?? []).reduce((s, f) => s + pendienteRealDeFacturaProyeccion(f), 0);

      const margenSiCobraPendiente = margenYTD + pendienteCobrar;
      const margenProyectadoConPendiente = margenProyectado + pendienteCobrar;

      // Cash real hoy en las cuentas líquidas (depository) de esta entidad.
      // Fix (19 sept 2026, bug real reportado por Joel): VICTOR le presentó
      // "$6,696.34 de margen" como si fuera plata disponible en el banco, y
      // Joel tenía $2,658.90 reales en la cuenta. "Margen" es ganancia
      // contable acumulada del año (ingreso - gasto), NO el saldo de hoy —
      // ya se ha ido gastando/transfiriendo durante el año. Se trae el cash
      // real aquí mismo para que VICTOR nunca tenga que adivinar ni mezclar
      // los dos conceptos.
      const [{ data: plaidCash }, { data: manualCash }] = await Promise.all([
        supabase
          .from("plaid_accounts")
          .select("current_balance, type, entity_id")
          .eq("owner_id", ownerId)
          .in("entity_id", idsObjetivo)
          .eq("type", "depository"),
        supabase
          .from("manual_accounts")
          .select("current_balance, type, entity_id")
          .eq("owner_id", ownerId)
          .in("entity_id", idsObjetivo)
          .eq("type", "depository"),
      ]);
      const cashReal =
        (plaidCash ?? []).reduce((s, c) => s + Number(c.current_balance || 0), 0) +
        (manualCash ?? []).reduce((s, c) => s + Number(c.current_balance || 0), 0);

      return {
        ok: true,
        message:
          `Proyección de margen para ${alcanceLabel} (año ${anioActualStrLocal}):\n` +
          `- CASH REAL disponible hoy en cuentas de banco: $${cashReal.toFixed(2)}. Este es el único número que representa dinero que existe hoy en el banco.\n` +
          `- Margen YTD (ganancia contable acumulada del año = dinero que ENTRÓ menos dinero que SALIÓ del banco, según las transacciones registradas): Ingreso $${ingresoYTD.toFixed(2)}, Gasto $${gastoYTD.toFixed(2)}, Margen $${margenYTD.toFixed(2)}. ESTO NO ES SALDO DISPONIBLE — es cuánto ganó el negocio en lo que va del año, y esa ganancia ya se fue gastando/transfiriendo/pagando cosas durante el año, por eso casi nunca coincide con el cash real de arriba.\n` +
          `- Nota sobre la fuente del Ingreso YTD: este número sale de transacciones bancarias reales (dinero que efectivamente tocó la cuenta), NO del módulo de Facturación. Puede no coincidir con "Cobrado" de Facturación (que refleja facturas marcadas como pagadas manualmente) — son dos fuentes distintas y es normal que difieran. Si el usuario pregunta específicamente por facturación (cuánto ha facturado o cobrado por cliente), usa reporte_ingresos_por_cliente en vez de este número.\n` +
          `- Cuentas por cobrar pendientes (cartera completa, netas de retención, cualquier fecha de emisión): $${pendienteCobrar.toFixed(2)}.\n` +
          `- Si cobra TODO lo pendiente hoy, el margen YTD quedaría en $${margenSiCobraPendiente.toFixed(2)} (de nuevo, esto es margen contable, no cash — el cash real subiría en $${pendienteCobrar.toFixed(2)} desde $${cashReal.toFixed(2)} cuando eso se cobre).\n` +
          `- Proyección a fin de año (ritmo real de ingreso/gasto de los últimos ${diasTranscurridosAño} días, sin contar el pendiente): ` +
          `Ingreso $${ingresoProyectado.toFixed(2)}, Gasto $${gastoProyectado.toFixed(2)}, Margen $${margenProyectado.toFixed(2)}.\n` +
          `- Proyección a fin de año SUMANDO el cobro del pendiente: Margen $${margenProyectadoConPendiente.toFixed(2)}.\n\n` +
          `Aclárale al usuario que la proyección de fin de año asume que el ritmo de ingreso/gasto de lo que va del año se mantiene igual — ` +
          `es un estimado, no una promesa, y que el pendiente por cobrar solo se hace realidad si el cliente efectivamente paga. ` +
          `IMPORTANTE: el monto de "Cuentas por cobrar pendientes" ya viene correcto (neto de retención, solo facturas no pagadas, de cualquier fecha) — no lo recalcules restando Facturado-Cobrado. ` +
          `REGLA DURA: si el usuario pregunta cuánto puede gastar, sacar, o asignarse hoy, la respuesta SIEMPRE se basa en CASH REAL ($${cashReal.toFixed(2)}) menos lo que falte por pagar antes de esa fecha — NUNCA en el margen ni en ninguna proyección. El margen sirve para hablar de qué tan rentable es el negocio, no de qué tanto dinero hay disponible ahora mismo.`,
      };
    }

    case "guardar_patron_recurrente": {
      const tipo = input.tipo === "ingreso" || input.tipo === "gasto" ? input.tipo : null;
      const contraparte = typeof input.contraparte === "string" ? input.contraparte.trim() : "";
      const frecuenciaInput = String(input.frecuencia ?? "");
      const frecuencia = ["mensual", "quincenal", "semanal", "personalizado"].includes(frecuenciaInput) ? frecuenciaInput : null;
      if (!tipo || !contraparte || !frecuencia) {
        return { ok: false, message: "Faltan datos — necesito tipo ('ingreso'/'gasto'), contraparte, y frecuencia para guardar el patrón." };
      }

      const alcance = await resolverAlcanceTransacciones(
        supabase,
        ownerId,
        typeof input.entidad_nombre === "string" ? input.entidad_nombre : null
      );
      if (!alcance.ok) return alcance;
      if (alcance.modo === "todas") {
        return {
          ok: false,
          message:
            "Un patrón recurrente pertenece a UNA sola entidad (o a Personal) — pregúntale al usuario a cuál de sus entidades aplica y vuelve a llamar con ese nombre en entidad_nombre.",
        };
      }
      const entityId = alcance.entityId;

      const estadoInput = String(input.estado ?? "");
      const estado = ["confirmado", "sugerido", "descartado"].includes(estadoInput) ? estadoInput : "confirmado";
      const fuente = estado === "sugerido" ? "detectado_automatico" : "usuario_dijo";

      const montoEsperado = typeof input.monto_esperado === "number" ? input.monto_esperado : null;
      const montoMin = typeof input.monto_min === "number" ? input.monto_min : null;
      const montoMax = typeof input.monto_max === "number" ? input.monto_max : null;
      const diaMes = typeof input.dia_mes_esperado === "number" ? Math.round(input.dia_mes_esperado) : null;
      const diaMesAdicional = typeof input.dias_mes_adicional === "number" ? Math.round(input.dias_mes_adicional) : null;
      const descripcion = typeof input.descripcion === "string" ? input.descripcion.trim() || null : null;
      const notas = typeof input.notas === "string" ? input.notas.trim() || null : null;

      // Busca un patrón muy parecido ya guardado (misma entidad/Personal, mismo
      // tipo, contraparte parecida) para actualizarlo en vez de duplicarlo.
      const { data: existentes, error: buscarError } = entityId
        ? await supabase.from("patrones_recurrentes").select("id, contraparte").eq("owner_id", ownerId).eq("tipo", tipo).eq("entity_id", entityId)
        : await supabase.from("patrones_recurrentes").select("id, contraparte").eq("owner_id", ownerId).eq("tipo", tipo).is("entity_id", null);
      if (buscarError) return { ok: false, message: `No se pudo guardar el patrón: ${buscarError.message}` };

      const contraparteNorm = contraparte.toLowerCase();
      const parecido = (existentes ?? []).find(
        (p) =>
          p.contraparte.toLowerCase() === contraparteNorm ||
          p.contraparte.toLowerCase().includes(contraparteNorm) ||
          contraparteNorm.includes(p.contraparte.toLowerCase())
      );

      const campos = {
        owner_id: ownerId,
        entity_id: entityId,
        tipo,
        contraparte,
        descripcion,
        monto_esperado: montoEsperado,
        monto_min: montoMin,
        monto_max: montoMax,
        frecuencia,
        dia_mes_esperado: diaMes,
        dias_mes_adicional: diaMesAdicional,
        notas,
        estado,
        fuente,
      };

      const montoTxt = montoEsperado != null ? `, ~$${montoEsperado.toFixed(2)}` : "";
      if (parecido) {
        const { error: updateError } = await supabase.from("patrones_recurrentes").update(campos).eq("id", parecido.id);
        if (updateError) return { ok: false, message: `No se pudo actualizar el patrón: ${updateError.message}` };
        return {
          ok: true,
          message: `Patrón actualizado: ${contraparte} (${tipo}, ${frecuencia}${montoTxt}) bajo ${alcance.alcanceLabel}, estado ${estado}.`,
        };
      }

      const { error: insertError } = await supabase.from("patrones_recurrentes").insert(campos);
      if (insertError) return { ok: false, message: `No se pudo guardar el patrón: ${insertError.message}` };
      return {
        ok: true,
        message: `Patrón guardado: ${contraparte} (${tipo}, ${frecuencia}${montoTxt}) bajo ${alcance.alcanceLabel}, estado ${estado}.`,
      };
    }

    case "listar_patrones_recurrentes": {
      const alcance = await resolverAlcanceTransacciones(
        supabase,
        ownerId,
        typeof input.entidad_nombre === "string" ? input.entidad_nombre : null
      );
      if (!alcance.ok) return alcance;
      const incluirSugeridos = input.incluir_sugeridos === true;
      const estados = incluirSugeridos ? ["confirmado", "sugerido"] : ["confirmado"];

      const baseSelect = "tipo, contraparte, monto_esperado, monto_min, monto_max, frecuencia, dia_mes_esperado, dias_mes_adicional, estado, notas";
      const { data: patrones, error } =
        alcance.modo === "personal"
          ? await supabase.from("patrones_recurrentes").select(baseSelect).eq("owner_id", ownerId).in("estado", estados).is("entity_id", null).order("tipo")
          : alcance.modo === "entidad"
          ? await supabase.from("patrones_recurrentes").select(baseSelect).eq("owner_id", ownerId).in("estado", estados).eq("entity_id", alcance.entityId).order("tipo")
          : await supabase.from("patrones_recurrentes").select(baseSelect).eq("owner_id", ownerId).in("estado", estados).order("tipo");
      if (error) return { ok: false, message: `No se pudieron traer los patrones: ${error.message}` };

      if (!patrones || patrones.length === 0) {
        return {
          ok: true,
          message: `No hay patrones recurrentes guardados todavía para ${alcance.alcanceLabel}. Si el usuario te acaba de contar uno en conversación, guárdalo de inmediato con guardar_patron_recurrente. Si nunca has revisado su historial de transacciones para buscar patrones, puedes usar detectar_patrones_recurrentes.`,
        };
      }

      const lineas = patrones.map((p) => {
        const montoTxt =
          p.monto_min != null && p.monto_max != null && p.monto_min !== p.monto_max
            ? `$${Number(p.monto_min).toFixed(2)}-$${Number(p.monto_max).toFixed(2)}`
            : p.monto_esperado != null
            ? `$${Number(p.monto_esperado).toFixed(2)}`
            : "monto no especificado";
        const diaTxt = p.dia_mes_esperado
          ? p.dias_mes_adicional
            ? `días ${p.dia_mes_esperado} y ${p.dias_mes_adicional} de cada mes`
            : `día ${p.dia_mes_esperado} de cada mes`
          : "";
        const etiquetaEstado = p.estado === "sugerido" ? " [SUGERIDO — sin confirmar aún]" : "";
        return `- ${p.tipo === "ingreso" ? "Ingreso" : "Gasto"}: ${p.contraparte} — ${montoTxt}, ${p.frecuencia}${diaTxt ? `, ${diaTxt}` : ""}${etiquetaEstado}`;
      });

      return {
        ok: true,
        message: `Patrones recurrentes de ${alcance.alcanceLabel}:\n${lineas.join("\n")}\n\nUsa estos patrones para responder preguntas de cash flow/draw/nómina en vez de recalcular todo desde cero cada vez. Los marcados [SUGERIDO] todavía no los ha confirmado el usuario — pregúntale antes de tratarlos como un hecho.`,
      };
    }

    case "detectar_patrones_recurrentes": {
      const alcance = await resolverAlcanceTransacciones(
        supabase,
        ownerId,
        typeof input.entidad_nombre === "string" ? input.entidad_nombre : null
      );
      if (!alcance.ok) return alcance;
      if (alcance.modo === "todas") {
        return {
          ok: false,
          message: "Detecta patrones de a una entidad (o Personal) a la vez — no mandes entidad_nombre para Personal, o manda el nombre de UNA entidad específica.",
        };
      }
      const entityId = alcance.entityId;

      const hoyStr = fechaHoyPR();
      const desdeDate = new Date(`${hoyStr}T00:00:00Z`);
      desdeDate.setUTCMonth(desdeDate.getUTCMonth() - 4);
      const desdeStr = desdeDate.toISOString().slice(0, 10);

      const { data: transacciones, error: txError } = entityId
        ? await supabase
            .from("transactions")
            .select("description_raw, amount, fecha, tipo_flujo")
            .eq("owner_id", ownerId)
            .eq("entity_id", entityId)
            .eq("es_duplicada", false)
            .in("tipo_flujo", ["ingreso", "gasto"])
            .gte("fecha", desdeStr)
        : await supabase
            .from("transactions")
            .select("description_raw, amount, fecha, tipo_flujo")
            .eq("owner_id", ownerId)
            .is("entity_id", null)
            .eq("es_duplicada", false)
            .in("tipo_flujo", ["ingreso", "gasto"])
            .gte("fecha", desdeStr);
      if (txError) return { ok: false, message: `No se pudo revisar las transacciones: ${txError.message}` };
      if (!transacciones || transacciones.length === 0) {
        return { ok: true, message: `No hay transacciones en los últimos 4 meses para ${alcance.alcanceLabel} — no se puede detectar ningún patrón todavía.` };
      }

      // Normaliza la descripción para agrupar variantes del mismo comercio/
      // pagador (quita secuencias largas de dígitos — casi siempre números de
      // referencia/confirmación que cambian cada vez — y espacios de más).
      function normalizar(desc: string): string {
        return desc
          .toUpperCase()
          .replace(/\d{3,}/g, "")
          .replace(/[^A-Z0-9 ]/g, " ")
          .replace(/\s+/g, " ")
          .trim();
      }

      type Grupo = { claveNorm: string; tipo: string; ejemploDesc: string; montos: number[]; fechas: string[] };
      const grupos = new Map<string, Grupo>();
      for (const t of transacciones) {
        const desc = String(t.description_raw ?? "").trim();
        if (!desc) continue;
        const norm = normalizar(desc);
        if (!norm || norm.length < 3) continue;
        const clave = `${t.tipo_flujo}::${norm}`;
        if (!grupos.has(clave)) grupos.set(clave, { claveNorm: norm, tipo: String(t.tipo_flujo), ejemploDesc: desc, montos: [], fechas: [] });
        const g = grupos.get(clave)!;
        g.montos.push(Math.abs(Number(t.amount)));
        g.fechas.push(String(t.fecha));
      }

      // Candidato real: aparece en 2 o más meses de calendario distintos.
      const candidatos = Array.from(grupos.values()).filter((g) => new Set(g.fechas.map((f) => f.slice(0, 7))).size >= 2);

      if (candidatos.length === 0) {
        return {
          ok: true,
          message: `Revisé las transacciones de los últimos 4 meses de ${alcance.alcanceLabel} y no encontré ningún patrón claro (algo que se repita en 2 o más meses distintos con un monto/comercio parecido).`,
        };
      }

      // No duplicar lo que ya está guardado (mismo tipo + contraparte normalizada).
      const { data: yaGuardados } = entityId
        ? await supabase.from("patrones_recurrentes").select("contraparte, tipo").eq("owner_id", ownerId).eq("entity_id", entityId)
        : await supabase.from("patrones_recurrentes").select("contraparte, tipo").eq("owner_id", ownerId).is("entity_id", null);
      const existentesNorm = new Set((yaGuardados ?? []).map((p) => `${p.tipo}::${normalizar(p.contraparte)}`));

      const nuevos = candidatos
        .filter((g) => !existentesNorm.has(`${g.tipo}::${g.claveNorm}`))
        .map((g) => {
          const montoMin = Math.min(...g.montos);
          const montoMax = Math.max(...g.montos);
          const montoEsperado = g.montos.reduce((s, m) => s + m, 0) / g.montos.length;
          const dias = g.fechas.map((f) => Number(f.slice(8, 10)));
          const diaMes = Math.round(dias.reduce((s, d) => s + d, 0) / dias.length);
          return {
            tipo: g.tipo,
            contraparte: g.ejemploDesc,
            montoEsperado: Math.round(montoEsperado * 100) / 100,
            montoMin: Math.round(montoMin * 100) / 100,
            montoMax: Math.round(montoMax * 100) / 100,
            diaMes,
            vecesVisto: g.montos.length,
          };
        });

      if (nuevos.length === 0) {
        return { ok: true, message: `Revisé de nuevo y todos los patrones que se repiten en ${alcance.alcanceLabel} ya estaban guardados — no hay candidatos nuevos.` };
      }

      const filas = nuevos.map((n) => ({
        owner_id: ownerId,
        entity_id: entityId,
        tipo: n.tipo,
        contraparte: n.contraparte,
        monto_esperado: n.montoEsperado,
        monto_min: n.montoMin,
        monto_max: n.montoMax,
        frecuencia: "mensual",
        dia_mes_esperado: n.diaMes,
        estado: "sugerido",
        fuente: "detectado_automatico",
        notas: `Detectado automáticamente — visto ${n.vecesVisto} veces en los últimos meses.`,
      }));

      const { error: insertError } = await supabase.from("patrones_recurrentes").insert(filas);
      if (insertError) return { ok: false, message: `Encontré patrones pero no los pude guardar: ${insertError.message}` };

      const lista = nuevos
        .map(
          (n) =>
            `- ${n.tipo === "ingreso" ? "Ingreso" : "Gasto"}: ${n.contraparte} — ~$${n.montoEsperado.toFixed(2)} (rango $${n.montoMin.toFixed(2)}-$${n.montoMax.toFixed(2)}), alrededor del día ${n.diaMes} de cada mes`
        )
        .join("\n");

      return {
        ok: true,
        message:
          `Encontré ${nuevos.length} patrón(es) nuevo(s) en ${alcance.alcanceLabel} y los guardé como SUGERIDOS (sin confirmar todavía):\n${lista}\n\n` +
          `REGLA DURA: cuéntaselos al usuario y pídele que confirme cada uno antes de tratarlos como un hecho en cualquier proyección — usa guardar_patron_recurrente con estado 'confirmado' una vez el usuario lo valide. Nunca presentes un patrón 'sugerido' como si ya fuera un hecho conocido.`,
      };
    }

    case "consultar_estrategia_financiera": {
      const tema = String(input.tema ?? "").trim();
      if (!tema) return { ok: false, message: "Falta el tema/nombre/número de la estrategia a consultar." };

      const resultado = buscarEstrategia(tema);
      if (resultado === null) {
        return {
          ok: false,
          message: `No encontré ninguna estrategia parecida a "${tema}" en el catálogo. Revisa la lista de nombres en tu system prompt (sección CATÁLOGO DE ESTRATEGIAS) y prueba con el nombre exacto o el número.`,
        };
      }
      if (Array.isArray(resultado)) {
        return {
          ok: false,
          message: `Hay varias estrategias parecidas a "${tema}" (${resultado.map((e) => `${e.numero}. ${e.titulo}`).join(", ")}). Usa el número exacto para traer la que corresponde.`,
        };
      }
      return { ok: true, message: resultado.texto };
    }

    case "consultar_conocimiento_financiero": {
      const tema = String(input.tema ?? "").trim();
      if (!tema) return { ok: false, message: "Falta el tema/concepto/libro a consultar." };

      const resultado = buscarConocimiento(tema);
      if (resultado === null) {
        return {
          ok: false,
          message: `No encontré ningún concepto o libro parecido a "${tema}". Revisa la lista de temas disponibles en tu system prompt (Academia de VICTOR / Referencias) y prueba con el nombre exacto.`,
        };
      }
      if (Array.isArray(resultado)) {
        return {
          ok: false,
          message: `Hay varios temas parecidos a "${tema}" (${resultado.map((c) => c.titulo).join(", ")}). Usa el nombre exacto para traer el que corresponde.`,
        };
      }
      return { ok: true, message: resultado.texto };
    }

    case "consultar_identidad_cultural": {
      const pais = String(input.pais ?? "").trim();
      if (!pais) return { ok: false, message: "Falta el país a consultar." };

      const resultado = buscarIdentidadCultural(pais);
      if (resultado === null) {
        return {
          ok: false,
          message: `No tengo vocabulario cultural específico para "${pais}" — usa español latinoamericano neutral, sin modismos de ningún país en particular.`,
        };
      }
      if (Array.isArray(resultado)) {
        return {
          ok: false,
          message: `Hay varias coincidencias para "${pais}" (${resultado.map((c) => c.titulo).join(", ")}). Usa el nombre exacto para traer la que corresponde.`,
        };
      }
      return { ok: true, message: resultado.texto };
    }

    case "guardar_perfil_onboarding": {
      // Se llama UNA vez, al terminar de recorrer las preguntas de la
      // Capa 2 (nombre/apodo ya vive en users.full_name vía el formulario
      // de onboarding — aquí solo va lo adicional). Cualquier campo que el
      // usuario no quiso contestar simplemente no se manda.
      const patch: Record<string, unknown> = { perfil_completo: true, updated_at: new Date().toISOString() };
      if (typeof input.apodo === "string" && input.apodo.trim()) patch.apodo = input.apodo.trim();
      if (typeof input.genero === "string" && input.genero.trim()) patch.genero = input.genero.trim();
      if (Number.isFinite(Number(input.edad))) patch.edad = Number(input.edad);
      if (typeof input.situacion === "string" && input.situacion.trim()) patch.situacion = input.situacion.trim();
      if (typeof input.tiene_hijos === "boolean") patch.tiene_hijos = input.tiene_hijos;
      if (typeof input.hijos_detalle === "string" && input.hijos_detalle.trim()) patch.hijos_detalle = input.hijos_detalle.trim();

      const { error } = await supabase.from("user_profiles").update(patch).eq("id", ownerId);
      if (error) return { ok: false, message: `No se pudo guardar el perfil: ${error.message}` };

      // 9 oct 2026 (Joel: "las estimadas solo son para el que trabaja por
      // servicios profesionales; el de nómina todo se le saca del cheque"):
      // el tipo de ingreso del onboarding llena el perfil personal de la
      // tarjeta de impuestos, sin pisar lo que el usuario ya haya ajustado.
      const tipoIngreso = input.tipo_ingreso;
      if (tipoIngreso === "empleado" || tipoIngreso === "cuenta_propia" || tipoIngreso === "corporacion") {
        const { data: existente } = await supabase
          .from("tax_estimate_settings")
          .select("id")
          .eq("owner_id", ownerId)
          .is("entity_id", null)
          .maybeSingle();
        if (!existente) {
          await supabase.from("tax_estimate_settings").insert({ owner_id: ownerId, entity_id: null, tipo: tipoIngreso });
        }
      }
      return { ok: true, message: "Perfil de onboarding guardado." };
    }

    case "consultar_manual": {
      // Manual real de VICTOR CFO, guardado en manual_articulos (migración
      // 0060, 3 sept 2026, pedido de Joel: "hay que hacer un manual de
      // usuario de lo que tenemos y subirlo para que Victor tenga los
      // detalles"). Tabla de lectura pública (no depende de ownerId) — es
      // documentación del producto, no datos del usuario.
      //
      // Búsqueda en DOS pasadas (fix 3 sept 2026 — bug real: Joel preguntó
      // "adm/secre", el keyword "adm" coincidía por ILIKE tanto con
      // "admin-secretaria" (correcto) como con la palabra "administras"
      // dentro del artículo de Cuentas (falso positivo por texto libre), y
      // VICTOR devolvía los dos artículos mezclados sin que tuviera sentido).
      // Primero se busca solo en slug/titulo (nombre real del módulo,
      // coincidencia intencional) — si eso encuentra algo, se usa SOLO eso.
      // Solo si no hay ningún match de slug/titulo se cae al texto libre de
      // resumen/contenido, para preguntas que no nombran el módulo (ej.
      // "checklist 480" → aparece dentro del artículo de Pagos aunque el
      // título no diga "480").
      const tema = String(input.tema ?? "").trim();
      if (!tema) return { ok: false, message: "Falta el tema a buscar en el manual." };

      const palabras = palabrasClave(tema);
      const terminos = palabras.length > 0 ? palabras : [tema.toLowerCase()];

      const orFiltroNombre = terminos.flatMap((p) => [`slug.ilike.%${p}%`, `titulo.ilike.%${p}%`]).join(",");
      let { data: articulos, error } = await supabase
        .from("manual_articulos")
        .select("slug, titulo, contenido")
        .or(orFiltroNombre)
        .limit(3);

      if (!error && (!articulos || articulos.length === 0)) {
        const orFiltroContenido = terminos.flatMap((p) => [`resumen.ilike.%${p}%`, `contenido.ilike.%${p}%`]).join(",");
        ({ data: articulos, error } = await supabase
          .from("manual_articulos")
          .select("slug, titulo, contenido")
          .or(orFiltroContenido)
          .limit(3));
      }

      if (error) return { ok: false, message: `No se pudo buscar en el manual: ${error.message}` };
      if (!articulos || articulos.length === 0) {
        return {
          ok: true,
          message: `No hay ningún artículo del manual sobre "${tema}" todavía — dile al usuario con honestidad que esa parte no está documentada por ahora, en vez de inventar cómo funciona.`,
        };
      }
      if (articulos.length === 1) {
        return { ok: true, message: `${articulos[0].titulo}:\n\n${articulos[0].contenido}` };
      }
      return {
        ok: true,
        message: articulos
          .map((a) => `### ${a.titulo}\n${a.contenido}`)
          .join("\n\n---\n\n"),
      };
    }

    case "evaluar_incentivos":
    case "guardar_datos_incentivos": {
      // Incentivos de PR (15 nov 2026, migración 0210). El backend evalúa
      // (lib/incentivos.ts); VICTOR solo comunica el resultado.
      const pistaInc = typeof input.entidad_nombre === "string" ? input.entidad_nombre.trim() : "";
      let entidadesInc = (
        (await supabase.from("business_entities").select("id, name").eq("owner_id", ownerId).eq("active", true).order("name", { ascending: true })).data ?? []
      ) as { id: string; name: string }[];
      if (pistaInc) {
        const p = pistaInc.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
        const f = entidadesInc.filter((e) => e.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().includes(p));
        if (f.length === 0) return { ok: false, message: `No encontré una entidad que se parezca a "${pistaInc}".` };
        entidadesInc = f;
      }
      if (entidadesInc.length === 0) {
        return { ok: true, message: "El usuario no tiene entidades de negocio en VICTOR. Los incentivos se evalúan por negocio: sugiérele crear su entidad primero." };
      }

      if (toolName === "guardar_datos_incentivos") {
        if (entidadesInc.length > 1) return { ok: false, message: "Tiene varias entidades: pregúntale a cuál negocio se refiere y pasa entidad_nombre." };
        const cambiosInc: Record<string, unknown> = {};
        if (typeof input.industria === "string" && INDUSTRIAS.some((i) => i.id === input.industria)) cambiosInc.industria = input.industria;
        if (typeof input.fecha_inicio === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input.fecha_inicio)) cambiosInc.fecha_inicio_operaciones = input.fecha_inicio;
        if (typeof input.clientes_fuera_pr === "boolean") cambiosInc.clientes_fuera_pr = input.clientes_fuera_pr;
        if (typeof input.ya_tuvo_ventas === "boolean") cambiosInc.ya_tuvo_ventas = input.ya_tuvo_ventas;
        if (Object.keys(cambiosInc).length) {
          const { error } = await supabase.from("business_entities").update(cambiosInc).eq("id", entidadesInc[0].id).eq("owner_id", ownerId);
          if (error) return { ok: false, message: `No se pudieron guardar los datos: ${error.message}` };
        }
        const edadInc = Number(input.edad);
        if (Number.isInteger(edadInc) && edadInc >= 14 && edadInc <= 110) {
          await supabase.from("user_profiles").update({ edad: edadInc }).eq("id", ownerId);
        }
        return { ok: true, message: `Datos guardados para ${entidadesInc[0].name}. Ahora llama evaluar_incentivos para ver el resultado.` };
      }

      const bloques: string[] = [];
      for (const ent of entidadesInc.slice(0, 5)) {
        const r = await evaluarIncentivosEntidad(supabase, ownerId, ent.id);
        if (!r) {
          bloques.push(`### ${ent.name}\nNo se pudo evaluar (puede faltar la migración de incentivos).`);
          continue;
        }
        const pf = r.perfil;
        const datosTxt =
          `Datos usados: industria ${nombreIndustria(pf.industria) ?? "SIN DATO"} · inicio ${pf.fechaInicio ?? "SIN DATO"} · clientes fuera de PR ` +
          `${pf.clientesFueraPR === null ? "SIN DATO" : pf.clientesFueraPR ? "sí" : "no"} · ventas 12 meses $${Math.round(pf.ventas12m).toLocaleString("en-US")} · ` +
          `ganancia 12 meses $${Math.round(pf.ganancia12m).toLocaleString("en-US")} · empleados ${pf.empleados} · edad dueño ${pf.edadDueno ?? "SIN DATO"} · ` +
          `ya tuvo ventas: ${pf.ventasSegunDueno ? (pf.tieneVentas ? "sí" : "no") : "SIN DATO (pregúntale; no cuenta dinero del dueño, préstamos, cashback ni compras de prueba)"}` +
          `${pf.tieneDecreto ? " · YA TIENE DECRETO" : ""}`;
        const visiblesInc = r.evaluaciones.filter((e) => !r.descartados.includes(e.incentivo.id));
        const linea = (e: (typeof visiblesInc)[number]) =>
          `- ${e.incentivo.nombre}: ${e.incentivo.beneficios}` +
          (e.estimado ? ` Estimado: ${e.estimado}` : "") +
          (e.incentivo.urgente ? ` ⚠️ ${e.incentivo.urgente}` : "") +
          (e.incentivo.excluye ? ` Ojo: ${e.incentivo.excluye}` : "") +
          (e.incentivo.como_solicitar ? ` Cómo: ${e.incentivo.como_solicitar}` : "");
        const cumpleInc = visiblesInc.filter((e) => e.estado === "cumple");
        const faltaInc = visiblesInc.filter((e) => e.estado === "falta_dato");
        const faltanDatos = Array.from(new Set(faltaInc.flatMap((e) => e.faltan))).map((f) => PREGUNTA_DATO[f]);
        bloques.push(
          [
            `### ${ent.name}`,
            datosTxt,
            cumpleInc.length ? `PODRÍA CUALIFICAR:\n${cumpleInc.map(linea).join("\n")}` : "Con los datos actuales no vemos incentivos que cumplan todos los requisitos.",
            faltaInc.length ? `FALTAN DATOS para evaluar: ${faltaInc.map((e) => e.incentivo.nombre).join(", ")}. Pregunta: ${faltanDatos.join(" · ")}` : null,
          ]
            .filter(Boolean)
            .join("\n")
        );
      }
      return {
        ok: true,
        message:
          bloques.join("\n\n") +
          "\n\nRecuerda: di 'podrías cualificar' (decide el DDEC), recomienda confirmarlo con su CPA o abogado, y no inventes requisitos ni montos fuera de esta lista. " +
          "Si hay un aviso ⚠️ de fecha (ej. PYME Nueva antes de la primera venta), menciónalo primero.",
      };
    }

    case "consultar_base_legal": {
      // Base de conocimiento legal/contributiva de PR (migración 0115, 30
      // sept 2026, pedido de Joel: que VICTOR pueda responder preguntas de
      // impuestos con respaldo real en vez de adivinar). Tabla de lectura
      // pública (no depende de ownerId) — es contenido de referencia legal,
      // no datos del usuario. Mismo patrón de búsqueda en dos pasadas que
      // consultar_manual: primero el "nombre" del tema (legal_reference /
      // topic), y solo si eso no encuentra nada se cae a texto libre
      // (actionable_rule / accounting_impact) para preguntas que no nombran
      // la sección exacta (ej. "cuanto le retengo a un contratista").
      const temaLegal = String(input.tema ?? "").trim();
      if (!temaLegal) return { ok: false, message: "Falta el tema a buscar en la base legal." };

      const palabrasLegal = palabrasClave(temaLegal);
      const terminosLegal = palabrasLegal.length > 0 ? palabrasLegal : [temaLegal.toLowerCase()];

      const orFiltroTema = terminosLegal
        .flatMap((p) => [`legal_reference.ilike.%${p}%`, `topic.ilike.%${p}%`])
        .join(",");
      let { data: items, error } = await supabase
        .from("tax_knowledge_base")
        .select("legal_reference, topic, form_or_schedule, threshold_rule, tax_rate, due_date, actionable_rule, accounting_impact, source_url")
        .or(orFiltroTema)
        .limit(3);

      if (!error && (!items || items.length === 0)) {
        const orFiltroTexto = terminosLegal
          .flatMap((p) => [`actionable_rule.ilike.%${p}%`, `accounting_impact.ilike.%${p}%`])
          .join(",");
        ({ data: items, error } = await supabase
          .from("tax_knowledge_base")
          .select("legal_reference, topic, form_or_schedule, threshold_rule, tax_rate, due_date, actionable_rule, accounting_impact, source_url")
          .or(orFiltroTexto)
          .limit(3));
      }

      if (error) return { ok: false, message: `No se pudo buscar en la base legal: ${error.message}` };
      if (!items || items.length === 0) {
        return {
          ok: true,
          message:
            `No hay nada en la base legal sobre "${temaLegal}" todavía — dile al usuario con honestidad que ` +
            `no tienes esa regla confirmada y recomiéndale verificar con su CPA o en hacienda.pr.gov/SURI, ` +
            `en vez de inventar una sección, un % o una fecha límite.`,
        };
      }
      return {
        ok: true,
        message: items
          .map((it) => {
            const partes = [
              `### ${it.topic} (${it.legal_reference})`,
              it.form_or_schedule ? `Formulario/Anejo: ${it.form_or_schedule}` : null,
              it.threshold_rule ? `Umbral/condición: ${it.threshold_rule}` : null,
              it.tax_rate !== null && it.tax_rate !== undefined ? `Tasa: ${it.tax_rate}%` : null,
              it.due_date ? `Fecha límite: ${it.due_date}` : null,
              `Regla: ${it.actionable_rule}`,
              `Impacto contable: ${it.accounting_impact}`,
              it.source_url ? `Fuente: ${it.source_url}` : null,
            ].filter(Boolean);
            return partes.join("\n");
          })
          .join("\n\n---\n\n"),
      };
    }

    case "revisar_mi_trading": {
      // VICTOR coach de trading (21 nov 2026): mismo cálculo que el panel y
      // la pestaña Estadísticas de /dashboard/trading, para que VICTOR hable
      // con los números reales del usuario.
      const { data: cuentasT } = await supabase
        .from("trading_accounts")
        .select("id, nombre, tipo, balance_inicial, balance_actual, equity_actual, last_sync_at")
        .eq("owner_id", ownerId)
        .order("created_at");
      let cuentas = (cuentasT ?? []) as {
        id: string; nombre: string; tipo: string | null; balance_inicial: number | null; balance_actual: number | null; equity_actual: number | null; last_sync_at: string | null;
      }[];
      if (cuentas.length === 0) {
        return { ok: true, message: "El usuario no tiene cuentas de trading en VICTOR todavía (Trading → crear cuenta e instalar el guardián en MT5, o importar el reporte). No hay datos que revisar." };
      }
      const pistaCta = typeof input.cuenta_nombre === "string" ? input.cuenta_nombre.trim().toLowerCase() : "";
      if (pistaCta) {
        const f = cuentas.filter((c) => (c.nombre ?? "").toLowerCase().includes(pistaCta));
        if (f.length) cuentas = f;
      }
      const { data: rr } = await supabase.from("risk_rules").select("*").eq("owner_id", ownerId).maybeSingle();
      const reglaRow = (rr ?? {}) as Record<string, unknown>;
      const reglas: ReglasRiesgo = { ...REGLAS_POR_DEFECTO };
      for (const k of Object.keys(REGLAS_POR_DEFECTO) as (keyof ReglasRiesgo)[]) {
        if (reglaRow[k] !== undefined && reglaRow[k] !== null) (reglas as Record<string, unknown>)[k] = reglaRow[k];
      }
      const perdidaDiaUSD = Number(reglaRow.guard_daily_loss_usd ?? 0) || 0;
      const riesgoFijo = perdidaDiaUSD > 0 && reglas.max_perdedores_dia > 0 ? Math.floor((perdidaDiaUSD / reglas.max_perdedores_dia) * 100) / 100 : 0;

      const hoy = fechaHoyPR();
      // Periodo de prueba y bloqueos (22 nov 2026)
      const bloq = normalizarBloqueos(reglaRow);
      const pruebaIni = typeof reglaRow.prueba_inicio === "string" ? reglaRow.prueba_inicio : null;
      const pruebaDias = Number(reglaRow.prueba_dias ?? 14) || 14;
      const pruebaFin = pruebaIni ? new Date(Date.parse(pruebaIni + "T12:00:00Z") + pruebaDias * 86400000).toISOString().slice(0, 10) : null;
      const pruebaTerminada = !!pruebaFin && pruebaFin <= hoy;
      const periodo = (["hoy", "semana", "mes", "anio", "todo", "prueba"] as const).includes(input.periodo as never)
        ? (input.periodo as string) === "prueba" && !pruebaIni ? "mes" : (input.periodo as string)
        : pruebaTerminada && reglaRow.prueba_revisada !== true ? "prueba" : "mes";
      if (periodo === "prueba" && pruebaTerminada && reglaRow.prueba_revisada !== true)
        await supabase.from("risk_rules").update({ prueba_revisada: true }).eq("owner_id", ownerId);
      const pend = await listarPendientes(supabase, ownerId);
      const est = estadoHorario(bloq);
      const lineaPlan =
        (pruebaIni
          ? `Periodo de prueba: empezó ${pruebaIni}, ${pruebaDias} días, ${pruebaTerminada ? `TERMINÓ el ${pruebaFin}` : `termina ${pruebaFin}`}.\n`
          : "Sin periodo de prueba activo (puede empezar uno con el cuestionario 'Armar mi plan' en Trading → Reglas, o tú puedes reiniciarlo al aplicar cambios).\n") +
        `Bloqueos: ${describirBloqueos(bloq).join(" ") || "ninguno (puede operar a cualquier hora)."} Zona horaria: ${bloq.zona}. Ahora mismo: ${est.permitido ? "puede operar" : `bloqueado (${est.motivo})`}${est.cambiaA ? `, cambia ${cuandoLocal(bloq, est.cambiaA)}` : ""}.\n` +
        (pend.length ? `Cambios pendientes (aplican desde mañana): ${pend.map((p) => Object.keys(p.cambios).join(", ")).join("; ")}.\n` : "");
      const desde =
        periodo === "prueba" ? (pruebaIni as string)
        : periodo === "hoy" ? hoy
        : periodo === "semana" ? new Date(new Date(hoy + "T12:00:00Z").getTime() - 6 * 86400000).toISOString().slice(0, 10)
        : periodo === "mes" ? hoy.slice(0, 7) + "-01"
        : periodo === "anio" ? hoy.slice(0, 4) + "-01-01"
        : "0000-01-01";

      const todos: (TradeEvaluado & { id: string; timeframe?: string | null; setup?: string | null; cuenta: string })[] = [];
      const lineasCuentas: string[] = [];
      for (const c of cuentas) {
        const { data: tr } = await supabase.from("trades").select("*").eq("account_id", c.id).order("hora_apertura", { ascending: false }).limit(3000);
        const filas = (tr ?? []) as (Trade & { id: string; timeframe?: string | null; setup?: string | null })[];
        const ev = evaluarCumplimiento(filas, reglas, Number(c.balance_inicial ?? 0), riesgoFijo);
        const porTicket = new Map(filas.map((f) => [f.ticket, f]));
        for (const e of ev) {
          const f = porTicket.get(e.ticket);
          todos.push({ ...e, id: f?.id ?? "", timeframe: f?.timeframe ?? null, setup: f?.setup ?? null, cuenta: c.nombre });
        }
        lineasCuentas.push(
          `- ${c.nombre}${c.tipo ? ` (${c.tipo})` : ""}: balance ${c.balance_actual != null ? `$${Number(c.balance_actual).toFixed(2)}` : "sin dato"}` +
            `${c.equity_actual != null ? `, equity $${Number(c.equity_actual).toFixed(2)}` : ""}${c.last_sync_at ? `, última sincronización ${c.last_sync_at.slice(0, 16).replace("T", " ")}` : ", nunca sincronizada"}`
        );
      }
      const diaPR = (t: TradeEvaluado) => aHoraPR(t.hora_apertura).slice(0, 10);
      const lista = todos.filter((t) => t.hora_cierre && diaPR(t) >= desde && diaPR(t) <= hoy);
      const usd = (n: number) => `${n < 0 ? "-" : ""}$${Math.abs(n).toFixed(2)}`;

      // Uso de hoy contra sus límites
      const deHoy = todos.filter((t) => diaPR(t) === hoy);
      const netoHoy = deHoy.reduce((a, t) => a + t.neto, 0);
      const perdHoy = deHoy.filter((t) => t.neto < 0).length;
      const lineaHoy =
        `HOY (${hoy}): ${deHoy.length} trades de máx. ${reglas.max_trades_dia}, ${perdHoy} perdedores de máx. ${reglas.max_perdedores_dia}, neto ${usd(netoHoy)}` +
        (perdidaDiaUSD ? ` (límite de pérdida del día ${usd(perdidaDiaUSD)}, le queda ${usd(Math.max(0, perdidaDiaUSD + Math.min(0, netoHoy)))})` : "") +
        (riesgoFijo ? `. Riesgo fijo por trade: ${usd(riesgoFijo)}.` : ".");

      const reglasTxt =
        `Reglas: ${riesgoFijo ? `riesgo fijo ${usd(riesgoFijo)} por trade` : `riesgo ${reglas.riesgo_por_trade_pct}% por trade`}, máx. ${reglas.max_perdedores_dia} perdedores/día, ` +
        `${perdidaDiaUSD ? `pérdida máx. del día ${usd(perdidaDiaUSD)}` : `pérdida máx. ${reglas.perdida_max_dia_pct}% del día`}, máx. ${reglas.max_trades_dia} trades/día, ` +
        `espera ${reglas.espera_tras_perdida_min} min tras pérdida, SL ${reglas.sl_obligatorio ? "obligatorio" : "opcional"}.`;

      if (lista.length === 0) {
        return {
          ok: true,
          message: `Cuentas:\n${lineasCuentas.join("\n")}\n${reglasTxt}\n${lineaPlan}${lineaHoy}\nNo hay trades cerrados en el período "${periodo}" (desde ${desde}).`,
        };
      }

      const g = lista.filter((t) => t.neto > 0);
      const pz = lista.filter((t) => t.neto <= 0);
      const neto = lista.reduce((a, t) => a + t.neto, 0);
      const brutoG = g.reduce((a, t) => a + t.neto, 0);
      const brutoP = -pz.reduce((a, t) => a + t.neto, 0);
      const promG = g.length ? brutoG / g.length : 0;
      const promP = pz.length ? -brutoP / pz.length : 0;
      let rachaG = 0, rachaP = 0, cg = 0, cp = 0;
      for (const t of [...lista].sort((a, b) => (a.hora_apertura < b.hora_apertura ? -1 : 1))) {
        if (t.neto > 0) { cg++; cp = 0; } else { cp++; cg = 0; }
        rachaG = Math.max(rachaG, cg); rachaP = Math.max(rachaP, cp);
      }
      const agrupar = (clave: (t: (typeof lista)[number]) => string | null) => {
        const m = new Map<string, { n: number; g: number; neto: number }>();
        for (const t of lista) {
          const k = clave(t);
          if (!k) continue;
          const f = m.get(k) ?? { n: 0, g: 0, neto: 0 };
          f.n++; f.neto += t.neto; if (t.neto > 0) f.g++;
          m.set(k, f);
        }
        return [...m.entries()].sort((a, b) => b[1].neto - a[1].neto)
          .map(([k, f]) => `${k}: ${f.n} trades, ${Math.round((f.g / f.n) * 100)}% aciertos, neto ${usd(f.neto)}, prom ${usd(f.neto / f.n)}`);
      };
      // Hora del broker → UTC (aHoraPR da hora de PR = UTC−4) → hora local del usuario y sesión real del mercado
      const utcDe = (t: TradeEvaluado) => Date.parse(aHoraPR(t.hora_apertura).replace(" ", "T") + "Z") + 4 * 3600000;
      const horaLocal = (t: TradeEvaluado) => {
        const u = utcDe(t);
        return new Date(u + offsetMin(bloq.zona, u) * 60000).getUTCHours();
      };
      const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
      const conteoViol = new Map<string, number>();
      for (const t of lista) for (const v of t.violaciones) conteoViol.set(NOMBRE_REGLA[v] ?? v, (conteoViol.get(NOMBRE_REGLA[v] ?? v) ?? 0) + 1);
      const limpios = lista.filter((t) => t.violaciones.length === 0);
      const rotos = lista.filter((t) => t.violaciones.length > 0);
      const prom = (l: typeof lista) => (l.length ? l.reduce((a, t) => a + t.neto, 0) / l.length : 0);
      const sinSL = lista.filter((t) => !t.sl).length;
      const durMed = [...lista].map((t) => t.duracionSeg).sort((a, b) => a - b)[Math.floor(lista.length / 2)] ?? 0;
      const mejor = lista.reduce((m, t) => (t.neto > m.neto ? t : m), lista[0]);
      const peor = lista.reduce((m, t) => (t.neto < m.neto ? t : m), lista[0]);

      // Checklist propio
      let lineasCheck: string[] = [];
      const { data: rp } = await supabase.from("trading_reglas_propias").select("id, texto").eq("owner_id", ownerId).order("orden");
      if (rp && rp.length) {
        const ids = lista.map((t) => t.id).filter(Boolean);
        const { data: ck } = ids.length
          ? await supabase.from("trade_checks").select("trade_id, regla_id, cumplida").in("trade_id", ids.slice(0, 1000))
          : { data: [] as { trade_id: string; regla_id: string; cumplida: boolean }[] };
        const netoDe = new Map(lista.map((t) => [t.id, t.neto]));
        lineasCheck = (rp as { id: string; texto: string }[]).map((r) => {
          const marcas = ((ck ?? []) as { trade_id: string; regla_id: string; cumplida: boolean }[]).filter((c) => c.regla_id === r.id);
          const si = marcas.filter((c) => c.cumplida).map((c) => netoDe.get(c.trade_id) ?? 0);
          const no = marcas.filter((c) => !c.cumplida).map((c) => netoDe.get(c.trade_id) ?? 0);
          const p = (a: number[]) => (a.length ? usd(a.reduce((x, y) => x + y, 0) / a.length) : "—");
          return `"${r.texto}": marcada en ${marcas.length} trades; cumplida ${si.length} (prom ${p(si)}), no cumplida ${no.length} (prom ${p(no)})`;
        });
      }

      const msg =
        `Cuentas:\n${lineasCuentas.join("\n")}\n${reglasTxt}\n${lineaPlan}${lineaHoy}\n\n` +
        `PERÍODO "${periodo}" (desde ${desde}, hora de PR): ${lista.length} trades cerrados, neto ${usd(neto)}, aciertos ${Math.round((g.length / lista.length) * 100)}%.\n` +
        `Ganancia promedio ${usd(promG)} · pérdida promedio ${usd(promP)} · ratio ganancia/pérdida ${promP < 0 ? (promG / -promP).toFixed(2) : "—"} · ` +
        `expectativa por trade ${usd(neto / lista.length)} · factor de beneficio ${brutoP > 0 ? (brutoG / brutoP).toFixed(2) : "∞"}.\n` +
        `Mejor racha ${rachaG} ganadores · peor racha ${rachaP} perdedores · duración mediana ${Math.round(durMed / 60)} min · trades sin SL: ${sinSL}.\n` +
        `Mejor trade ${usd(mejor.neto)} (${mejor.simbolo}) · peor trade ${usd(peor.neto)} (${peor.simbolo}).\n\n` +
        `Por activo:\n${agrupar((t) => t.simbolo).slice(0, 8).join("\n")}\n\n` +
        `Por sesión del mercado:\n${agrupar((t) => sesionDeInstante(utcDe(t))).join("\n")}\n\n` +
        `Por hora de apertura (su hora, ${bloq.zona}):\n${agrupar((t) => `${String(horaLocal(t)).padStart(2, "0")}:00`).join("\n")}\n\n` +
        `Por día:\n${agrupar((t) => DIAS[new Date(diaPR(t) + "T12:00:00Z").getUTCDay()]).join("\n")}\n\n` +
        `Compras vs ventas:\n${agrupar((t) => (t.lado === "buy" ? "compras" : "ventas")).join("\n")}\n\n` +
        (lista.some((t) => t.timeframe) ? `Por TF:\n${agrupar((t) => t.timeframe ?? null).join("\n")}\n\n` : "") +
        (lista.some((t) => t.setup) ? `Por setup:\n${agrupar((t) => t.setup ?? null).join("\n")}\n\n` : "") +
        `Disciplina: ${limpios.length} trades cumpliendo todas las reglas (prom ${usd(prom(limpios))}) vs ${rotos.length} rompiendo alguna (prom ${usd(prom(rotos))}).\n` +
        (conteoViol.size ? `Reglas rotas: ${[...conteoViol.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ×${n}`).join(", ")}.\n` : "Ninguna regla rota en el período.\n") +
        (lineasCheck.length ? `\nChecklist propio:\n${lineasCheck.join("\n")}\n` : "") +
        `\nRecuerda: datos del pasado del usuario. Dale feedback de proceso, riesgo y disciplina como coach; nada de señales ni de qué comprar/vender. ` +
        `Si propones cambiar reglas (horario, días, trades, riesgo, activos prohibidos, noticias, pausas), usa previsualizar_cambio_reglas_trading y aplícalos solo con su confirmación; ofrece reiniciar el periodo de prueba.`;
      return { ok: true, message: msg };
    }

    case "previsualizar_cambio_reglas_trading":
    case "aplicar_cambio_reglas_trading": {
      const aplicar = toolName === "aplicar_cambio_reglas_trading";
      const datos = (aplicar && input.cambios && typeof input.cambios === "object" ? input.cambios : input) as Record<string, unknown>;
      await aplicarPendientes(supabase, ownerId);
      const { data: rrC } = await supabase.from("risk_rules").select("*").eq("owner_id", ownerId).maybeSingle();
      const actual = (rrC ?? {}) as FilaReglas;
      const { cambios, reiniciar, diasPrueba, error } = cambiosTradingDesdeInput(datos, actual);
      if (error) return { ok: false, message: error };
      if (!Object.keys(cambios).length && !reiniciar) return { ok: false, message: "No hay ningún cambio para aplicar. Dime qué regla quieres cambiar." };
      const zona = normalizarBloqueos({ ...actual, ...cambios }).zona;
      const { lineas, afloja } = resumenCambiosTrading(actual, cambios);
      const pruebaTxt = reiniciar ? `\n• Empieza un nuevo periodo de prueba de ${diasPrueba} días desde hoy (${fechaLocal(zona, Date.now())}).` : "";
      const horarioFinal = describirBloqueos(normalizarBloqueos({ ...actual, ...cambios }));

      if (!aplicar) {
        return {
          ok: true,
          message:
            `VISTA PREVIA (no se ha guardado nada):\n${lineas.join("\n") || "• (sin cambios en las reglas)"}${pruebaTxt}\n` +
            (horarioFinal.length ? `Bloqueos como quedarían: ${horarioFinal.join(" ")}\n` : "") +
            (afloja ? "Lo que afloja espera a mañana para que no se quite los frenos en caliente.\n" : "") +
            "Muéstrale esto al usuario y pídele confirmación explícita antes de llamar aplicar_cambio_reglas_trading con los mismos datos.",
        };
      }

      const extra: FilaReglas = reiniciar
        ? { prueba_inicio: fechaLocal(zona, Date.now()), prueba_dias: diasPrueba, prueba_avisada: false, prueba_revisada: false }
        : {};
      const r = await guardarReglas(supabase, ownerId, { ...cambios, ...extra }, "chat");
      if (!r.ok) return { ok: false, message: r.error ?? "No se pudieron guardar las reglas." };
      return {
        ok: true,
        message:
          `Reglas guardadas.${r.ahora.length ? ` Aplicado ya: ${r.ahora.join(", ")}.` : ""}` +
          (r.manana.length ? ` Desde mañana a medianoche (su hora): ${r.manana.join(", ")}.` : "") +
          (reiniciar ? ` Empezó un nuevo periodo de prueba de ${diasPrueba} días.` : "") +
          " El guardián de MT5 las recibe solo al sincronizar (cada ~30 s con MT5 abierto). Si su guardián es de antes del 22 nov 2026, tiene que descargarlo una vez más en Trading → Reglas." +
          " El usuario puede ver o cancelar lo pendiente en Trading → Reglas.",
      };
    }

    default:
      return { ok: false, message: `Herramienta desconocida: ${toolName}.` };
  }
}

// 3 dic 2026: resolver "personal" / nombre de negocio a entity_id para Documentos, Metas y Citas.
async function resolverEntidadDocumento(
  supabase: ReturnType<typeof createClient>,
  ownerId: string,
  texto: string
): Promise<{ ok: true; entityId: string | null; nombre: string } | { ok: false; message: string }> {
  const t = texto.trim();
  if (!t || /^personal(es)?$/i.test(t)) return { ok: true, entityId: null, nombre: "Personal" };
  const { data: ents, error } = await supabase.from("business_entities").select("id, name").eq("owner_id", ownerId);
  if (error) return { ok: false, message: `No pude buscar sus negocios: ${error.message}` };
  const lista = ents ?? [];
  if (lista.length === 0) return { ok: false, message: "El usuario no tiene negocios creados en VICTOR; el documento solo puede ser personal." };
  const norm = (x: string) => x.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const coinciden = lista.filter((e) => norm(e.name).includes(norm(t)) || norm(t).includes(norm(e.name)));
  if (coinciden.length === 1) return { ok: true, entityId: coinciden[0].id, nombre: coinciden[0].name };
  if (coinciden.length > 1) return { ok: false, message: `Hay varios negocios parecidos a "${t}" (${coinciden.map((e) => e.name).join(", ")}). Pregúntale cuál.` };
  return { ok: false, message: `No encontré un negocio llamado "${t}". Sus negocios son: ${lista.map((e) => e.name).join(", ")}.` };
}
