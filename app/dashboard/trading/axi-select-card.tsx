"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

// Tarjeta de Axi Select en Trading (3 dic 2026, Joel). Reglas:
// - VICTOR NO recomienda cuánto depositar: el mínimo de $500 se presenta como
//   requisito de Axi para Axi Select, no como sugerencia de VICTOR.
// - La relación con Axi se divulga como "partner autorizado de Axi" (Joel, 3 dic 2026)
//   y Axi nunca es un requisito para usar VICTOR.
// - No se prometen ganancias; aviso de riesgo visible.
// El enlace lleva el ID de afiliado de WCV (45276).
const ENLACE_AXI = "https://records.axiaffiliates.com/visit/?bta=45276&brand=axitrader";
const CLAVE_ACEPTO = "victor_axi_select_acepto";

export default function AxiSelectCard() {
  const [abierto, setAbierto] = useState(false);
  const [acepto, setAcepto] = useState(false);
  const [montado, setMontado] = useState(false);

  useEffect(() => {
    setMontado(true);
    try {
      if (localStorage.getItem(CLAVE_ACEPTO) === "1") setAcepto(true);
    } catch {
      /* sin almacenamiento: se vuelve a pedir */
    }
  }, []);

  const continuar = () => {
    try {
      localStorage.setItem(CLAVE_ACEPTO, "1");
    } catch {
      /* ignorar */
    }
    window.open(ENLACE_AXI, "_blank", "noopener,noreferrer");
    setAbierto(false);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setAbierto(true)}
        className="mb-4 w-full overflow-hidden rounded-2xl p-4 text-left text-white shadow-md transition active:scale-[0.99]"
        style={{ background: "linear-gradient(135deg, #0B2545 0%, #13315C 55%, #1D9E75 100%)" }}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[12px] font-semibold uppercase tracking-wide" style={{ color: "#F5B301" }}>
              Axi Select · Programa de capital
            </p>
            <p className="mt-1 text-[18px] font-bold leading-snug">Tu disciplina puede ganarte capital para operar</p>
            <p className="mt-1 text-[14px] opacity-90">Hasta $1M del capital de Axi y hasta 80% de las ganancias. Sin cuota de inscripción.</p>
          </div>
          <span className="shrink-0 rounded-full bg-white/15 px-3 py-1.5 text-[13px] font-semibold">Ver cómo →</span>
        </div>
        <p className="mt-3 text-[11px] opacity-75">VICTOR es partner autorizado de Axi · El trading tiene alto riesgo de pérdida</p>
      </button>

      {abierto && montado && createPortal(
        // Portal al <body> con z-index alto: así el modal queda por encima del header y la
        // barra de navegación, y nunca se corta por arriba (3 dic 2026, Joel).
        <div className="fixed inset-0 z-[1000] flex items-end justify-center bg-black/50 sm:items-center sm:p-4" onClick={() => setAbierto(false)}>
          <div
            className="flex max-h-[85dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl bg-white sm:rounded-2xl"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-labelledby="axi-select-titulo"
          >
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-black/10 px-5 py-3">
              <h2 id="axi-select-titulo" className="text-lg font-semibold">Axi Select</h2>
              <button onClick={() => setAbierto(false)} className="text-muted text-lg" aria-label="Cerrar">✕</button>
            </div>
            <div className="overflow-y-auto px-5 pb-5 pt-4">

            <p className="text-[15px]">
              Axi Select es el programa de Axi para traders disciplinados: operas tu propia cuenta y, según tu
              desempeño, Axi te asigna capital suyo para operar en paralelo. No hay retos ni cuota de inscripción.
            </p>

            <h3 className="mt-4 text-[15px] font-semibold">Cómo funciona</h3>
            <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-[14px]">
              <li>Abres tu cuenta en Axi con el botón de abajo y te inscribes en Axi Select desde tu portal de Axi.</li>
              <li>Axi exige un depósito mínimo de $500 USD para entrar a Axi Select. Es un requisito de Axi, no una recomendación de VICTOR.</li>
              <li>Cierras al menos 20 trades y llegas a un Edge Score de 50, la medida de disciplina de Axi, para entrar a la primera etapa.</li>
              <li>Hay seis etapas. Cada una desbloquea más capital de Axi (hasta $1M) y una parte mayor de las ganancias (hasta 80%).</li>
            </ol>

            <p className="mt-3 rounded-lg bg-black/5 p-3 text-[14px]">
              <b>¿Prefieres empezar sin Axi Select?</b> Con el mismo botón puedes abrir una cuenta normal de Axi.
              Esas cuentas no tienen un mínimo fijo de Axi, y más adelante puedes entrar a Axi Select cuando quieras.
            </p>

            <h3 className="mt-4 text-[15px] font-semibold">Cómo te ayuda VICTOR</h3>
            <p className="mt-1 text-[14px]">
              El guardián, tus reglas y la bitácora miden lo mismo que Axi premia: consistencia y control del riesgo.
            </p>

            <div className="mt-4 rounded-lg p-3 text-[13px]" style={{ background: "#FFF6E0" }}>
              <p className="font-semibold">Antes de continuar</p>
              <ul className="mt-1 list-disc space-y-1 pl-5">
                <li>Operar CFDs y forex tiene alto riesgo: puedes perder todo lo que deposites. Usa solo dinero que puedas perder.</li>
                <li>Nadie garantiza ganancias ni que Axi te asigne capital. Las condiciones y la disponibilidad las decide Axi y pueden cambiar.</li>
                <li>VICTOR (West Capital Ventures) es partner autorizado de Axi. Abrir tu cuenta con este enlace no te cuesta nada extra.</li>
                <li>Usar Axi es opcional. VICTOR funciona igual con cualquier broker de MT5.</li>
              </ul>
            </div>

            <label className="mt-4 flex cursor-pointer items-start gap-2 text-[14px]">
              <input type="checkbox" className="mt-1" checked={acepto} onChange={(e) => setAcepto(e.target.checked)} />
              <span>Entiendo los riesgos, que VICTOR es partner autorizado de Axi y que la decisión de abrir la cuenta y cuánto depositar es mía.</span>
            </label>

            <button
              type="button"
              disabled={!acepto}
              onClick={continuar}
              className="vc-btn-primary mt-4 inline-flex w-full items-center justify-center disabled:opacity-50"
            >
              Abrir mi cuenta en Axi
            </button>
            <p className="mt-2 text-center text-[12px] text-muted">Se abre el sitio de Axi en otra pestaña.</p>
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  );
}
