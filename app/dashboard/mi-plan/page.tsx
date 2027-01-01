import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import Link from "next/link";
import type { ReactNode } from "react";
import { fechaHoyPR } from "@/lib/hora-pr";
import {
  cargarDeudas,
  ordenarDeudas,
  proyectarFlujo,
  pagosDevueltos,
  gastosPersonalesEnNegocio,
  leerPlan,
  gastoRealPorCategoria,
  realDePresupuesto,
} from "@/lib/victor/cfo-finanzas";

// "Mi plan" (1 ene 2027) — el plan financiero que el usuario arma CON VICTOR en
// el chat (metas, reglas, sueldo fijo, presupuesto, colchón, orden de deudas),
// más lo que VICTOR vigila cada día: deudas con vencimiento/atraso, los
// próximos 30 días de flujo de caja, pagos devueltos y gastos personales
// pagados desde el negocio. Todo se edita hablando con VICTOR.
export const dynamic = "force-dynamic";

const $ = (n: number) =>
  `${n < 0 ? "-" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;

function Seccion({ titulo, children, extra }: { titulo: string; children: ReactNode; extra?: ReactNode }) {
  return (
    <section className="vc-card mb-3">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-sm font-medium">{titulo}</h2>
        {extra}
      </div>
      {children}
    </section>
  );
}

export default async function MiPlanPage() {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const hoy = fechaHoyPR();
  const inicioMes = `${hoy.slice(0, 7)}-01`;
  const hace30 = new Date(`${hoy}T00:00:00Z`);
  hace30.setUTCDate(hace30.getUTCDate() - 30);

  const [{ plan, actualizado }, deudasCrudas, flujo, devueltos, personales, real] = await Promise.all([
    leerPlan(supabase, user.id),
    cargarDeudas(supabase, user.id),
    proyectarFlujo(supabase, user.id, { entityId: null, todas: false }, 30),
    pagosDevueltos(supabase, user.id, 30),
    gastosPersonalesEnNegocio(supabase, user.id, hace30.toISOString().slice(0, 10)),
    gastoRealPorCategoria(supabase, user.id, inicioMes, hoy),
  ]);
  const deudas = ordenarDeudas(deudasCrudas);
  const personalesDeuda = deudas.filter((d) => !d.esNegocio);
  const negocioDeuda = deudas.filter((d) => d.esNegocio);
  const totalPersonal = personalesDeuda.reduce((s, d) => s + d.saldo, 0);
  const totalNegocio = negocioDeuda.reduce((s, d) => s + d.saldo, 0);

  const alertas: Array<{ texto: string; nivel: "red" | "amb" }> = [];
  for (const d of deudas) {
    if (d.posibleAtraso) alertas.push({ texto: `${d.nombre}: posible atraso (${d.razonesAtraso.join("; ")})`, nivel: "red" });
    else if (d.diasParaVencer !== null && d.diasParaVencer >= 0 && d.diasParaVencer <= 5)
      alertas.push({ texto: `${d.nombre} vence ${d.diasParaVencer === 0 ? "hoy" : `en ${d.diasParaVencer} día(s)`}${d.pagoMinimo ? ` · mínimo ${$(d.pagoMinimo)}` : ""}`, nivel: "amb" });
  }
  if (flujo.primerNegativo) alertas.push({ texto: `Tus cuentas personales quedarían en negativo el ${flujo.primerNegativo} (punto más bajo ${$(flujo.minimo.saldo)})`, nivel: "red" });
  if (devueltos.length) alertas.push({ texto: `${devueltos.length} pago(s) devuelto(s) o sobregiro en los últimos 30 días`, nivel: "red" });
  if (personales.total > 0) alertas.push({ texto: `${$(personales.total)} de gastos personales salieron de cuentas de negocio en 30 días`, nivel: "amb" });

  const presupuesto = (plan?.presupuesto ?? []).map((b) => ({ ...b, gastado: realDePresupuesto(b.categoria, real) }));

  return (
    <div className="vc-shell">
      <div className="mb-3 flex items-center justify-between">
        <div>
          <h1 className="text-lg font-medium">Mi plan</h1>
          <p className="text-xs text-muted">Lo armas y lo cambias hablando con VICTOR{actualizado ? ` · actualizado ${actualizado.slice(0, 10)}` : ""}</p>
        </div>
        <Link href="/dashboard" className="vc-btn-back">
          Volver
        </Link>
      </div>

      <Seccion titulo="Lo que necesita tu atención">
        {alertas.length === 0 ? (
          <p className="text-sm text-muted">Nada urgente. Ninguna deuda vence en 5 días ni parece atrasada, y no veo días en negativo este mes.</p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {alertas.map((a, i) => (
              <li key={i} className={`text-sm ${a.nivel === "red" ? "text-red" : "text-amb"}`}>
                <i className={`ti ${a.nivel === "red" ? "ti-alert-triangle" : "ti-clock"} mr-1`} />
                {a.texto}
              </li>
            ))}
          </ul>
        )}
      </Seccion>

      {!plan ? (
        <Seccion titulo="Todavía no tienes un plan">
          <p className="text-sm text-muted">
            Dile a VICTOR: <span className="text-text">&quot;Ayúdame a armar mi plan para salir de deudas&quot;</span>. Él revisa tus deudas, tus fechas de cobro y lo que
            gastas, te propone metas, reglas, un sueldo fijo, un presupuesto y un colchón para los meses flojos, y guarda lo que tú aceptes.
          </p>
        </Seccion>
      ) : (
        <>
          {(plan.meta_principal || (plan.metas ?? []).length > 0) && (
            <Seccion titulo="Metas">
              {plan.meta_principal && <p className="mb-2 text-sm font-medium text-teal">{plan.meta_principal}</p>}
              <ul className="flex flex-col gap-1">
                {(plan.metas ?? []).map((m, i) => (
                  <li key={i} className="text-sm">
                    • {m.texto}
                    {m.monto ? ` — ${$(m.monto)}` : ""}
                    {m.fecha ? <span className="text-xs text-muted"> · {m.fecha}</span> : null}
                  </li>
                ))}
              </ul>
            </Seccion>
          )}

          {(plan.reglas ?? []).length > 0 && (
            <Seccion titulo="Mis reglas del dinero">
              <ol className="flex list-decimal flex-col gap-1 pl-5">
                {(plan.reglas ?? []).map((r, i) => (
                  <li key={i} className="text-sm">
                    {r}
                  </li>
                ))}
              </ol>
              {plan.sueldo_fijo && (
                <p className="mt-2 text-xs text-muted">
                  Sueldo fijo: {$(plan.sueldo_fijo.monto)} {plan.sueldo_fijo.frecuencia}
                  {plan.sueldo_fijo.desde_entidad ? ` desde ${plan.sueldo_fijo.desde_entidad}` : ""}
                </p>
              )}
            </Seccion>
          )}

          {presupuesto.length > 0 && (
            <Seccion titulo="Presupuesto de este mes">
              <ul className="flex flex-col gap-2">
                {presupuesto.map((b) => {
                  const pct = b.monto_mensual > 0 ? Math.min(100, Math.round((b.gastado / b.monto_mensual) * 100)) : 0;
                  const pasado = b.gastado > b.monto_mensual;
                  return (
                    <li key={b.categoria}>
                      <div className="flex justify-between text-sm">
                        <span>{b.categoria}</span>
                        <span className={pasado ? "text-red" : "text-muted"}>
                          {$(b.gastado)} de {$(b.monto_mensual)}
                        </span>
                      </div>
                      <div className="mt-1 h-1.5 w-full rounded-pill" style={{ background: "var(--border)" }}>
                        <div className="h-1.5 rounded-pill" style={{ width: `${pct}%`, background: pasado ? "var(--red)" : pct > 80 ? "var(--amb)" : "#1D9E75" }} />
                      </div>
                    </li>
                  );
                })}
              </ul>
            </Seccion>
          )}

          {plan.colchon && (
            <Seccion titulo="Colchón">
              <p className="text-sm">
                Meta: {$(plan.colchon.meta)}
                {plan.colchon.cuenta ? ` en ${plan.colchon.cuenta}` : ""}
              </p>
              {plan.colchon.para_que && <p className="text-xs text-muted">{plan.colchon.para_que}</p>}
              {(plan.meses_dificiles ?? []).length > 0 && <p className="mt-1 text-xs text-muted">Meses flojos: {(plan.meses_dificiles ?? []).join(", ")}</p>}
            </Seccion>
          )}
        </>
      )}

      <Seccion
        titulo="Deudas en orden de pago"
        extra={<span className="text-xs text-muted">¿Algo mal? Díselo a VICTOR</span>}
      >
        {deudas.length === 0 ? (
          <p className="text-sm text-muted">No veo deudas. Conecta tus tarjetas, sube su estado en PDF o díselas a VICTOR.</p>
        ) : (
          <>
            <p className="mb-2 text-xs text-muted">
              Personal {$(totalPersonal)}
              {negocioDeuda.length ? ` · Negocio ${$(totalNegocio)}` : ""} · primero lo atrasado, después el interés más alto
            </p>
            <ul className="flex flex-col">
              {deudas.map((d, i) => (
                <li key={d.clave} className="flex items-start justify-between border-b border-border py-2 text-sm last:border-0">
                  <div>
                    <p>
                      {i + 1}. {d.nombre}
                      {d.esNegocio && <span className="ml-1 text-xs text-muted">({d.entidad})</span>}
                      {d.posibleAtraso && <span className="ml-1 text-xs text-red">atrasada</span>}
                    </p>
                    <p className="text-xs text-muted">
                      {d.apr !== null ? `${d.apr}% APR` : "APR ?"} · {d.pagoMinimo !== null ? `mínimo ${$(d.pagoMinimo)}` : "mínimo ?"}
                      {d.fechaVencimiento ? ` · vence ${d.fechaVencimiento}` : ""}
                    </p>
                  </div>
                  <span className="font-medium">{$(d.saldo)}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </Seccion>

      <Seccion titulo="Próximos 30 días (personal)">
        <p className="mb-2 text-xs text-muted">
          Hoy en banco {$(flujo.saldoInicial)} · punto más bajo {$(flujo.minimo.saldo)} el {flujo.minimo.fecha}
        </p>
        {flujo.sinPatrones && <p className="mb-2 text-xs text-amb">VICTOR todavía no conoce tus ingresos y gastos fijos. Pídele: &quot;revisa mis patrones&quot;.</p>}
        {flujo.eventos.length === 0 ? (
          <p className="text-sm text-muted">Sin movimientos esperados.</p>
        ) : (
          <ul className="flex flex-col">
            {flujo.eventos.slice(0, 20).map((e, i) => (
              <li key={i} className="flex justify-between border-b border-border py-1.5 text-sm last:border-0">
                <span>
                  <span className="text-xs text-muted">{e.fecha.slice(5)}</span> {e.concepto}
                </span>
                <span className={e.tipo === "ingreso" ? "text-teal" : ""}>
                  {e.tipo === "ingreso" ? "+" : "−"}
                  {$(e.monto)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Seccion>
    </div>
  );
}
