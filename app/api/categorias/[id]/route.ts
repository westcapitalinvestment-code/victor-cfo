import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

// Renombrar (PATCH) o eliminar (DELETE) una categoría PERSONAL propia
// (10 sept 2026, pedido de Joel — ver comentario largo en
// /api/categorias/fusionar/route.ts sobre por qué existe esta pantalla).
// Ninguna de las dos modifica el catálogo global (owner_id null) — eso es
// catálogo compartido. DELETE sobre una global la oculta solo para este
// usuario (categorias_ocultas, 0236) y POST la restaura.
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });

  const id = Number(params.id);
  if (!Number.isFinite(id)) return NextResponse.json({ error: "Id inválido." }, { status: 400 });

  const { nombre } = await req.json();
  const nombreLimpio = String(nombre ?? "").trim();
  if (!nombreLimpio) return NextResponse.json({ error: "Falta el nombre nuevo." }, { status: 400 });
  if (nombreLimpio.length > 60) return NextResponse.json({ error: "El nombre es muy largo (máximo 60 caracteres)." }, { status: 400 });

  // .eq("owner_id", user.id) a propósito — RLS (hacienda_categories_owner_write,
  // 0012) ya lo exige, pero lo repetimos aquí para que un intento sobre una
  // categoría global devuelva un mensaje claro en vez de un "0 filas" mudo.
  const { data: actualizada, error } = await supabase
    .from("hacienda_categories")
    .update({ nombre: nombreLimpio })
    .eq("id", id)
    .eq("owner_id", user.id)
    .select("id, nombre")
    .maybeSingle();

  if (error) return NextResponse.json({ error: `No se pudo renombrar: ${error.message}` }, { status: 500 });
  if (!actualizada) {
    return NextResponse.json(
      { error: "Esa categoría no existe, o es del catálogo global y no se puede renombrar (fusiónala en otra en su lugar)." },
      { status: 404 }
    );
  }

  return NextResponse.json({ ok: true, categoria: actualizada });
}

export async function DELETE(_req: Request, { params }: { params: { id: string } }) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });

  const id = Number(params.id);
  if (!Number.isFinite(id)) return NextResponse.json({ error: "Id inválido." }, { status: 400 });

  const { data: categoria, error: catError } = await supabase
    .from("hacienda_categories")
    .select("id, nombre, owner_id")
    .eq("id", id)
    .maybeSingle();

  if (catError) return NextResponse.json({ error: catError.message }, { status: 500 });

  // Global (owner_id null): no se borra del catálogo — se OCULTA solo para
  // este usuario (categorias_ocultas, 0236). Pedido de Joel 29 nov 2026:
  // que todos arranquen con el catálogo completo, pero cada quien pueda
  // quitar las que no le sirven.
  if (categoria && categoria.owner_id === null) {
    // Sin filtro de owner a propósito: RLS de transactions ya limita a lo que
    // este usuario ve (incluye cuentas donde es admin/CPA). Si alguna de esas
    // la usa, ocultarla dejaría transacciones sin nombre de categoría.
    const { count: enUso } = await supabase
      .from("transactions")
      .select("id", { count: "exact", head: true })
      .eq("hacienda_category_id", id);
    if (enUso && enUso > 0) {
      return NextResponse.json(
        { error: `"${categoria.nombre}" todavía tiene ${enUso} transacción(es). Fusiónala en otra categoría primero y luego la puedes eliminar.` },
        { status: 409 }
      );
    }
    const { error: ocultarError } = await supabase
      .from("categorias_ocultas")
      .upsert({ owner_id: user.id, category_id: id }, { onConflict: "owner_id,category_id", ignoreDuplicates: true });
    if (ocultarError) return NextResponse.json({ error: `No se pudo eliminar: ${ocultarError.message}` }, { status: 500 });
    return NextResponse.json({ ok: true, oculta: true });
  }

  if (!categoria || categoria.owner_id !== user.id) {
    return NextResponse.json({ error: "Esa categoría no existe." }, { status: 404 });
  }

  // Guardarraíl: no se borra si todavía tiene transacciones — el usuario
  // debe fusionarla primero (mismo botón, más seguro que perder el rastro
  // de un gasto real). Contamos SOLO las de este owner, que es todo lo que
  // esta categoría personal puede tener referenciado.
  const { count } = await supabase
    .from("transactions")
    .select("id", { count: "exact", head: true })
    .eq("owner_id", user.id)
    .eq("hacienda_category_id", id);

  if (count && count > 0) {
    return NextResponse.json(
      { error: `"${categoria.nombre}" todavía tiene ${count} transacción(es). Fusiónala en otra categoría en vez de eliminarla.` },
      { status: 409 }
    );
  }

  const { error: delError } = await supabase.from("hacienda_categories").delete().eq("id", id).eq("owner_id", user.id);
  if (delError) return NextResponse.json({ error: `No se pudo eliminar: ${delError.message}` }, { status: 500 });

  return NextResponse.json({ ok: true });
}

// Restaurar una categoría global que el usuario había eliminado (ocultado).
export async function POST(_req: Request, { params }: { params: { id: string } }) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });

  const id = Number(params.id);
  if (!Number.isFinite(id)) return NextResponse.json({ error: "Id inválido." }, { status: 400 });

  const { error } = await supabase.from("categorias_ocultas").delete().eq("owner_id", user.id).eq("category_id", id);
  if (error) return NextResponse.json({ error: `No se pudo restaurar: ${error.message}` }, { status: 500 });
  return NextResponse.json({ ok: true });
}
