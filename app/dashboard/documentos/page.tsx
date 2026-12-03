import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import Link from "next/link";

// "Documentos" del mockup — lista de documentos con su fecha de vencimiento.
// Cada documento puede tener varios archivos adjuntos (document_files) —
// aquí solo mostramos cuántos tiene, sin ambigüedad de "cuál ver"; para
// ver/agregar/borrar archivos individuales se entra a Editar.
export default async function DocumentosPage() {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect("/login");

  const [{ data: documentos, error }, { data: archivos }] = await Promise.all([
    supabase
      .from("documents")
      .select("id, nombre, tipo, fecha_vencimiento, estado, subido_por_contable")
      .eq("owner_id", user.id)
      // 3 dic 2026: solo los personales; los de un negocio viven en
      // /dashboard/negocio/documentos (antes salían en los dos lados).
      .is("entity_id", null)
      .order("fecha_vencimiento", { ascending: true, nullsFirst: false }),
    supabase.from("document_files").select("document_id").eq("owner_id", user.id),
  ]);

  const conteoPorDocumento = new Map<string, number>();
  for (const a of archivos ?? []) {
    conteoPorDocumento.set(a.document_id, (conteoPorDocumento.get(a.document_id) ?? 0) + 1);
  }

  return (
    <div className="vc-shell">
      <div className="mb-3 flex items-center justify-between">
        <h1 className="text-lg font-medium">Documentos</h1>
        <div className="flex items-center gap-3">
          <Link href="/dashboard/documentos/nuevo" className="text-xs font-medium text-teal hover:opacity-80">
            + Nuevo
          </Link>
          <Link href="/dashboard" className="vc-btn-back">
            Volver
          </Link>
        </div>
      </div>

      {/* Tabs Documentos/Citas — mismo estilo de pill que el toggle
      Gastos/Ingresos (app/dashboard/gastos/page.tsx), para que se note de
      un vistazo que hay una segunda sección aquí y no sea un link chiquito
      perdido en una esquina. */}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <span className="rounded-pill border border-teal px-3 py-1.5 text-xs font-medium text-teal">
          Documentos
        </span>
        <Link
          href="/dashboard/citas"
          className="rounded-pill border px-3 py-1.5 text-xs font-medium text-muted hover:opacity-80"
          style={{ borderColor: "var(--border)" }}
        >
          Citas →
        </Link>
      </div>

      <div className="vc-card">
        {error && <p className="text-xs text-amb">No se pudo leer documents ({error.message}).</p>}

        {!error && (!documentos || documentos.length === 0) && (
          <p className="py-4 text-center text-sm text-muted">Sin documentos todavía.</p>
        )}

        {documentos && documentos.length > 0 && (
          <ul className="flex flex-col gap-1">
            {documentos.map((d) => {
              const cantidadArchivos = conteoPorDocumento.get(d.id) ?? 0;
              return (
                <li key={d.id} className="flex items-center justify-between border-b border-border py-2 text-sm last:border-0">
                  <div>
                    <p>
                      {d.nombre}
                      {d.subido_por_contable && (
                        <span className="ml-2 rounded-full border border-teal px-1.5 py-0.5 text-[10px] font-medium text-teal">
                          Subido por tu contable
                        </span>
                      )}
                    </p>
                    <p className="text-xs text-muted">
                      {d.tipo}
                      {cantidadArchivos > 0 && ` · 📎 ${cantidadArchivos}`}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-xs text-muted">
                      {d.fecha_vencimiento ? `Vence ${d.fecha_vencimiento}` : "Sin vencimiento"}
                    </span>
                    <Link href={`/dashboard/documentos/${d.id}/editar`} className="text-xs font-medium text-teal hover:opacity-80">
                      Editar
                    </Link>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
