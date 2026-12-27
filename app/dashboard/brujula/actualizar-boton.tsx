"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

// "Actualizar ahora": busca los datos al momento y, si no hay resumen de esta semana, lo escribe.
export default function ActualizarBoton() {
  const router = useRouter();
  const [cargando, setCargando] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function actualizar() {
    setCargando(true);
    setMsg(null);
    try {
      const r = await fetch("/api/brujula/actualizar", { method: "POST" });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || "No se pudo actualizar.");
      setMsg(j.resumenNuevo ? "Listo, con resumen nuevo de la semana." : "Listo.");
      router.refresh();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "No se pudo actualizar.");
    } finally {
      setCargando(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className="vc-btn-primary"
        style={{ width: "auto", padding: "8px 18px" }}
        disabled={cargando}
        onClick={actualizar}
      >
        {cargando ? "Buscando datos… (hasta 1 minuto)" : "Actualizar ahora"}
      </button>
      {msg && <span className="text-xs text-muted">{msg}</span>}
    </>
  );
}
