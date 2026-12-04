"use client";

import { useState } from "react";
import type { Paso, Ruta } from "@/lib/ruta-prueba";

// Guía de la prueba (5 dic 2026, Joel): todos los días, en la app, VICTOR le
// recuerda el próximo paso para sacarle provecho a la prueba. Sale arriba en
// todas las pantallas del dashboard mientras dure la prueba (menos los últimos
// 2 días, cuando sale la cuenta regresiva). Se reduce a una línea al terminar.
export default function GuiaPrueba({ ruta, pasos, dias }: { ruta: Ruta; pasos: Paso[]; dias: number }) {
  const [lista, setLista] = useState(pasos);
  const [abierta, setAbierta] = useState(false);
  const hechos = lista.filter((p) => p.hecho).length;
  const siguiente = lista.find((p) => !p.hecho);

  async function hacer(p: Paso) {
    if (p.preguntar || p.id === "fugas") {
      setLista((l) => l.map((x) => (x.id === p.id ? { ...x, hecho: true } : x)));
      fetch("/api/prueba/paso", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ paso: p.id }) }).catch(() => {});
    }
    if (p.preguntar) window.dispatchEvent(new CustomEvent("victor:abrir", { detail: { mensaje: p.preguntar } }));
    else if (p.path) window.location.href = p.path;
  }

  const meta = ruta === "negocio" ? "tu reporte de fugas" : "tu plan para salir de tus tarjetas";
  if (!siguiente)
    return (
      <div className="mx-4 mb-3 mt-2 rounded-xl border p-3 text-sm" style={{ borderColor: "rgba(29,158,117,.5)", background: "rgba(29,158,117,.06)" }}>
        ✅ Completaste tu guía. Te quedan {dias} días de prueba: pregúntale a VICTOR lo que quieras sobre tus números.
      </div>
    );

  return (
    <div className="mx-4 mb-3 mt-2 rounded-xl border p-3" style={{ borderColor: "rgba(29,158,117,.5)", background: "rgba(29,158,117,.06)" }}>
      <div className="flex items-start gap-3">
        <img src="/victor-avatar.png" alt="VICTOR" className="h-8 w-8 shrink-0 rounded-full object-cover" style={{ background: "#fff" }} />
        <div className="min-w-0 flex-1 text-sm">
          <p className="text-xs text-muted">
            Paso {hechos + 1} de {lista.length} para ver {meta} · te quedan {dias} días de prueba
          </p>
          <p className="mt-0.5 font-medium text-text">{siguiente.titulo}</p>
          <p className="mt-0.5 text-text">{siguiente.texto}</p>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <button type="button" onClick={() => hacer(siguiente)} className="rounded-full bg-teal px-4 py-1.5 text-xs font-semibold text-white">
              {siguiente.cta}
            </button>
            <button type="button" onClick={() => setAbierta((a) => !a)} className="text-xs text-muted underline">
              {abierta ? "Ocultar pasos" : "Ver todos los pasos"}
            </button>
          </div>
          {abierta && (
            <ol className="mt-2 space-y-1">
              {lista.map((p) => (
                <li key={p.id}>
                  <button type="button" onClick={() => hacer(p)} className="flex items-center gap-2 text-left text-xs">
                    <span aria-hidden>{p.hecho ? "✅" : "⬜"}</span>
                    <span className={p.hecho ? "text-muted line-through" : "text-text"}>{p.titulo}</span>
                  </button>
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
    </div>
  );
}
