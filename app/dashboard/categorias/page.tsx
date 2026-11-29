import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import Link from "next/link";
import { createAdminClient } from "@/lib/supabase/admin";
import CategoriasList, { type CategoriaFila, type CategoriaOculta } from "./categorias-list";

// Gestión de categorías (10 sept 2026, pedido de Joel al usar el nuevo
// Estado de Resultados: "hay una que dice Telefonica y otra Telefonia y
// ambas tienen gastos y debe ser la misma"). NO está scoped por entidad —
// hacienda_categories no tiene entity_id, solo owner_id (ver 0012), así que
// una categoría personal es la misma en Personal y en TODAS las entidades
// de negocio del usuario. Por eso el conteo de abajo suma TODAS las
// transacciones del owner sin filtrar por entidad.
export default async function CategoriasPage() {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const [{ data: categorias, error: catError }, { data: transacciones, error: txError }] = await Promise.all([
    supabase
      .from("hacienda_categories")
      .select("id, nombre, owner_id, linea_schedule_c")
      .eq("activo", true)
      .order("nombre"),
    // Solo la columna de categoría — esto puede ser bastante historial,
    // pero es un solo número por fila, mucho más liviano que traer
    // description_raw/amount/fecha como en Gastos. Se reduce a conteos por
    // categoría aquí mismo en vez de una query por categoría (evita N+1).
    supabase.from("transactions").select("hacienda_category_id").eq("owner_id", user.id).eq("es_duplicada", false),
  ]);

  if (catError) {
    return (
      <div className="vc-shell">
        <div className="vc-card text-center text-sm text-amb">No se pudieron leer las categorías ({catError.message}).</div>
      </div>
    );
  }

  const conteoPorCategoria = new Map<number, number>();
  if (!txError) {
    for (const t of transacciones ?? []) {
      if (!t.hacienda_category_id) continue;
      conteoPorCategoria.set(t.hacienda_category_id, (conteoPorCategoria.get(t.hacienda_category_id) ?? 0) + 1);
    }
  }

  const filas: CategoriaFila[] = (categorias ?? []).map((c) => ({
    id: c.id,
    nombre: c.nombre,
    esPropia: c.owner_id === user.id,
    lineaScheduleC: c.linea_schedule_c,
    conteo: conteoPorCategoria.get(c.id) ?? 0,
  }));

  const totalPersonales = filas.filter((f) => f.esPropia).length;

  // Globales que este usuario eliminó (ocultó). RLS ya no deja leer su nombre
  // con la sesión del usuario, así que el nombre se lee con admin — solo
  // catálogo global (owner_id null), que no es dato privado de nadie.
  const { data: ocultasIds } = await supabase.from("categorias_ocultas").select("category_id").eq("owner_id", user.id);
  let ocultas: CategoriaOculta[] = [];
  if (ocultasIds && ocultasIds.length > 0) {
    const { data: nombres } = await createAdminClient()
      .from("hacienda_categories")
      .select("id, nombre")
      .is("owner_id", null)
      .in("id", ocultasIds.map((o) => o.category_id));
    ocultas = (nombres ?? []).map((n) => ({ id: n.id, nombre: n.nombre })).sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
  }

  return (
    <div className="vc-shell">
      <div className="mb-3 flex items-center justify-between">
        <div>
          <h1 className="text-lg font-medium">Categorías</h1>
          <p className="text-xs text-muted">
            {filas.length} categorías ({totalPersonales} tuyas, {filas.length - totalPersonales} del catálogo global)
          </p>
        </div>
        <Link href="/dashboard/gastos" className="vc-btn-back">
          ← Atrás
        </Link>
      </div>

      <p className="mb-3 text-xs text-muted">
        Deja solo las categorías que usas. <b>Eliminar</b> quita una de tu lista (y de las opciones de VICTOR); si es del catálogo
        global la puedes recuperar abajo. <b>Fusionar</b> mueve todas las transacciones de una categoría a otra — úsalo primero si la
        que quieres eliminar ya tiene transacciones.
      </p>

      {txError && <p className="mb-3 text-xs text-amb">⚠ No se pudo contar transacciones por categoría ({txError.message}).</p>}

      <CategoriasList categorias={filas} ocultas={ocultas} />
    </div>
  );
}
