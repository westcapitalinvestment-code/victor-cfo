// Brújula Económica — el motor que corre el cron diario (y el botón "Actualizar ahora").
//
// 1. Busca los indicadores y calcula la fase.
// 2. Guarda la foto del día (brujula_snapshots).
// 3. Avisa por push a Joel (notificarFounder), una sola vez por cosa (brujula_avisos):
//    - el día antes de cada dato importante (Fed, CPI, empleos), con qué esperar;
//    - cuando sale un dato nuevo (CPI, empleo) o cambia la tasa de la Fed, con qué significa;
//    - si cambia la fase del ciclo;
//    - los lunes, el resumen de la semana escrito por VICTOR con búsqueda web + radar geopolítico.

import Anthropic from "@anthropic-ai/sdk";
import { createAdminClient } from "@/lib/supabase/admin";
import { notificarFounder } from "@/lib/push";
import { fechaHoyPR } from "@/lib/hora-pr";
import { obtenerIndicadores, type ClaveIndicador, type Indicador } from "./indicadores";
import { calcularFase, type ResultadoFase } from "./fase";
import { CALENDARIO, FASES, INFO, queEsperar } from "./contenido";

export type RadarItem = {
  tema: string;
  riesgo: "bajo" | "medio" | "alto";
  canal: string;
  resumen: string;
  tendencia?: "subiendo" | "bajando" | "estable";
};

const URL_BRUJULA = "/dashboard/brujula";

function sumarDias(fecha: string, dias: number): string {
  return new Date(new Date(fecha + "T12:00:00Z").getTime() + dias * 864e5).toISOString().slice(0, 10);
}

function lunesDe(fecha: string): string {
  const d = new Date(fecha + "T12:00:00Z");
  const dia = d.getUTCDay(); // 0 dom … 6 sáb
  return sumarDias(fecha, dia === 0 ? -6 : 1 - dia);
}

async function avisarUnaVez(clave: string, titulo: string, cuerpo: string, enviados: string[]): Promise<void> {
  const admin = createAdminClient();
  const { data: ya } = await admin.from("brujula_avisos").select("clave").eq("clave", clave).maybeSingle();
  if (ya) return;
  await notificarFounder({ title: titulo, body: cuerpo, url: URL_BRUJULA });
  await admin.from("brujula_avisos").insert({ clave });
  enviados.push(clave);
}

function texto(i: Indicador | undefined): string {
  if (!i || i.valor == null) return "sin dato";
  if (i.unidad === "%") return `${i.valor}%`;
  if (i.unidad === "$") return `$${i.valor.toLocaleString("en-US")}`;
  if (i.unidad === "mil") return `${i.valor} mil`;
  return `${i.valor.toLocaleString("en-US")}`;
}

const nombreMes = (fecha: string) =>
  new Date(fecha + "T12:00:00Z").toLocaleDateString("es-PR", { month: "long", year: "numeric", timeZone: "UTC" });

async function escribirResumen(
  hoy: string,
  ind: Record<ClaveIndicador, Indicador>,
  fase: ResultadoFase
): Promise<{ resumen: string; radar: RadarItem[] } | null> {
  if (!process.env.ANTHROPIC_API_KEY) return null;
  const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  const semana = CALENDARIO.filter((e) => e.fecha >= hoy && e.fecha <= sumarDias(hoy, 7))
    .map((e) => `${e.fecha}: ${e.titulo}`)
    .join("; ");
  const datos = (Object.keys(ind) as ClaveIndicador[])
    .map((k) => `${INFO[k].nombre}: ${texto(ind[k])} (tendencia ${ind[k].tendencia}${ind[k].nota ? `; ${ind[k].nota}` : ""})`)
    .join("\n");

  const prompt = `Hoy es ${hoy}. Eres VICTOR, el asesor financiero de Joel, un empresario de Puerto Rico que quiere entender la economía para tomar mejores decisiones en sus negocios y en su trading.

Datos de hoy:
${datos}

Fase del ciclo calculada: ${FASES[fase.fase].nombre}. Riesgo de recesión: ${fase.riesgoRecesion}.
Eventos de esta semana: ${semana || "ninguno de los principales"}.

Busca en la web las noticias de los últimos 7 días sobre: la Reserva Federal y lo que esperan los mercados de las tasas, la inflación, el petróleo, la guerra con Irán y el estrecho de Hormuz, la tensión entre Estados Unidos y Cuba, Rusia y Ucrania, y China y Taiwán.

Responde SOLO con este formato:
<resumen>
Un resumen en español sencillo (como se habla en Puerto Rico), de máximo 170 palabras: qué cambió esta semana, qué significa para la economía y los mercados, y qué vigilar esta semana. Sin recomendaciones de comprar o vender nada.
</resumen>
<radar>
Un arreglo JSON de 4 a 6 objetos con: "tema" (corto), "riesgo" ("bajo", "medio" o "alto"), "canal" (por dónde afectaría: "petróleo", "refugio: oro y dólar", "tasas", "comercio" o "Caribe y Puerto Rico"), "resumen" (máximo 25 palabras) y "tendencia" ("subiendo", "bajando" o "estable").
</radar>`;

  const resp = await anthropic.messages.create({
    model: "claude-sonnet-5-5",
    max_tokens: 2500,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 6 } as any],
    messages: [{ role: "user", content: prompt }],
  });
  const salida = resp.content
    .filter((b) => b.type === "text")
    .map((b) => (b as { text: string }).text)
    .join("");
  const resumen = salida.match(/<resumen>([\s\S]*?)<\/resumen>/)?.[1]?.trim();
  if (!resumen) return null;
  let radar: RadarItem[] = [];
  try {
    const json = salida.match(/<radar>([\s\S]*?)<\/radar>/)?.[1]?.trim() ?? "[]";
    const arr = JSON.parse(json.replace(/^```(json)?/, "").replace(/```$/, ""));
    if (Array.isArray(arr)) radar = arr.slice(0, 6);
  } catch {
    radar = [];
  }
  return { resumen, radar };
}

export async function actualizarBrujula(opciones: { avisos: boolean; forzarResumen?: boolean }) {
  const admin = createAdminClient();
  const hoy = fechaHoyPR();
  const enviados: string[] = [];

  const ind = await obtenerIndicadores();
  const fase = calcularFase(ind);

  const { data: previo } = await admin
    .from("brujula_snapshots")
    .select("fecha, fase, indicadores")
    .order("id", { ascending: false })
    .limit(1)
    .maybeSingle();

  await admin.from("brujula_snapshots").insert({
    fecha: hoy,
    indicadores: ind,
    fase: fase.fase,
    fase_detalle: fase,
  });

  if (opciones.avisos) {
    const prevInd = (previo?.indicadores ?? null) as Record<ClaveIndicador, Indicador> | null;

    // Cambio de fase.
    if (previo && previo.fase !== fase.fase) {
      const f = FASES[fase.fase];
      await avisarUnaVez(
        `fase-${fase.fase}-${hoy}`,
        `🧭 Cambió la fase: ${f.emoji} ${f.nombre}`,
        `${fase.razones[0] ?? f.resumen} Mira qué suele pasar ahora en la Brújula.`,
        enviados
      );
    }

    // Datos nuevos.
    if (prevInd) {
      const inf = ind.inflacion;
      if (inf.fecha && prevInd.inflacion?.fecha && inf.fecha !== prevInd.inflacion.fecha) {
        await avisarUnaVez(
          `dato-cpi-${inf.fecha}`,
          `📊 Inflación de ${nombreMes(inf.fecha)}: ${texto(inf)}`,
          `Antes: ${prevInd.inflacion.valor}%. Tendencia ${inf.tendencia}. ${inf.tendencia === "bajando" ? INFO.inflacion.siBaja : inf.tendencia === "subiendo" ? INFO.inflacion.siSube : "Sin cambio claro: la Fed sigue esperando."}`,
          enviados
        );
      }
      const des = ind.desempleo;
      if (des.fecha && prevInd.desempleo?.fecha && des.fecha !== prevInd.desempleo.fecha) {
        await avisarUnaVez(
          `dato-empleo-${des.fecha}`,
          `👷 Empleos de ${nombreMes(des.fecha)}: ${texto(ind.empleos)} · desempleo ${texto(des)}`,
          `${ind.empleos.nota ?? ""}. ${des.nota ?? ""}. ${(ind.empleos.valor ?? 0) < 0 ? "Se perdieron empleos: la Fed se acerca a bajar tasas, pero sube el riesgo de recesión." : "La economía sigue creando empleos."}`,
          enviados
        );
      }
      const fed = ind.tasa_fed;
      if (fed.valor != null && prevInd.tasa_fed?.valor != null && fed.valor !== prevInd.tasa_fed.valor) {
        const subio = fed.valor > prevInd.tasa_fed.valor;
        await avisarUnaVez(
          `dato-fed-${fed.fecha}`,
          `🏦 La Fed ${subio ? "subió" : "bajó"} las tasas a ${fed.valor}%`,
          subio ? INFO.tasa_fed.siSube : INFO.tasa_fed.siBaja,
          enviados
        );
      }
    }

    // Aviso del día antes.
    const manana = sumarDias(hoy, 1);
    for (const ev of CALENDARIO.filter((e) => e.fecha === manana)) {
      await avisarUnaVez(
        `antes-${ev.tipo}-${ev.fecha}`,
        `⏰ Mañana: ${ev.titulo}`,
        `${ev.hora}. ${queEsperar(ev.tipo, { inflacion: ind.inflacion.valor, tasa: ind.tasa_fed.valor, desempleo: ind.desempleo.valor })}`,
        enviados
      );
    }
  }

  // Resumen semanal (los lunes, o a pedido si todavía no hay uno de esta semana).
  const semana = lunesDe(hoy);
  const esLunes = new Date(hoy + "T12:00:00Z").getUTCDay() === 1;
  let resumenNuevo = false;
  if (esLunes || opciones.forzarResumen) {
    const { data: ya } = await admin.from("brujula_resumenes").select("id").eq("semana", semana).maybeSingle();
    if (!ya) {
      try {
        const r = await escribirResumen(hoy, ind, fase);
        if (r) {
          await admin.from("brujula_resumenes").insert({ semana, resumen: r.resumen, radar: r.radar });
          resumenNuevo = true;
          if (opciones.avisos) {
            await avisarUnaVez(
              `resumen-${semana}`,
              "🧭 Tu Brújula de la semana",
              r.resumen.length > 170 ? r.resumen.slice(0, 167) + "…" : r.resumen,
              enviados
            );
          }
        }
      } catch (e) {
        console.error("Brújula: no se pudo escribir el resumen semanal:", e);
      }
    }
  }

  return { ok: true, fecha: hoy, fase: fase.fase, enviados, resumenNuevo };
}
