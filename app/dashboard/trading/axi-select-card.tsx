"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

// Tarjeta de Axi Select en Trading (3 dic 2026, Joel). Reglas:
// - VICTOR NO recomienda cuánto depositar: el mínimo de $500 se presenta como
//   requisito de Axi para Axi Select, no como sugerencia de VICTOR.
// - La relación con Axi se divulga como "partner autorizado de Axi" (Joel, 3 dic 2026)
//   y Axi nunca es un requisito para usar VICTOR.
// - No se prometen ganancias; aviso de riesgo visible.
// - Texto corto (3 pasos) a pedido de Joel/Derek, 3 dic 2026: el modal largo invitaba a cerrarlo.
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
              Opera tu propia cuenta y, si eres disciplinado, Axi te da <b>capital suyo</b> para operar.
            </p>

            <ol className="mt-4 space-y-3">
              {[
                ["1", "Abre tu cuenta en Axi", "Axi pide un mínimo de $500 para Axi Select."],
                ["2", "Opera con disciplina", "20 trades y un Edge Score de 50."],
                ["3", "Axi te asigna capital", "Hasta $1M y hasta 80% de las ganancias."],
              ].map(([n, t, d]) => (
                <li key={n} className="flex items-start gap-3">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[13px] font-bold text-white" style={{ background: "#1D9E75" }}>
                    {n}
                  </span>
                  <div>
                    <p className="text-[15px] font-semibold leading-tight">{t}</p>
                    <p className="text-[13px] text-muted">{d}</p>
                  </div>
                </li>
              ))}
            </ol>

            <p className="mt-4 text-[13px] text-muted">¿Prefieres empezar con menos? Con el mismo botón abres una cuenta normal de Axi.</p>

            <p className="mt-3 rounded-lg p-3 text-[12px]" style={{ background: "#FFF6E0" }}>
              El trading tiene alto riesgo: puedes perder tu dinero. Nadie garantiza ganancias ni capital de Axi.
              VICTOR es partner autorizado de Axi. Usar Axi es opcional.
            </p>

            <label className="mt-3 flex cursor-pointer items-start gap-2 text-[13px]">
              <input type="checkbox" className="mt-0.5" checked={acepto} onChange={(e) => setAcepto(e.target.checked)} />
              <span>Entiendo los riesgos y la decisión de abrir la cuenta y cuánto depositar es mía.</span>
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
