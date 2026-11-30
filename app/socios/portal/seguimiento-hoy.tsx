"use client";

import { useEffect, useState } from "react";
import { ESTADO_SEGUIMIENTO_LABEL, type EstadoSeguimiento } from "@/lib/oficinas-contables";

// "Te toca seguimiento hoy" (30 nov 2026, pedido de Joel): junta prospectos y
// oficinas propias a los que ya les toca seguimiento según el ritmo del manual
// (2, 7, 14 y 30 días; después cada 30). Ver lib/seguimiento-vendedor.ts.

type Info = { ultimoContactoEn: string; proximoSeguimiento: string; diasSinContacto: number; toca: boolean } | null;
type Item = {
  id: string;
  tipo: "prospecto" | "oficina";
  nombre: string;
  pueblo: string | null;
  estado: string;
  telefono: string | null;
  email: string | null;
  info: NonNullable<Info>;
};

function soloDigitos(t: string | null) {
  const d = (t ?? "").replace(/\D/g, "");
  return d.length === 10 ? d : null;
}

export default function SeguimientoHoy() {
  const [items, setItems] = useState<Item[] | null>(null);
  const [proximos, setProximos] = useState(0);
  const [marcando, setMarcando] = useState<string | null>(null);

  async function cargar() {
    const [rp, ro] = await Promise.all([
      fetch("/api/socios/portal/prospectos").then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch("/api/socios/portal/oficinas").then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]);
    const todos: Item[] = [];
    for (const p of (rp?.prospectos ?? []) as { id: string; nombre: string; pueblo: string | null; seguimiento: string; telefono: string | null; email: string | null; seguimientoInfo: Info }[]) {
      if (p.seguimientoInfo) todos.push({ id: p.id, tipo: "prospecto", nombre: p.nombre, pueblo: p.pueblo, estado: p.seguimiento, telefono: p.telefono, email: p.email, info: p.seguimientoInfo });
    }
    for (const o of (ro?.mias ?? []) as { id: string; nombre: string; pueblo: string | null; estado: string; telefono: string | null; email: string | null; seguimientoInfo: Info }[]) {
      if (o.seguimientoInfo) todos.push({ id: o.id, tipo: "oficina", nombre: o.nombre, pueblo: o.pueblo, estado: o.estado, telefono: o.telefono, email: o.email, info: o.seguimientoInfo });
    }
    const hoy = todos.filter((i) => i.info.toca).sort((a, b) => b.info.diasSinContacto - a.info.diasSinContacto);
    setItems(hoy);
    setProximos(todos.length - hoy.length);
  }

  useEffect(() => {
    cargar();
  }, []);

  async function marcar(i: Item) {
    setMarcando(i.id);
    await fetch(i.tipo === "prospecto" ? "/api/socios/portal/prospectos" : "/api/socios/portal/oficinas", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: i.id, contacto: true }),
    }).catch(() => {});
    setMarcando(null);
    await cargar();
  }

  if (!items) return null;

  return (
    <div className="mb-4">
      <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">
        Te toca seguimiento hoy {items.length ? `(${items.length})` : ""}
      </p>
      <div className="vc-card text-sm">
        {items.length === 0 ? (
          <p className="text-muted">
            Estás al día. {proximos > 0 ? `Tienes ${proximos} contacto${proximos === 1 ? "" : "s"} con seguimiento más adelante.` : "Registra prospectos y oficinas para que aparezcan aquí."}
          </p>
        ) : (
          <>
            <p className="mb-2 text-xs text-muted">
              Ritmo: a los 2, 7, 14 y 30 días del primer contacto; después, una vez al mes. Llama o escribe y marca «Ya le di
              seguimiento». Los rechazos no aparecen aquí.
            </p>
            <ul className="flex flex-col divide-y divide-border">
              {items.map((i) => {
                const tel = soloDigitos(i.telefono);
                return (
                  <li key={`${i.tipo}-${i.id}`} className="flex flex-col gap-1.5 py-2">
                    <div className="flex items-baseline justify-between gap-2">
                      <p className="font-medium">
                        {i.nombre}
                        <span className="ml-1.5 text-xs font-normal text-muted">
                          {i.tipo === "oficina" ? "Oficina" : "Prospecto"}
                          {i.pueblo ? ` · ${i.pueblo}` : ""}
                        </span>
                      </p>
                      <span className={`shrink-0 text-xs ${i.info.diasSinContacto >= 14 ? "text-red" : "text-amb"}`}>
                        {i.info.diasSinContacto === 0 ? "hoy" : `${i.info.diasSinContacto} día${i.info.diasSinContacto === 1 ? "" : "s"} sin contacto`}
                      </span>
                    </div>
                    <p className="text-xs text-muted">Estado: {ESTADO_SEGUIMIENTO_LABEL[i.estado as EstadoSeguimiento] ?? i.estado}</p>
                    <div className="flex flex-wrap gap-2">
                      {tel && (
                        <>
                          <a href={`tel:${tel}`} className="rounded-pill border border-border px-3 py-1 text-xs">Llamar</a>
                          <a href={`https://wa.me/1${tel}`} target="_blank" rel="noreferrer" className="rounded-pill border border-border px-3 py-1 text-xs">WhatsApp</a>
                        </>
                      )}
                      {i.email && <a href={`mailto:${i.email}`} className="rounded-pill border border-border px-3 py-1 text-xs">Correo</a>}
                      <button
                        type="button"
                        onClick={() => marcar(i)}
                        disabled={marcando === i.id}
                        className="rounded-pill bg-teal px-3 py-1 text-xs font-medium text-white disabled:opacity-50"
                      >
                        {marcando === i.id ? "Guardando…" : "Ya le di seguimiento"}
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}
