"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { marcarEmbudo } from "@/lib/embudo";

// Landing de "Reporte de fugas" para negocios (5 dic 2026, Joel). Anuncio y
// formulario aparte del de tarjetas (personal). Lleva al registro con
// utm_campaign=fugas para que la prueba siga la ruta de negocio
// (lib/ruta-prueba.ts): crear negocio → cuenta comercial → completar el año con
// PDF/CSV → reporte de fugas (/dashboard/negocio/fugas).

const FUGAS = [
  { t: "Cargos del banco", d: "Cargos por servicio, sobregiros, cargos por pagar tarde e intereses que se repiten cada mes." },
  { t: "Suscripciones y cobros fijos", d: "Software, servicios y membresías que ya nadie usa, y los que subieron de precio sin avisar." },
  { t: "Cobros duplicados", d: "El mismo suplidor cobrando el mismo monto dos veces en pocos días." },
  { t: "Gastos que suben", d: "Lo que creció en los últimos 3 meses comparado con los 3 anteriores." },
  { t: "Dinero sin cobrar", d: "Facturas enviadas que no se han pagado y cuánto tiempo llevan vencidas." },
];

const PASOS = [
  { t: "Crea tu negocio", d: "Nombre y tipo de negocio. 1 minuto." },
  { t: "Conecta la cuenta comercial", d: "Es de solo lectura: VICTOR ve los movimientos, no puede mover dinero. El banco trae los últimos 3 meses." },
  { t: "Completa el año", d: "Sube en PDF o CSV los estados de cuenta de los meses que faltan. VICTOR los lee y los organiza por ti." },
  { t: "Mira tu reporte", d: "Lo que se te está yendo, partida por partida, y por dónde empezar." },
];

export default function FugasLanding() {
  const [utm, setUtm] = useState("utm_campaign=fugas");

  useEffect(() => {
    marcarEmbudo("vista_fugas");
    const q = new URLSearchParams(window.location.search);
    const p = new URLSearchParams();
    q.forEach((v, k) => {
      if (k.startsWith("utm_")) p.set(k, v);
    });
    if (!(p.get("utm_campaign") ?? "").toLowerCase().includes("fuga")) p.set("utm_campaign", "fugas");
    if (!p.get("utm_source")) p.set("utm_source", "landing");
    setUtm(p.toString());
  }, []);

  const registro = `/registro?plan=pro&ciclo=mensual&trading=0&${utm}`;
  const verde =
    "inline-flex w-full items-center justify-center gap-2 rounded-full bg-[#19E68C] px-8 py-4 text-lg font-bold text-[#07090D] shadow-[0_0_40px_-5px_rgba(25,230,140,0.55)] transition hover:brightness-110";

  return (
    <main className="min-h-screen bg-[#07090D] text-[#F2F5F7]" style={{ fontFamily: "ui-sans-serif, system-ui, sans-serif" }}>
      <div className="mx-auto max-w-xl px-5 py-6">
        <header className="mb-8 flex items-center gap-3">
          <img src="/victor-avatar.png" width={32} height={32} alt="VICTOR" className="rounded-full bg-white" />
          <span className="font-bold tracking-wide">VICTOR</span>
        </header>

        <section>
          <p className="mb-2 text-xs font-bold uppercase tracking-[0.2em] text-[#FF3D5A]">Reporte de fugas · para dueños de negocio</p>
          <h1 className="mb-3 text-4xl font-bold leading-tight">¿Cuánto se le escapa a tu negocio cada mes?</h1>
          <p className="text-lg text-[#C9D2DA]">
            Casi nadie revisa sus estados de cuenta línea por línea. VICTOR lo hace por ti y te enseña lo que se está yendo sin que te des cuenta.
          </p>
          <div className="mt-6">
            <Link href={registro} onClick={() => marcarEmbudo("clic_fugas_registro")} className={verde}>
              Ver las fugas de mi negocio →
            </Link>
            <p className="mt-3 text-center text-sm text-[#7D8A96]">Prueba 7 días · sin tarjeta · cancelas cuando quieras</p>
            <p className="mt-2 text-center text-sm">
              <Link href={`/fugas/diagnostico?${utm}`} className="text-[#19E68C] underline underline-offset-4">
                ¿No sabes si te aplica? Haz el diagnóstico de 1 minuto
              </Link>
            </p>
          </div>
        </section>

        <section className="mt-10">
          <p className="mb-3 text-xl font-bold">Lo que VICTOR busca en tus cuentas</p>
          <div className="flex flex-col gap-3">
            {FUGAS.map((f) => (
              <div key={f.t} className="rounded-2xl border border-white/10 bg-[#0E131A] p-4">
                <p className="font-semibold">{f.t}</p>
                <p className="mt-1 text-[15px] text-[#C9D2DA]">{f.d}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="mt-10 rounded-2xl border border-[#FF3D5A]/30 bg-[#FF3D5A]/5 p-5">
          <p className="text-xl font-bold">Caso real</p>
          <p className="mt-2 text-[15px] text-[#C9D2DA]">
            Un dueño de negocio creía que había cancelado un servicio. Seguía saliendo: <b className="text-[#F2F5F7]">$38 al mes</b>,{" "}
            <b className="text-[#19E68C]">$456 al año</b> por nada. Otro tenía una licencia de software que subió casi 20% al renovarse sola.
          </p>
        </section>

        <section className="mt-10">
          <p className="mb-3 text-xl font-bold">Cómo funciona</p>
          <ol className="flex flex-col gap-3">
            {PASOS.map((p, i) => (
              <li key={p.t} className="flex gap-3">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#19E68C] text-sm font-bold text-[#07090D]">{i + 1}</span>
                <span>
                  <span className="block font-semibold">{p.t}</span>
                  <span className="block text-[15px] text-[#C9D2DA]">{p.d}</span>
                </span>
              </li>
            ))}
          </ol>
        </section>

        <div className="mt-10 text-center">
          <Link href={registro} onClick={() => marcarEmbudo("clic_fugas_registro")} className={verde}>
            Empezar mi prueba de 7 días →
          </Link>
          <p className="mt-3 text-sm text-[#7D8A96]">Sin tarjeta. Hecho en Puerto Rico.</p>
        </div>

        <p className="mt-10 text-xs leading-relaxed text-[#5B6874]">
          VICTOR conecta tus cuentas en modo de solo lectura. Las reclamaciones a planes médicos no se ven en el banco (solo llega el depósito
          neto). VICTOR no es asesoría financiera ni contable.
        </p>
      </div>
    </main>
  );
}
