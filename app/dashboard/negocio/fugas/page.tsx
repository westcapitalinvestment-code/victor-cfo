import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { redirect } from "next/navigation";
import Link from "next/link";
import { formatMoney } from "@/lib/format";
import { leerEntidadActivaCookie, resolverEntidadActiva } from "@/lib/entidad-activa";
import { calcularFugas } from "@/lib/fugas";
import { fechaObjetivoAno } from "@/lib/ruta-prueba";
import BotonPreguntar from "./boton-preguntar";

// Reporte de fugas del negocio (5 dic 2026, Joel): lo que el dueño viene a
// buscar en la ruta "negocio" de la prueba. Ver lib/fugas.ts.
export const dynamic = "force-dynamic";

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
function fechaCorta(iso: string | null): string {
  if (!iso) return "—";
  const [y, m, d] = iso.split("-").map(Number);
  return `${d} ${MESES[m - 1]} ${y}`;
}


export default async function FugasPage() {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: entidades } = await supabase.from("business_entities").select("id, name").eq("owner_id", user.id).eq("active", true);
  if (!entidades || entidades.length === 0) {
    return (
      <div className="vc-shell">
        <div className="vc-card text-center">
          <p className="mb-3 text-sm">Para ver tu reporte de fugas primero crea tu negocio en VICTOR.</p>
          <Link href="/dashboard/entidades/nueva" className="vc-btn-primary inline-block">
            Crear mi negocio
          </Link>
        </div>
      </div>
    );
  }

  const { entidadId, vistaGlobal } = resolverEntidadActiva(entidades, leerEntidadActivaCookie());
  const ids = vistaGlobal || !entidadId ? entidades.map((e) => e.id as string) : [entidadId];
  const nombre = vistaGlobal || !entidadId ? "todos tus negocios" : (entidades.find((e) => e.id === entidadId)?.name as string);

  const r = await calcularFugas(supabase, user.id, ids);

  // Paso "fugas" de la guía de la prueba: visto.
  try {
    const admin = createAdminClient();
    const { data: u } = await admin.from("users").select("prueba_guia").eq("id", user.id).maybeSingle();
    const guia = (u?.prueba_guia ?? {}) as { hechos?: Record<string, string> } & Record<string, unknown>;
    if (!guia.hechos?.fugas) {
      await admin
        .from("users")
        .update({ prueba_guia: { ...guia, hechos: { ...(guia.hechos ?? {}), fugas: new Date().toISOString() } } })
        .eq("id", user.id);
    }
  } catch {
    /* best-effort */
  }

  const anoIncompleto = !r.desde || r.desde > fechaObjetivoAno();
  const ROJO = "#d44c3d";
  const AMBAR = "#D97706";
  const TEAL = "#0f6b4e";

  if (r.movimientos === 0) {
    return (
      <div className="vc-shell">
        <h1 className="mb-1 text-lg font-semibold">Reporte de fugas</h1>
        <div className="vc-card">
          <p className="text-sm">Todavía no hay movimientos de {nombre}. Conecta la cuenta comercial o sube tus estados de cuenta (PDF o CSV) y VICTOR arma tu reporte.</p>
          <Link href="/dashboard/cuentas" className="vc-btn-primary mt-3 inline-block">
            Conectar o subir estados
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="vc-shell space-y-3">
      <div>
        <h1 className="text-lg font-semibold">Reporte de fugas</h1>
        <p className="text-xs text-muted">
          {nombre} · {fechaCorta(r.desde)} a {fechaCorta(r.hasta)} · {r.movimientos} movimientos revisados
        </p>
      </div>

      {anoIncompleto && (
        <div className="rounded-xl border p-3 text-sm" style={{ borderColor: AMBAR, background: "rgba(217,119,6,.08)" }}>
          Tu reporte cubre {r.mesesCubiertos} {r.mesesCubiertos === 1 ? "mes" : "meses"}. Sube los estados de cuenta (PDF o CSV) de los meses que faltan y VICTOR completa el año.{" "}
          <Link href="/dashboard/cuentas" className="font-medium underline">
            Subir estados →
          </Link>
        </div>
      )}

      {/* Resumen */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <div className="vc-card">
          <p className="text-xs text-muted">Fugas estimadas al año</p>
          <p className="text-2xl font-semibold" style={{ color: ROJO }}>
            {formatMoney(r.fugaAnualEstimada, 0)}
          </p>
          <p className="text-[11px] text-muted">Cargos del banco, intereses, duplicados y aumentos</p>
        </div>
        <div className="vc-card">
          <p className="text-xs text-muted">Cobros fijos y suscripciones</p>
          <p className="text-2xl font-semibold" style={{ color: AMBAR }}>
            {formatMoney(r.recurrentesAnual, 0)}
            <span className="text-xs font-normal text-muted"> /año</span>
          </p>
          <p className="text-[11px] text-muted">{r.recurrentes.length} cobros que se repiten. Revisa cuáles usas.</p>
        </div>
        <div className="vc-card">
          <p className="text-xs text-muted">Facturas por cobrar</p>
          <p className="text-2xl font-semibold" style={{ color: TEAL }}>
            {formatMoney(r.porCobrar, 0)}
          </p>
          <p className="text-[11px] text-muted">{r.vencido > 0 ? `${formatMoney(r.vencido, 0)} ya vencido` : "Nada vencido"}</p>
        </div>
      </div>

      {/* Cargos e intereses */}
      <section className="vc-card">
        <h2 className="mb-1 text-sm font-semibold">Cargos del banco e intereses</h2>
        {r.cargos.length === 0 ? (
          <p className="text-xs text-muted">No encontramos cargos del banco ni intereses. 👍</p>
        ) : (
          <>
            <p className="mb-2 text-xs text-muted">≈ {formatMoney(r.cargosAnual, 0)} al año. Muchos se eliminan cambiando de cuenta o pagando a tiempo.</p>
            <ul className="divide-y" style={{ borderColor: "var(--border)" }}>
              {r.cargos.slice(0, 10).map((c, i) => (
                <li key={i} className="flex items-center justify-between py-1.5 text-xs">
                  <span className="min-w-0 flex-1 truncate">
                    {c.tipo === "intereses" ? "Intereses · " : "Banco · "}
                    {c.descripcion}
                  </span>
                  <span className="ml-2 whitespace-nowrap text-muted">{c.veces}×</span>
                  <span className="ml-3 whitespace-nowrap font-medium" style={{ color: ROJO }}>
                    {formatMoney(c.total, 2)}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      {/* Suscripciones */}
      <section className="vc-card">
        <h2 className="mb-1 text-sm font-semibold">Cobros que se repiten</h2>
        {r.recurrentes.length === 0 ? (
          <p className="text-xs text-muted">No encontramos cobros fijos todavía. Con más meses de historia VICTOR los detecta.</p>
        ) : (
          <>
            <p className="mb-2 text-xs text-muted">Suscripciones, servicios y pagos fijos. Cancela lo que ya no uses; ⚠ marca los que subieron de precio.</p>
            <ul className="divide-y" style={{ borderColor: "var(--border)" }}>
              {r.recurrentes.map((x, i) => (
                <li key={i} className="flex items-center justify-between py-1.5 text-xs">
                  <span className="min-w-0 flex-1 truncate">
                    {x.subio ? "⚠ " : ""}
                    {x.nombre}
                    <span className="text-muted">
                      {" "}
                      · {formatMoney(x.montoTipico, 2)} · {x.meses} meses
                      {x.subio ? ` · subió de ${formatMoney(x.subio.de, 2)} a ${formatMoney(x.subio.a, 2)}` : ""}
                    </span>
                  </span>
                  <span className="ml-3 whitespace-nowrap font-medium">{formatMoney(x.anual, 0)}/año</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      {/* Duplicados */}
      {r.duplicados.length > 0 && (
        <section className="vc-card">
          <h2 className="mb-1 text-sm font-semibold">Posibles cobros duplicados</h2>
          <p className="mb-2 text-xs text-muted">Mismo comercio y mismo monto en 3 días o menos. Verifica con el suplidor y pide el reembolso si aplica.</p>
          <ul className="divide-y" style={{ borderColor: "var(--border)" }}>
            {r.duplicados.map((d, i) => (
              <li key={i} className="flex items-center justify-between py-1.5 text-xs">
                <span className="min-w-0 flex-1 truncate">
                  {d.nombre}
                  <span className="text-muted">
                    {" "}
                    · {fechaCorta(d.fechas[0])} y {fechaCorta(d.fechas[1])}
                  </span>
                </span>
                <span className="ml-3 whitespace-nowrap font-medium" style={{ color: ROJO }}>
                  {formatMoney(d.monto, 2)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Gastos que suben */}
      {r.suben.length > 0 && (
        <section className="vc-card">
          <h2 className="mb-1 text-sm font-semibold">Gastos que están subiendo</h2>
          <p className="mb-2 text-xs text-muted">Promedio mensual de los últimos 3 meses comparado con los 3 anteriores.</p>
          <ul className="divide-y" style={{ borderColor: "var(--border)" }}>
            {r.suben.map((s, i) => (
              <li key={i} className="flex items-center justify-between py-1.5 text-xs">
                <span className="min-w-0 flex-1 truncate">{s.nombre}</span>
                <span className="ml-3 whitespace-nowrap text-muted">
                  {formatMoney(s.antes, 0)} → <span style={{ color: ROJO }}>{formatMoney(s.ahora, 0)}</span>/mes
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Facturas */}
      <section className="vc-card">
        <h2 className="mb-1 text-sm font-semibold">Dinero sin cobrar</h2>
        {r.facturas.length === 0 ? (
          <p className="text-xs text-muted">
            No tienes facturas pendientes en VICTOR. Si facturas fuera de VICTOR,{" "}
            <Link href="/dashboard/facturacion" className="underline">
              crea tus facturas aquí
            </Link>{" "}
            y VICTOR te avisa cuando se atrasen.
          </p>
        ) : (
          <ul className="divide-y" style={{ borderColor: "var(--border)" }}>
            {r.facturas.slice(0, 15).map((f, i) => (
              <li key={i} className="flex items-center justify-between py-1.5 text-xs">
                <span className="min-w-0 flex-1 truncate">
                  #{f.numero} {f.cliente ? `· ${f.cliente}` : ""}
                  <span className="text-muted">{f.diasVencida > 0 ? ` · vencida hace ${f.diasVencida} días` : f.vence ? ` · vence ${fechaCorta(f.vence)}` : ""}</span>
                </span>
                <span className="ml-3 whitespace-nowrap font-medium" style={{ color: f.diasVencida > 0 ? ROJO : undefined }}>
                  {formatMoney(f.total, 2)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="vc-card text-sm">
        <p className="font-medium">¿Qué hago con esto?</p>
        <p className="mt-1 text-xs text-muted">Pregúntale a VICTOR y te dice por dónde empezar, con tus números.</p>
        <BotonPreguntar pregunta="Revisa mi reporte de fugas y dime las 3 cosas que debo atacar primero para ahorrar más." />
        <p className="mt-2 text-[11px] text-muted">
          Estimado con tus movimientos: los cobros fijos se detectan cuando se repiten 3 meses o más. Las reclamaciones a planes médicos no se ven en el banco (solo llega el depósito neto).
        </p>
      </div>
    </div>
  );
}
