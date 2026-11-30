"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { marcarEmbudo } from "@/lib/embudo";
import { marcarCookieTradingCliente, PRECIO_CORE_TRADING } from "@/lib/trading-plan";

// Landing de VICTOR Core + Trading.
// 19 nov 2026 — primera versión (pedido de Joel): no vendemos un bot que gana,
// vendemos lo que evita que pierdas la cuenta.
// 21 nov 2026 — rediseño para que se vea igual que los anuncios de Meta
// (fondo oscuro, verde/rojo de trading, Space Grotesk + JetBrains Mono) y
// repita su mensaje: "Fondéate tú", "Haz la cuenta", "Empresario del
// trading", "Tu CFO y mentor de trading". Joel pidió que la gente se
// empodere y lo vea como algo serio, y que sea CORTA (4 bloques, poco
// texto). En vez de comparar precios de prop firms: "solo $179/año, lo que
// gastabas en evaluaciones ponlo a trabajar en tu cuenta". La parte de
// banco/presupuesto NO se vende aquí (distrae); se le muestra después por
// email y por VICTOR.
// El botón lleva a /registro con Core + Trading (cookie vc_trading, que lee
// el checkout) y conserva los UTM del anuncio.

// Fuentes servidas desde /public/fonts (no next/font/google: en el build de
// Vercel del 21 nov 2026 falló al descargarlas de Google y tumbó el deploy).
const sg = { className: "vt-sg" };
const jb = { className: "vt-jb" };
const FUENTES_CSS = [500, 700]
  .map(
    (w) =>
      `@font-face{font-family:"VT Space Grotesk";font-weight:${w};font-display:swap;src:url(/fonts/space-grotesk-latin-${w}-normal.woff2) format("woff2")}` +
      `@font-face{font-family:"VT JetBrains Mono";font-weight:${w};font-display:swap;src:url(/fonts/jetbrains-mono-latin-${w}-normal.woff2) format("woff2")}`,
  )
  .join("") +
  `.vt-sg{font-family:"VT Space Grotesk",ui-sans-serif,system-ui,sans-serif}.vt-jb{font-family:"VT JetBrains Mono",ui-monospace,monospace}`;


function Etiqueta({ children }: { children: ReactNode }) {
  return <p className={`${jb.className} mb-3 text-xs font-bold uppercase tracking-[0.2em] text-[#19E68C]`}>{children}</p>;
}


function Tarjeta({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-2xl border border-white/10 bg-[#0E131A] p-5 shadow-[0_20px_60px_-20px_rgba(0,0,0,0.8)] ${className}`}>{children}</div>;
}


// Réplica del guardián 4.1 en MT5 (datos de ejemplo, 28 nov 2026): botones
// VENDER / COMPRAR con el lote, Reglas y Horario, la línea roja de Stop Loss
// que se arrastra, el P/L junto a la entrada y la cuenta regresiva de la vela.
function MockPanel() {
  // velas de ejemplo: [apertura, cierre, máximo, mínimo] en px (y crece hacia abajo)
  const velas: [number, number, number, number][] = [
    [118, 104, 100, 122], [104, 110, 98, 114], [110, 96, 92, 113], [96, 100, 90, 104], [100, 86, 82, 103],
    [86, 92, 80, 95], [92, 78, 74, 94], [78, 84, 72, 88], [84, 70, 66, 87], [70, 74, 64, 78],
    [74, 62, 58, 77],
  ];
  return (
    <div>
      <Tarjeta className={`${jb.className} mx-auto w-full max-w-[420px] !p-4 text-[12px]`}>
        <div className="mb-3 flex items-center justify-between">
          <span className="text-[12px] text-[#7D8A96]">XAUUSD, M15 · Gold</span>
          <span className="rounded-full bg-[#19E68C]/15 px-2 py-0.5 text-[11px] font-bold text-[#19E68C]">● GUARDIÁN ACTIVO</span>
        </div>
        <div className="mb-3 grid grid-cols-4 gap-1.5 text-[11px] font-bold">
          <span className="rounded-md bg-[#46464A] py-2 text-center text-white/70">VENDER</span>
          <span className="rounded-md bg-[#2E8B57] py-2 text-center text-white">COMPRAR 0.26</span>
          <span className="rounded-md bg-[#285AA0] py-2 text-center text-white">Reglas</span>
          <span className="rounded-md bg-[#285AA0] py-2 text-center text-white">Horario</span>
        </div>
        <p className="text-[#F5B544]">OK | perdedores hoy: 1/3 | trades: 2/4</p>
        <p className="text-[#19E68C]">COMPRA 0.26 lotes | SL 11.5 pips | riesgo $29.90 / $30.00</p>
        <p className="text-[#7D8A96]">P/L hoy: <span className="text-[#19E68C]">+$86.40</span></p>

        <svg viewBox="0 0 380 170" className="mt-3 w-full rounded-lg bg-[#0A0E13]" role="img" aria-label="Gráfico de ejemplo con la línea de Stop Loss">
          {[30, 60, 90, 120, 150].map((y) => (
            <line key={y} x1="0" x2="380" y1={y} y2={y} stroke="#1A222C" strokeWidth="1" />
          ))}
          {velas.map(([a, c, h, l], k) => {
            const x = 18 + k * 22;
            const sube = c < a;
            const col = sube ? "#19E68C" : "#FF3D5A";
            return (
              <g key={k}>
                <line x1={x} x2={x} y1={h} y2={l} stroke={col} strokeWidth="1.2" />
                <rect x={x - 6} y={Math.min(a, c)} width="12" height={Math.max(2, Math.abs(a - c))} fill={col} rx="1" />
              </g>
            );
          })}
          {/* entrada con su P/L */}
          <line x1="0" x2="380" y1="86" y2="86" stroke="#4A90E2" strokeWidth="1" strokeDasharray="2 3" />
          <rect x="244" y="72" width="108" height="14" rx="3" fill="#0A0E13" />
          <text x="350" y="83" fill="#4A90E2" fontSize="10" fontWeight="700" textAnchor="end">{"<< entrada +$12.40"}</text>
          <rect x="358" y="76" width="14" height="12" rx="2" fill="#3A2226" />
          <text x="365" y="85" fill="#FF3D5A" fontSize="9" fontWeight="700" textAnchor="middle">X</text>
          {/* línea de Stop Loss que se arrastra */}
          <line x1="0" x2="380" y1="132" y2="132" stroke="#FF3D5A" strokeWidth="2" strokeDasharray="7 5" />
          <text x="372" y="127" fill="#FF3D5A" fontSize="10" fontWeight="700" textAnchor="end">Stop Loss</text>
          <text x="10" y="160" fill="#5B6874" fontSize="9">↕ arrástrala: el lote se ajusta solo</text>
          <text x="372" y="160" fill="#7D8A96" fontSize="9" textAnchor="end">Cierra la vela en 08:42</text>
        </svg>
      </Tarjeta>
      <p className={`${jb.className} mt-2 text-center text-[11px] text-[#5B6874]`}>Ejemplo ilustrativo</p>
    </div>
  );
}

// 24 nov 2026: el anuncio "5 – Un mal día" trae casi todo el tráfico y habla
// del trade de revancha; la portada hablaba de cuentas de fondeo. Quien llega de
// ese anuncio (o con ?v=maldia) ve una portada con su mismo mensaje.
// 28 nov 2026: se suma el anuncio "6 – Mal día (video)" (el de más tráfico), que
// estaba viendo la portada de inversionista en vez de la del mal día.
const ANUNCIOS_MAL_DIA = ["52631811859045", "52632344307445"];

export default function TradingLanding() {
  const [href, setHref] = useState("/registro?plan=core&ciclo=mensual&trading=1");
  const [planHref, setPlanHref] = useState("/trading/plan");
  const [malDia, setMalDia] = useState(false);
  const [fijo, setFijo] = useState(false);
  useEffect(() => {
    const alBajar = () => setFijo(window.scrollY > 500);
    window.addEventListener("scroll", alBajar, { passive: true });
    return () => window.removeEventListener("scroll", alBajar);
  }, []);
  useEffect(() => {
    marcarCookieTradingCliente();
    marcarEmbudo("vista_trading");
    // Conserva los UTM del anuncio en el enlace de registro.
    const q = new URLSearchParams(window.location.search);
    const p = new URLSearchParams({ plan: "core", ciclo: "mensual", trading: "1" });
    q.forEach((v, k) => {
      if (k.startsWith("utm_")) p.set(k, v);
    });
    // Link de Trading del vendedor (30 nov 2026): /trading?socio=CODIGO.
    const socio = q.get("socio");
    if (socio && /^[A-Z0-9]{4,20}$/i.test(socio)) p.set("socio", socio.toUpperCase());
    setHref(`/registro?${p.toString()}`);
    const pu = new URLSearchParams();
    q.forEach((v, k) => {
      if (k.startsWith("utm_")) pu.set(k, v);
    });
    setPlanHref(`/trading/plan${pu.toString() ? `?${pu.toString()}` : ""}`);
    setMalDia(q.get("v") === "maldia" || ANUNCIOS_MAL_DIA.includes(q.get("utm_content") ?? ""));
  }, []);

  const botonRegistro = (texto: string) => (
    <Link
      href={href}
      onClick={() => marcarEmbudo("clic_cta_trading")}
      className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-[#19E68C] px-9 py-4 text-lg font-bold text-[#07090D] shadow-[0_0_40px_-5px_rgba(25,230,140,0.6)] transition hover:brightness-110 sm:w-auto"
    >
      {texto} <span aria-hidden>→</span>
    </Link>
  );

  const anual = PRECIO_CORE_TRADING.anual;
  const mensual = PRECIO_CORE_TRADING.mensual;

  const pasos = [
    { t: "Arma tu plan", d: "Contestas 4 preguntas y VICTOR te propone cuánto arriesgar por trade, tu límite del día y cuándo parar. En 1 minuto.", s: "cuenta $3,000 · riesgo $30 · límite $90/día" },
    { t: "Conecta tu MT5", d: "Instalas el guardián en tu MetaTrader 5 y lo vinculas con un código de 6 dígitos. Sin contraseñas ni configuraciones raras.", s: "Código: 482 913 ✓" },
    { t: "Opera como siempre", d: "Tú decides las entradas. El guardián calcula tu lote, pone tu stop y te frena cuando llegas a tu límite del día.", s: "lote 0.26 · stop 1.15 · riesgo $29.90" },
    { t: "Revisa con VICTOR", d: "Cada trade llega solo a tu bitácora. VICTOR revisa tus números contigo y te dice qué te funciona y qué ajustar.", s: "plan cumplido 92% este mes" },
  ];

  const confianza = [
    { t: "No mueve tu dinero", d: "Tu capital se queda en tu broker, a tu nombre. VICTOR no deposita, no retira ni mueve tu dinero." },
    { t: "No opera por ti", d: "No da señales ni abre trades. Solo aplica las reglas que tú pusiste, para que un mal día no te borre la semana." },
    { t: "Tus reglas, siempre", d: "Tú decides los límites y los puedes cambiar cuando quieras. VICTOR te sugiere, tú apruebas." },
    { t: "Sin compromiso", d: "Pruébalo 7 días sin tarjeta. Si no es para ti, no haces nada y no pagas nada." },
  ];

  return (
    <main
      className={`${sg.className} min-h-screen bg-[#07090D] text-[#F2F5F7]`}
      style={{
        backgroundImage:
          "radial-gradient(circle at 85% 0%, rgba(25,230,140,0.16), rgba(25,230,140,0) 40%), radial-gradient(circle at 0% 55%, rgba(25,230,140,0.07), rgba(25,230,140,0) 35%), linear-gradient(rgba(255,255,255,0.03) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.03) 1px, transparent 1px)",
        backgroundSize: "100% 100%, 100% 100%, 54px 54px, 54px 54px",
      }}
    >
      <style dangerouslySetInnerHTML={{ __html: FUENTES_CSS }} />
      {/* Botón fijo abajo en el celular (30 nov 2026), aparece al bajar. */}
      {fijo && (
        <div className="fixed inset-x-0 bottom-0 z-50 border-t border-white/10 bg-[#07090D]/95 px-4 py-3 backdrop-blur md:hidden">
          <Link
            href={href}
            onClick={() => marcarEmbudo("clic_cta_trading")}
            className="flex w-full items-center justify-center gap-2 rounded-full bg-[#19E68C] py-3 text-base font-bold text-[#07090D]"
          >
            Pruébalo 7 días <span aria-hidden>→</span>
          </Link>
          <p className="mt-1 text-center text-[11px] text-[#7D8A96]">Sin tarjeta · cancelas cuando quieras</p>
        </div>
      )}
      <div className="mx-auto max-w-6xl px-5 pb-24 pt-6 md:py-10">
        <header className="mb-8 flex items-center justify-between md:mb-20">
          <Link href="/" className="flex items-center gap-3">
            <img src="/victor-avatar.png" width={36} height={36} alt="VICTOR" className="rounded-full bg-white" />
            <span className="flex flex-col leading-tight">
              <span className="font-bold tracking-wide">VICTOR</span>
              <span className={`${jb.className} text-[10px] tracking-[0.2em] text-[#19E68C]`}>TU CFO Y MENTOR DE TRADING</span>
            </span>
          </Link>
          <Link href="/login" className="text-sm text-[#C9D2DA] underline underline-offset-4">
            Entrar
          </Link>
        </header>

        {/* 1. GANCHO */}
        <section className="mb-20 grid items-center gap-10 md:mb-32 md:grid-cols-[1.15fr_1fr]">
          <div>
            <Etiqueta>Trading con disciplina · MT5</Etiqueta>
            {malDia ? (
              <>
                <h1 className="mb-4 text-4xl font-bold leading-[0.98] tracking-tight md:mb-5 md:text-7xl">
                  ¿Un mal día te borra la semana?
                  <br />
                  <span className="text-[#19E68C]">VICTOR te frena antes del trade de revancha.</span>
                </h1>
                <p className="mb-6 max-w-xl text-lg text-[#C9D2DA] md:mb-8 md:text-xl">
                  Tu stop, tu lote y tu límite del día, puestos solos en MT5. Como una prop firm, pero en tu cuenta.
                </p>
              </>
            ) : (
              <>
                {/* 24 nov 2026 (Joel): fuera "Deja de pagar cuentas de fondeo"; que se
                    vea como inversión y disciplina, algo que la gente recomiende. */}
                <h1 className="mb-4 text-4xl font-bold leading-[0.98] tracking-tight md:mb-5 md:text-7xl">
                  Conviértete en inversionista.
                  <br />
                  <span className="text-[#19E68C]">Maneja tu trading como un negocio.</span>
                </h1>
                {/* 30 nov 2026: en el celular el botón quedaba muy abajo (99% se iba sin
                    tocarlo). Arriba va una sola línea; el texto largo pasa debajo del botón. */}
                <p className="mb-6 max-w-xl text-lg text-[#C9D2DA] md:mb-8 md:text-xl">
                  VICTOR aplica tu plan en MT5: calcula tu lote, pone tu stop y te frena en tu límite del día.
                </p>
              </>
            )}
            {/* 28 nov 2026 (Joel): el botón principal lleva directo a la cuenta
                (antes al cuestionario: muchos pasos antes de ver valor), sin decir
                "gratis" (huele a truco). Se aclara que es para MT5. */}
            {botonRegistro("Comienza ahora")}
            <p className="mt-3 text-sm text-[#C9D2DA]">Prueba 7 días · sin tarjeta · cancelas cuando quieras</p>
            <div className={`${jb.className} mt-4 flex flex-wrap gap-2 text-[11px] font-bold`}>
              {["Tu capital se queda en tu broker", "Tú decides cada trade"].map((x) => (
                <span key={x} className="rounded-full border border-[#19E68C]/40 bg-[#19E68C]/5 px-3 py-1 text-[#19E68C]">
                  ✓ {x}
                </span>
              ))}
            </div>
            {!malDia && <div className="mt-8">
                <p className="mb-4 max-w-xl text-base text-[#C9D2DA] md:text-lg">
                  La riqueza en el trading no viene de un gran trade, viene de trades bien manejados. Toma ventaja como lo hacen los profesionales: con reglas
                  claras, riesgo controlado y números que se revisan cada semana. Para tu retiro, la vida que quieres vivir y tu legado.
                </p>
                <p className="max-w-xl text-base text-[#C9D2DA] md:text-lg">
                  Los grandes no ganan todos los trades: <b className="text-[#F2F5F7]">pierden poco cuando pierden.</b> VICTOR aplica tu plan en MT5 y revisa tus
                  números contigo, como lo haría un CFO.
                </p>
            </div>}
            <p className={`${jb.className} mt-4 max-w-xl text-xs leading-relaxed text-[#7D8A96]`}>
              Para MetaTrader 5 (Windows, Mac o VPS). ¿Estás en el celular? Crea tu cuenta ahora y lo conectas después desde tu computadora.
            </p>
            <p className="mt-4 text-[#C9D2DA]">
              ¿Prefieres ver tu plan primero?{" "}
              <Link href={planHref} onClick={() => marcarEmbudo("clic_plan")} className="font-bold text-[#19E68C] underline underline-offset-4">
                Ármalo en 1 minuto
              </Link>
            </p>
          </div>
          <MockPanel />
        </section>

        {/* 2. CONFIANZA — 24 nov 2026 (Joel: quitar el precio de arriba, que se vea
            como un paso a paso, confiable y que den ganas de probarlo). */}
        <section className="mb-24 md:mb-32">
          <div className={`${jb.className} flex flex-wrap justify-center gap-3 text-sm font-bold`}>
            {["Tu capital se queda en tu broker", "Tú decides cada trade", "Prueba 7 días sin tarjeta"].map((x) => (
              <span key={x} className="rounded-full border border-[#19E68C]/40 bg-[#19E68C]/5 px-4 py-2 text-[#19E68C]">
                ✓ {x}
              </span>
            ))}
          </div>
        </section>

        <section className="-mt-12 mb-24 md:-mt-16 md:mb-32">
          <p className="text-center text-3xl font-bold tracking-tight md:text-5xl">
            Invertir <span className="text-[#19E68C]">·</span> Proteger <span className="text-[#19E68C]">·</span> Crecer{" "}
            <span className="text-[#19E68C]">·</span> <span className="text-[#19E68C]">Legado</span>
          </p>
        </section>

        {/* 3. PASO A PASO */}
        <section className="mb-24 md:mb-32">
          <div className="mb-12 text-center">
            <Etiqueta>Cómo funciona</Etiqueta>
            <h2 className="mx-auto max-w-3xl text-3xl font-bold leading-tight tracking-tight md:text-5xl">
              De cero a operar con reglas <span className="text-[#19E68C]">en 4 pasos.</span>
            </h2>
          </div>
          <ol className="mx-auto grid max-w-4xl gap-5">
            {pasos.map((p, i) => (
              <li key={p.t}>
                <Tarjeta className="flex flex-col gap-4 md:flex-row md:items-center md:gap-6">
                  <span
                    className={`${jb.className} flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-[#19E68C]/50 bg-[#19E68C]/10 text-lg font-bold text-[#19E68C]`}
                  >
                    {i + 1}
                  </span>
                  <div className="flex-1">
                    <p className="text-2xl font-bold leading-tight">{p.t}</p>
                    <p className="mt-1 text-[#C9D2DA]">{p.d}</p>
                  </div>
                  <p className={`${jb.className} rounded-lg bg-white/5 px-3 py-2 text-[13px] text-[#19E68C] md:max-w-[240px]`}>{p.s}</p>
                </Tarjeta>
              </li>
            ))}
          </ol>
          <div className="mt-10 text-center">{botonRegistro("Haz tu prueba")}</div>
        </section>

        {/* 4. TRANQUILIDAD */}
        <section className="mb-24 md:mb-32">
          <div className="mb-10 text-center">
            <Etiqueta>Tu cuenta, tus reglas</Etiqueta>
            <h2 className="mx-auto max-w-3xl text-3xl font-bold leading-tight tracking-tight md:text-5xl">Lo que VICTOR hace, y lo que no.</h2>
          </div>
          <div className="mx-auto grid max-w-4xl gap-5 md:grid-cols-2">
            {confianza.map((c) => (
              <Tarjeta key={c.t}>
                <p className="text-xl font-bold leading-tight">
                  <span className="text-[#19E68C]">✓</span> {c.t}
                </p>
                <p className="mt-2 text-[#C9D2DA]">{c.d}</p>
              </Tarjeta>
            ))}
          </div>
        </section>

        {/* BROKERS — mucha gente no conoce MT5 ni los brokers (pedido de Joel,
            21 nov 2026). Solo ejemplos verificados que ofrecen MT5; en EE.UU. y
            PR solo brokers registrados en CFTC/NFA pueden ofrecerlo. No es
            recomendación. */}
        <section className="mb-24 md:mb-32">
          <Tarjeta className="mx-auto max-w-4xl p-8 md:p-10">
            <div className="mb-6 text-center">
              <Etiqueta>¿No tienes broker?</Etiqueta>
              <h2 className="text-2xl font-bold leading-tight md:text-3xl">MetaTrader 5 es gratis.</h2>
              <p className="mt-2 text-[#C9D2DA]">Algunos brokers que lo ofrecen:</p>
            </div>
            <div className="grid gap-6 md:grid-cols-2">
              {[
                // Axi primero: es el que usa Joel. Acepta PR, Latam y España,
                // pero NO residentes de EE.UU. continental (no es NFA).
                { r: "Puerto Rico, Latinoamérica y España", b: ["Axi", "IC Markets", "Pepperstone", "XM", "Exness"] },
                { r: "Estados Unidos", b: ["FOREX.com", "OANDA", "Trading.com"] },
              ].map((g) => (
                <div key={g.r}>
                  <p className={`${jb.className} mb-3 text-xs font-bold uppercase tracking-widest text-[#7D8A96]`}>{g.r}</p>
                  <div className="flex flex-wrap gap-2">
                    {g.b.map((n, i) => (
                      <span
                        key={n}
                        className={`rounded-full border px-4 py-2 text-sm font-bold ${i === 0 && n === "Axi" ? "border-[#19E68C]/60 bg-[#19E68C]/10 text-[#19E68C]" : "border-white/15 bg-white/5"}`}
                      >
                        {n}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            <p className="mt-6 text-center text-xs text-[#5B6874]">
              Ejemplos, no recomendaciones. Antes de abrir cuenta, verifica que el broker acepte clientes de tu país y permita asesores expertos (EAs). VICTOR te ayuda a
              conectarlo.
            </p>
          </Tarjeta>
        </section>

        {/* 4. CIERRE */}
        <section className="pb-10 text-center">
          <h2 className="mx-auto mb-8 max-w-3xl text-4xl font-bold leading-tight tracking-tight md:text-6xl">
            Empieza tu negocio <span className="text-[#19E68C]">de trading.</span>
          </h2>
          <div className="flex flex-col items-center gap-3">
            {botonRegistro("Comienza ahora")}
            <Link href={planHref} onClick={() => marcarEmbudo("clic_plan")} className="text-[#C9D2DA] underline underline-offset-4">
              o arma tu plan primero en 1 minuto
            </Link>
          </div>
          <p className="mt-6 text-base font-bold text-[#F2F5F7]">
            <span className="text-[#19E68C]">Sin tarjeta.</span> Si no es para ti, no haces nada y no pagas nada.
          </p>
          <p className={`${jb.className} mt-3 text-xs leading-relaxed text-[#7D8A96]`}>
            Después de la prueba: ${mensual}/mes o ${anual}/año · Cancela cuando quieras
            <br />
            MetaTrader 5 · Windows y Mac · Incluye VICTOR Core
          </p>
          <p className="mx-auto mt-12 max-w-2xl text-xs leading-relaxed text-[#5B6874]">
            VICTOR no da señales ni opera por ti, y no es asesoría financiera. Trading con apalancamiento conlleva alto riesgo; el guardián ayuda a cumplir tus reglas, pero no
            garantiza resultados. Los números de esta página son ejemplos ilustrativos.
          </p>
        </section>
      </div>
    </main>
  );
}
