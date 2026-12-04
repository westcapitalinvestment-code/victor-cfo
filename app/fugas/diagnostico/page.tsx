"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { marcarEmbudo } from "@/lib/embudo";

// Diagnóstico de fugas (4 dic 2026, Joel). 5 preguntas de Sí/No sobre hábitos
// que casi ningún dueño de negocio hace. Cada "No" enseña el dato de un estudio
// real (con su fuente). Al final, estimado y captura de email → serie de correos
// de negocio (/api/leads/diagnostico). Nada de números inventados.

type Pregunta = { id: string; q: string; dato: string; fuente: string };

const PREGUNTAS: Pregunta[] = [
  {
    id: "revisa",
    q: "¿Revisas línea por línea, cada mes, los estados del banco y las tarjetas del negocio?",
    dato: "Un fraude interno típico dura 12 meses antes de que alguien lo descubra. Donde se revisan los datos con regularidad, la duración bajó de 24 a 10 meses y la pérdida mediana bajó 52%.",
    fuente: "ACFE, Occupational Fraud 2024: A Report to the Nations",
  },
  {
    id: "suscripciones",
    q: "¿Tienes una lista al día de todas las suscripciones y software que paga tu negocio?",
    dato: "En un mes promedio, el 53% de las licencias de software que pagan las empresas no se usan.",
    fuente: "Zylo, SaaS Management Index",
  },
  {
    id: "renovaciones",
    q: "¿Cancelas o renegocias lo que no usas antes de que se renueve solo?",
    dato: "El 70% de los contratos de software se renovaron aunque se usaban poco.",
    fuente: "Zylo, SaaS Management Index 2023",
  },
  {
    id: "cobros",
    q: "¿Le das seguimiento a cada factura que pasa de 30 días sin cobrar?",
    dato: "El 59% de los pequeños negocios tiene facturas vencidas por más de 30 días. Los que tienen facturas sin pagar tienen, en promedio, $17,700 por cobrar.",
    fuente: "Intuit QuickBooks, 2026 Small Business Late Payments Report",
  },
  {
    id: "doce_meses",
    q: "¿Tienes los últimos 12 meses de banco y tarjetas organizados en un solo lugar?",
    dato: "Entre el 0.8% y el 2% de lo que paga una organización al año son pagos duplicados o erróneos (la mediana es 1.5%). Sin el año completo a la vista, no se ven.",
    fuente: "APQC, Open Standards Benchmarking: Accounts Payable",
  },
];

const RANGOS = [
  { v: "<100k", t: "Menos de $100K", medio: 60000 },
  { v: "100k-250k", t: "$100K – $250K", medio: 175000 },
  { v: "250k-500k", t: "$250K – $500K", medio: 375000 },
  { v: "500k-1m", t: "$500K – $1M", medio: 750000 },
  { v: ">1m", t: "Más de $1M", medio: 1500000 },
];

const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

export default function Diagnostico() {
  const [resp, setResp] = useState<Record<string, boolean>>({});
  const [gastos, setGastos] = useState("");
  const [email, setEmail] = useState("");
  const [nombre, setNombre] = useState("");
  const [web, setWeb] = useState("");
  const [estado, setEstado] = useState<"" | "enviando" | "ok" | "error">("");
  const [error, setError] = useState("");
  const [utm, setUtm] = useState("utm_source=web&utm_medium=diagnostico&utm_campaign=fugas-diagnostico");

  useEffect(() => {
    marcarEmbudo("vista_diagnostico");
    const q = new URLSearchParams(window.location.search);
    const p = new URLSearchParams();
    q.forEach((v, k) => {
      if (k.startsWith("utm_")) p.set(k, v);
    });
    if (!(p.get("utm_campaign") ?? "").toLowerCase().includes("fuga")) p.set("utm_campaign", "fugas-diagnostico");
    if (!p.get("utm_source")) p.set("utm_source", "web");
    setUtm(p.toString());
  }, []);

  const contestadas = PREGUNTAS.filter((p) => p.id in resp).length;
  const listo = contestadas === PREGUNTAS.length;
  const enRiesgo = PREGUNTAS.filter((p) => resp[p.id] === false);
  const rango = RANGOS.find((r) => r.v === gastos);

  useEffect(() => {
    if (listo) marcarEmbudo("diagnostico_resultado");
  }, [listo]);

  async function enviar(e: React.FormEvent) {
    e.preventDefault();
    setEstado("enviando");
    setError("");
    try {
      const r = await fetch("/api/leads/diagnostico", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, nombre, puntos: enRiesgo.length, gastos, web }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || "No se pudo enviar.");
      marcarEmbudo("diagnostico_email_ok");
      setEstado("ok");
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo enviar.");
      setEstado("error");
    }
  }

  const registro = `/registro?plan=pro&ciclo=mensual&trading=0&origen=diagnostico&${utm}`;
  const verde =
    "inline-flex w-full items-center justify-center gap-2 rounded-full bg-[#19E68C] px-8 py-4 text-lg font-bold text-[#07090D] shadow-[0_0_40px_-5px_rgba(25,230,140,0.55)] transition hover:brightness-110 disabled:opacity-60";
  const boton = (activo: boolean, rojo: boolean) =>
    `flex-1 rounded-full border px-4 py-2.5 font-semibold transition ${
      activo ? (rojo ? "border-[#FF3D5A] bg-[#FF3D5A]/15 text-[#FF8A9C]" : "border-[#19E68C] bg-[#19E68C]/15 text-[#19E68C]") : "border-white/15 text-[#C9D2DA] hover:border-white/30"
    }`;

  return (
    <main className="min-h-screen bg-[#07090D] text-[#F2F5F7]" style={{ fontFamily: "ui-sans-serif, system-ui, sans-serif" }}>
      <div className="mx-auto max-w-xl px-5 py-6">
        <header className="mb-8 flex items-center gap-3">
          <img src="/victor-avatar.png" width={32} height={32} alt="VICTOR" className="rounded-full bg-white" />
          <span className="font-bold tracking-wide">VICTOR</span>
        </header>

        <section>
          <p className="mb-2 text-xs font-bold uppercase tracking-[0.2em] text-[#FF3D5A]">Diagnóstico de fugas · 1 minuto</p>
          <h1 className="mb-3 text-4xl font-bold leading-tight">¿Cuánto se le escapa a tu negocio sin que lo veas?</h1>
          <p className="text-lg text-[#C9D2DA]">5 preguntas. Contesta con honestidad: nadie más ve tus respuestas.</p>
        </section>

        <section className="mt-8 flex flex-col gap-4">
          {PREGUNTAS.map((p, i) => (
            <div key={p.id} className="rounded-2xl border border-white/10 bg-[#0E131A] p-4">
              <p className="font-semibold">
                <span className="mr-2 text-[#7D8A96]">{i + 1}.</span>
                {p.q}
              </p>
              <div className="mt-3 flex gap-3">
                <button type="button" className={boton(resp[p.id] === true, false)} onClick={() => setResp({ ...resp, [p.id]: true })}>
                  Sí
                </button>
                <button type="button" className={boton(resp[p.id] === false, true)} onClick={() => setResp({ ...resp, [p.id]: false })}>
                  No
                </button>
              </div>
              {resp[p.id] === false && (
                <div className="mt-3 rounded-xl bg-[#FF3D5A]/5 p-3 text-[15px] text-[#C9D2DA]">
                  {p.dato}
                  <span className="mt-1 block text-xs text-[#7D8A96]">Fuente: {p.fuente}</span>
                </div>
              )}
            </div>
          ))}

          <div className="rounded-2xl border border-white/10 bg-[#0E131A] p-4">
            <p className="font-semibold">Opcional: ¿cuánto paga tu negocio en gastos al año, más o menos?</p>
            <select
              value={gastos}
              onChange={(e) => setGastos(e.target.value)}
              className="mt-3 w-full rounded-xl border border-white/15 bg-[#07090D] px-3 py-2.5 text-[#F2F5F7]"
            >
              <option value="">Prefiero no decir</option>
              {RANGOS.map((r) => (
                <option key={r.v} value={r.v}>
                  {r.t}
                </option>
              ))}
            </select>
          </div>
        </section>

        {!listo && <p className="mt-6 text-center text-sm text-[#7D8A96]">Llevas {contestadas} de {PREGUNTAS.length}</p>}

        {listo && (
          <section className="mt-8 rounded-2xl border border-[#FF3D5A]/30 bg-[#FF3D5A]/5 p-5">
            <p className="text-sm font-bold uppercase tracking-[0.15em] text-[#FF3D5A]">Tu resultado</p>
            <p className="mt-2 text-3xl font-bold">
              {enRiesgo.length} de 5 {enRiesgo.length === 1 ? "hábito" : "hábitos"} en riesgo
            </p>
            <p className="mt-2 text-[15px] text-[#C9D2DA]">
              {enRiesgo.length === 0
                ? "Estás por encima de casi todos. Aun así, VICTOR puede hacer este trabajo por ti cada mes."
                : enRiesgo.length <= 2
                  ? "Vas bien, pero hay huecos por donde se puede ir dinero sin que lo notes."
                  : "No es descuido: casi ningún dueño de negocio tiene tiempo para esto. Pero es justo por donde se va el dinero."}
            </p>
            {rango && enRiesgo.length > 0 && (
              <p className="mt-3 text-[15px] text-[#C9D2DA]">
                Con gastos de {rango.t} al año, el rango de pagos duplicados o erróneos que reporta APQC (0.8% a 2%) sería entre{" "}
                <b className="text-[#F2F5F7]">{usd(rango.medio * 0.008)}</b> y <b className="text-[#F2F5F7]">{usd(rango.medio * 0.02)}</b> al año, sin contar
                suscripciones que no usas ni facturas sin cobrar.
              </p>
            )}
            {resp.cobros === false && (
              <p className="mt-3 text-[15px] text-[#C9D2DA]">
                Y si tienes facturas sin cobrar, el promedio de los pequeños negocios es <b className="text-[#F2F5F7]">$17,700</b> por cobrar (QuickBooks 2026).
              </p>
            )}

            {estado === "ok" ? (
              <div className="mt-5 rounded-xl bg-[#19E68C]/10 p-4">
                <p className="font-semibold text-[#19E68C]">Listo. Revisa tu correo.</p>
                <p className="mt-1 text-[15px] text-[#C9D2DA]">Te enviamos cómo VICTOR hace estas 5 cosas por ti. Si no lo ves, mira en Promociones o Spam.</p>
                <Link href={registro} onClick={() => marcarEmbudo("clic_diagnostico_registro")} className={`${verde} mt-4`}>
                  Ver las fugas de mi negocio →
                </Link>
                <p className="mt-2 text-center text-sm text-[#7D8A96]">Prueba 7 días · sin tarjeta</p>
              </div>
            ) : (
              <form onSubmit={enviar} className="mt-5 flex flex-col gap-3">
                <p className="font-semibold">¿Quieres saber cómo VICTOR hace estas 5 cosas por ti?</p>
                <input
                  value={nombre}
                  onChange={(e) => setNombre(e.target.value)}
                  placeholder="Tu nombre (opcional)"
                  className="rounded-xl border border-white/15 bg-[#07090D] px-4 py-3 text-[#F2F5F7] placeholder:text-[#5B6874]"
                />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Tu email"
                  className="rounded-xl border border-white/15 bg-[#07090D] px-4 py-3 text-[#F2F5F7] placeholder:text-[#5B6874]"
                />
                <input
                  tabIndex={-1}
                  autoComplete="off"
                  value={web}
                  onChange={(e) => setWeb(e.target.value)}
                  className="hidden"
                  aria-hidden="true"
                  name="web"
                />
                <button type="submit" disabled={estado === "enviando"} className={verde}>
                  {estado === "enviando" ? "Enviando…" : "Envíame cómo VICTOR me ayuda →"}
                </button>
                {error && <p className="text-sm text-[#FF8A9C]">{error}</p>}
                <p className="text-xs text-[#7D8A96]">Te enviaremos 3 correos sobre VICTOR CFO. Puedes darte de baja con un clic.</p>
              </form>
            )}
          </section>
        )}

        <p className="mt-10 text-xs leading-relaxed text-[#5B6874]">
          Los datos vienen de estudios publicados (ACFE 2024, Zylo, Intuit QuickBooks 2026 y APQC) y no son un cálculo de tu negocio. El estimado
          usa el punto medio del rango que escogiste. VICTOR no es asesoría financiera ni contable.
        </p>
      </div>
    </main>
  );
}
