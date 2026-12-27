import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { redirect } from "next/navigation";
import { esFounder } from "@/lib/founder";
import { fechaHoyPR } from "@/lib/hora-pr";
import { obtenerIndicadores, type ClaveIndicador, type Indicador, type Punto } from "@/lib/brujula/indicadores";
import { calcularFase, type Fase, type ResultadoFase } from "@/lib/brujula/fase";
import { CALENDARIO, FASES, INFO, queEsperar } from "@/lib/brujula/contenido";
import type { RadarItem } from "@/lib/brujula/motor";
import NotificacionesToggle from "../notificaciones-toggle";
import ActualizarBoton from "./actualizar-boton";

// Brújula Económica (27 dic 2026, pedido de Joel: "algo para que me guíes de cuándo ocurre cada cosa y
// qué trae como consecuencia"). SOLO el founder por ahora — Joel quiere probarla antes de ofrecerla.
// Educativa desde el principio: cada indicador y cada fase traen su explicación.
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const ORDEN_FASES: Fase[] = ["recuperacion", "expansion", "sobrecalentamiento", "contraccion"];
const GRUPOS = ["Economía", "La Fed y los bonos", "Mercados"] as const;

function formato(i: Indicador): string {
  if (i.valor == null) return "—";
  if (i.unidad === "%") return `${i.valor}%`;
  if (i.unidad === "$") return `$${i.valor.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
  if (i.unidad === "mil") return `${i.valor > 0 ? "+" : ""}${i.valor} mil`;
  if (i.unidad === "pts" && i.clave === "curva") return `${i.valor > 0 ? "+" : ""}${i.valor}`;
  return i.valor.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

function colorTendencia(i: Indicador): string {
  const buena = INFO[i.clave].buena;
  if (i.tendencia === "estable" || buena == null) return "text-muted";
  return i.tendencia === buena ? "text-teal" : "text-red";
}

const flecha = { subiendo: "▲", bajando: "▼", estable: "■" } as const;

function Sparkline({ serie, color }: { serie: Punto[]; color: string }) {
  if (serie.length < 2) return null;
  const vals = serie.map((p) => p.valor);
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const rango = max - min || 1;
  const w = 120;
  const h = 32;
  const puntos = vals.map((v, i) => `${(i / (vals.length - 1)) * w},${h - ((v - min) / rango) * (h - 4) - 2}`).join(" ");
  return (
    <svg viewBox={`0 0 ${w} ${h}`} width={w} height={h} className="flex-shrink-0" aria-hidden>
      <polyline points={puntos} fill="none" stroke={color} strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

function fechaLarga(f: string): string {
  return new Date(f + "T12:00:00Z").toLocaleDateString("es-PR", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}

function diasHasta(f: string, hoy: string): number {
  return Math.round((new Date(f + "T12:00:00Z").getTime() - new Date(hoy + "T12:00:00Z").getTime()) / 864e5);
}

const colorRiesgo = { bajo: "bg-teal/10 text-teal", medio: "bg-amb/10 text-amb", alto: "bg-red/10 text-red" } as const;

export default async function BrujulaPage() {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  if (!esFounder(user.email)) redirect("/dashboard");

  const admin = createAdminClient();
  const hoy = fechaHoyPR();

  const [{ data: snap }, { data: resumen }] = await Promise.all([
    admin.from("brujula_snapshots").select("creado, fecha, indicadores, fase_detalle").order("id", { ascending: false }).limit(1).maybeSingle(),
    admin.from("brujula_resumenes").select("semana, resumen, radar, creado").order("semana", { ascending: false }).limit(1).maybeSingle(),
  ]);

  // Si el cron todavía no ha corrido nunca, se calcula en vivo para no mostrar la página vacía.
  let ind = (snap?.indicadores ?? null) as Record<ClaveIndicador, Indicador> | null;
  let fase = (snap?.fase_detalle ?? null) as ResultadoFase | null;
  let enVivo = false;
  if (!ind || !fase) {
    ind = await obtenerIndicadores();
    fase = calcularFase(ind);
    enVivo = true;
  }
  const f = FASES[fase.fase];
  const radar = ((resumen?.radar ?? []) as RadarItem[]).filter((r) => r && r.tema);
  const proximos = CALENDARIO.filter((e) => e.fecha >= hoy).slice(0, 6);
  const actualizado = snap?.creado
    ? new Date(snap.creado).toLocaleString("es-PR", { timeZone: "America/Puerto_Rico", dateStyle: "medium", timeStyle: "short" })
    : null;

  return (
    <div className="vc-shell">
      <div className="mb-1 flex items-center gap-2">
        <h1 className="text-lg font-medium">🧭 Brújula Económica</h1>
        <span className="rounded-pill border border-teal px-2 py-0.5 text-[10px] font-medium text-teal">Beta · solo tú</span>
      </div>
      <p className="mb-3 text-xs text-muted">
        {enVivo ? "Calculada en vivo (todavía no hay una foto guardada)." : `Actualizada: ${actualizado}.`} Se actualiza sola cada día a las 10:45 AM.
      </p>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <ActualizarBoton />
      </div>

      {/* ---------- Fase del ciclo ---------- */}
      <div className="vc-card mb-3">
        <p className="mb-1 text-xs uppercase tracking-wide text-muted">¿En qué fase estamos?</p>
        <div className="mb-2 flex items-center gap-2">
          <span className="text-2xl">{f.emoji}</span>
          <span className="text-lg font-medium">{f.nombre}</span>
          <span className={`ml-auto rounded px-2 py-0.5 text-[11px] font-medium ${colorRiesgo[fase.riesgoRecesion]}`}>
            Riesgo de recesión: {fase.riesgoRecesion}
          </span>
        </div>

        {/* El ciclo, con la fase actual resaltada */}
        <div className="mb-3 grid grid-cols-4 gap-1 text-center text-[11px]">
          {ORDEN_FASES.map((k) => (
            <div
              key={k}
              className={`rounded-lg border px-1 py-1.5 ${k === fase!.fase ? "border-teal bg-teal/10 font-medium text-teal" : "border-border text-muted"}`}
            >
              <div className="text-base">{FASES[k].emoji}</div>
              {FASES[k].nombre.split(" (")[0]}
            </div>
          ))}
        </div>

        <p className="mb-2 text-sm">{f.resumen}</p>
        <p className="mb-1 text-xs font-medium">Por qué salió esta fase:</p>
        <ul className="mb-2 list-disc space-y-0.5 pl-5 text-xs text-muted">
          {fase.razones.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
        <p className="mb-1 text-xs font-medium">Qué vigilar para el próximo cambio:</p>
        <ul className="list-disc space-y-0.5 pl-5 text-xs text-muted">
          {fase.senales.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ul>
      </div>

      {/* ---------- Qué suele pasar en esta fase ---------- */}
      <div className="vc-card mb-3">
        <p className="mb-2 text-xs uppercase tracking-wide text-muted">Qué suele pasar en esta fase</p>
        {f.activos.map((a) => (
          <div key={a.activo} className="flex gap-3 border-b border-border py-1.5 text-sm last:border-0">
            <span className="w-24 flex-shrink-0 font-medium">{a.activo}</span>
            <span
              className={`w-8 flex-shrink-0 text-center font-medium ${
                a.tendencia.startsWith("↑") ? "text-teal" : a.tendencia.startsWith("↓") ? "text-red" : "text-muted"
              }`}
            >
              {a.tendencia}
            </span>
            <span className="text-xs text-muted">{a.nota}</span>
          </div>
        ))}
        <p className="mb-1 mt-3 text-xs font-medium">Para tus negocios:</p>
        <ul className="list-disc space-y-0.5 pl-5 text-xs text-muted">
          {f.negocio.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
        <p className="mt-2 text-[11px] text-muted">Es lo que históricamente tiende a pasar, no una garantía.</p>
      </div>

      {/* ---------- Resumen semanal + radar ---------- */}
      <div className="vc-card mb-3">
        <p className="mb-1 text-xs uppercase tracking-wide text-muted">Resumen de la semana</p>
        {resumen ? (
          <>
            <p className="mb-1 text-[11px] text-muted">Semana del {fechaLarga(resumen.semana)}</p>
            <p className="whitespace-pre-line text-sm">{resumen.resumen}</p>
          </>
        ) : (
          <p className="text-sm text-muted">Todavía no hay resumen. Sale solo los lunes, o dale a &quot;Actualizar ahora&quot; para generarlo.</p>
        )}
        {radar.length > 0 && (
          <>
            <p className="mb-1 mt-3 text-xs font-medium">Radar geopolítico</p>
            {radar.map((r) => (
              <div key={r.tema} className="border-b border-border py-1.5 last:border-0">
                <div className="flex items-center gap-2 text-sm">
                  <span className="font-medium">{r.tema}</span>
                  <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${colorRiesgo[r.riesgo] ?? colorRiesgo.medio}`}>{r.riesgo}</span>
                  {r.tendencia && <span className="text-[11px] text-muted">{flecha[r.tendencia] ?? ""} {r.tendencia}</span>}
                </div>
                <p className="text-xs text-muted">
                  <span className="font-medium">Canal: {r.canal}.</span> {r.resumen}
                </p>
              </div>
            ))}
          </>
        )}
      </div>

      {/* ---------- Próximos eventos ---------- */}
      <div className="vc-card mb-3">
        <p className="mb-2 text-xs uppercase tracking-wide text-muted">Próximos datos que mueven el mercado</p>
        {proximos.map((e) => {
          const dias = diasHasta(e.fecha, hoy);
          return (
            <details key={`${e.tipo}-${e.fecha}`} className="border-b border-border py-1.5 last:border-0">
              <summary className="flex cursor-pointer items-center gap-2 text-sm">
                <span className="w-24 flex-shrink-0 text-xs text-muted">{fechaLarga(e.fecha)}</span>
                <span className="flex-1">{e.titulo}</span>
                <span className={`text-[11px] ${dias <= 1 ? "font-medium text-amb" : "text-muted"}`}>
                  {dias === 0 ? "hoy" : dias === 1 ? "mañana" : `en ${dias} días`}
                </span>
              </summary>
              <p className="mt-1 pl-[6.5rem] text-xs text-muted">
                {e.hora}. {queEsperar(e.tipo, { inflacion: ind!.inflacion.valor, tasa: ind!.tasa_fed.valor, desempleo: ind!.desempleo.valor })}
              </p>
            </details>
          );
        })}
        <p className="mt-2 text-[11px] text-muted">Te llega una notificación el día antes de cada uno y otra cuando sale el resultado.</p>
      </div>

      {/* ---------- Indicadores ---------- */}
      {GRUPOS.map((g) => (
        <div key={g} className="vc-card mb-3">
          <p className="mb-2 text-xs uppercase tracking-wide text-muted">{g}</p>
          {(Object.keys(INFO) as ClaveIndicador[])
            .filter((k) => INFO[k].grupo === g)
            .map((k) => {
              const i = ind![k];
              const info = INFO[k];
              if (!i) return null;
              const color = colorTendencia(i);
              const trazo = color === "text-teal" ? "#1D9E75" : color === "text-red" ? "#E24B4A" : "#8A8F98";
              return (
                <details key={k} className="border-b border-border py-2 last:border-0">
                  <summary className="flex cursor-pointer items-center gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium">{info.nombre}</p>
                      <p className="text-[11px] text-muted">
                        {i.nota ?? (i.anterior != null ? `Hace 3 meses: ${formato({ ...i, valor: i.anterior })}` : "")}
                      </p>
                    </div>
                    <Sparkline serie={i.serie} color={trazo} />
                    <div className="w-20 flex-shrink-0 text-right">
                      <p className="text-sm font-medium">{formato(i)}</p>
                      <p className={`text-[11px] ${color}`}>
                        {flecha[i.tendencia]} {i.tendencia}
                      </p>
                    </div>
                  </summary>
                  <div className="mt-2 space-y-1 rounded-lg bg-border/30 p-2 text-xs">
                    <p>
                      <span className="font-medium">Qué es: </span>
                      {info.que}
                    </p>
                    <p>
                      <span className="font-medium">Por qué importa: </span>
                      {info.porque}
                    </p>
                    <p>
                      <span className="font-medium text-teal">Si sube: </span>
                      {info.siSube}
                    </p>
                    <p>
                      <span className="font-medium text-red">Si baja: </span>
                      {info.siBaja}
                    </p>
                    {i.fecha && <p className="text-[11px] text-muted">Último dato: {i.fecha}</p>}
                  </div>
                </details>
              );
            })}
        </div>
      ))}

      {/* ---------- Cómo funciona el ciclo ---------- */}
      <details className="vc-card mb-3">
        <summary className="cursor-pointer text-sm font-medium">📚 Cómo funciona el ciclo económico</summary>
        <div className="mt-2 space-y-2 text-xs">
          <p>
            La economía se mueve en ciclos. La Reserva Federal (la Fed) es el chofer: usa las tasas de interés como freno y acelerador.
            Cuando la economía se calienta y suben los precios, frena (sube tasas). Cuando se enfría y hay despidos, acelera (baja tasas).
          </p>
          <p>
            <span className="font-medium">La cadena de la guerra:</span> conflicto → sube el petróleo → sube todo → inflación → la Fed sube tasas →
            préstamos caros → empresas ganan y contratan menos → más desempleo → la Fed baja tasas → empieza otra vuelta.
          </p>
          {ORDEN_FASES.map((k) => (
            <p key={k}>
              <span className="font-medium">
                {FASES[k].emoji} {FASES[k].nombre}:
              </span>{" "}
              {FASES[k].resumen}
            </p>
          ))}
          <p>
            <span className="font-medium">Reglas que casi siempre se cumplen:</span> las tasas le ganan a las noticias; el mercado se adelanta a la
            economía unos 6 meses; el desempleo sube tarde; las guerras asustan días o semanas, salvo que toquen el petróleo.
          </p>
          <p className="text-muted">
            El orden de las fases es predecible; el momento exacto no. Úsala para saber dónde estás y qué vigilar, no para adivinar fechas.
          </p>
        </div>
      </details>

      <div className="vc-card mb-3">
        <p className="mb-2 text-xs uppercase tracking-wide text-muted">Notificaciones</p>
        <NotificacionesToggle />
      </div>

      <p className="mb-6 text-center text-[11px] text-muted">
        Fuentes: FRED (Reserva Federal de St. Louis), Yahoo Finance, BLS y la Fed. Educativo; no es asesoría financiera.
      </p>
    </div>
  );
}
