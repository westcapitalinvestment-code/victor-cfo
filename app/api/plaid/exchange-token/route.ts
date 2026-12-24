import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { plaidClient, plaidConfigurado, pareceCuentaDeNegocio } from "@/lib/plaid";
import { encryptSecret } from "@/lib/crypto";
import { fechaHoyPR } from "@/lib/hora-pr";

// Segundo paso: el frontend termina el flujo de Plaid Link con un
// public_token de un solo uso — aquí lo cambiamos por el access_token real
// (el que sí sirve para pedir transacciones/balances después) y lo
// guardamos. El access_token NUNCA vuelve al navegador desde aquí.
export async function POST(req: NextRequest) {
  if (!plaidConfigurado()) {
    return NextResponse.json({ error: "Plaid no está configurado todavía." }, { status: 500 });
  }

  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  }

  // Cuenta demo: nunca se intercambian tokens reales (18 oct 2026).
  const { data: perfilDemo } = await supabase.from("users").select("is_demo").eq("id", user.id).maybeSingle();
  if (perfilDemo?.is_demo) {
    return NextResponse.json({ error: "La cuenta de demostración no conecta bancos reales." }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const publicToken: string | undefined = body?.publicToken;
  const institutionId: string | null = body?.institutionId ?? null;
  const institutionName: string | null = body?.institutionName ?? null;
  // Si el frontend no manda nada (clientes viejos, o algo raro), por
  // defecto asumimos que sí quiere el año completo — es la opción
  // recomendada y la más segura para no dejar a nadie a medias de cara
  // a las planillas de abril.
  const historialCompleto: boolean = body?.historialCompleto !== false;
  // 8 sept 2026 — Joel pidió poder conectar un banco directo desde el tab
  // de una entidad específica y que las cuentas queden asignadas ahí desde
  // el primer momento (sin el paso manual de "Pertenece a" después). Si el
  // login mezcla cuentas personales con de negocio, el usuario reasigna las
  // que no correspondan con ese mismo dropdown — sigue existiendo, esto
  // solo cambia el default.
  const entityId: string | null = typeof body?.entityId === "string" && body.entityId ? body.entityId : null;

  if (!publicToken) {
    return NextResponse.json({ error: "Falta el public_token de Plaid." }, { status: 400 });
  }

  if (entityId) {
    const { data: entidad } = await supabase
      .from("business_entities")
      .select("id")
      .eq("id", entityId)
      .eq("owner_id", user.id)
      .eq("active", true)
      .maybeSingle();
    if (!entidad) return NextResponse.json({ error: "Esa entidad no existe o no te pertenece." }, { status: 400 });
  }

  // "Año completo" = desde el 1 de enero del año en curso, en hora de
  // Puerto Rico (no UTC, para que no se corra un día cerca de medianoche).
  // "Desde ahora" = desde hoy mismo, así no se le importa historial viejo
  // a alguien que prefiere empezar de cero.
  const anoActualPR = fechaHoyPR().slice(0, 4);
  const historialDesde = historialCompleto ? `${anoActualPR}-01-01` : fechaHoyPR();

  try {
    const exchange = await plaidClient.itemPublicTokenExchange({ public_token: publicToken });
    const accessToken = exchange.data.access_token;
    const plaidItemId = exchange.data.item_id;

    // 24 dic 2026 — el BPPR de Joel se conectó otra vez como banco NUEVO en vez de "Reconectar": se
    // duplicaron sus 6 cuentas y ~400 transacciones. Si este login trae cuentas que ya tienes en ese
    // mismo banco (mismos 4 dígitos y tipo), no se guarda: se revoca en Plaid y se le pide Reconectar.
    // Un segundo usuario del mismo banco con OTRAS cuentas (ej. el login del negocio) sí pasa.
    const cuentasNuevas = await plaidClient.accountsGet({ access_token: accessToken });
    let existentesQ = supabase
      .from("plaid_items")
      .select("id, status, institution_name, plaid_accounts(mask, subtype)")
      .eq("owner_id", user.id);
    existentesQ = institutionId ? existentesQ.eq("institution_id", institutionId) : existentesQ.eq("institution_name", institutionName ?? "");
    const { data: existentes } = await existentesQ;
    const yaConectado = (existentes ?? []).find((it) =>
      ((it.plaid_accounts as { mask: string | null; subtype: string | null }[] | null) ?? []).some((a) =>
        cuentasNuevas.data.accounts.some((n) => n.mask && n.mask === a.mask && (n.subtype ?? null) === (a.subtype ?? null))
      )
    );
    if (yaConectado) {
      try {
        await plaidClient.itemRemove({ access_token: accessToken });
      } catch (rmErr) {
        console.error("No se pudo revocar en Plaid la conexión repetida:", rmErr);
      }
      const banco = yaConectado.institution_name || institutionName || "Ese banco";
      return NextResponse.json(
        {
          error:
            yaConectado.status === "active"
              ? `${banco} ya está conectado en VICTOR con esas cuentas. No hace falta conectarlo otra vez.`
              : `${banco} ya está conectado en VICTOR. Para no duplicar tus cuentas, usa el botón "Reconectar" del aviso rojo arriba.`,
          duplicado: true,
          itemExistente: yaConectado.id,
        },
        { status: 409 }
      );
    }

    const { data: itemRow, error: itemError } = await supabase
      .from("plaid_items")
      .insert({
        owner_id: user.id,
        entity_id: entityId,
        plaid_item_id: plaidItemId,
        access_token: encryptSecret(accessToken), // nunca se guarda en texto plano
        institution_id: institutionId,
        institution_name: institutionName,
        historial_desde: historialDesde,
      })
      .select("id")
      .single();

    if (itemError || !itemRow) {
      return NextResponse.json({ error: itemError?.message || "No se pudo guardar la conexión." }, { status: 500 });
    }

    // Traemos las cuentas (checking, savings, etc.) de este Item de una vez,
    // así el usuario ve algo real apenas termina de conectar el banco.
    const accountsResponse = cuentasNuevas;

    const accountRows = accountsResponse.data.accounts.map((acc) => ({
      plaid_item_id: itemRow.id,
      owner_id: user.id,
      plaid_account_id: acc.account_id,
      name: acc.name,
      official_name: acc.official_name,
      mask: acc.mask,
      type: acc.type,
      subtype: acc.subtype,
      current_balance: acc.balances.current,
      available_balance: acc.balances.available,
      iso_currency_code: acc.balances.iso_currency_code || "USD",
      es_negocio: entityId ? true : pareceCuentaDeNegocio(acc.name, acc.official_name, acc.subtype),
      entity_id: entityId,
    }));

    if (accountRows.length > 0) {
      const { error: accountsError } = await supabase.from("plaid_accounts").insert(accountRows);
      if (accountsError) {
        // La conexión ya quedó guardada — esto no debe tumbar la respuesta,
        // pero sí avisamos para poder investigarlo.
        console.error("No se pudieron guardar las cuentas de Plaid:", accountsError);
      }
    }

    return NextResponse.json({ ok: true, itemId: itemRow.id, cuentas: accountRows.length });
  } catch (err) {
    console.error("Error en el exchange de Plaid:", err);
    return NextResponse.json({ error: "No se pudo completar la conexión con el banco." }, { status: 502 });
  }
}
