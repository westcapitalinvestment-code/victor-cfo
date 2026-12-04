import type { SupabaseClient } from "@supabase/supabase-js";

// Guía de la prueba de 7 días por ruta (5 dic 2026, Joel). Cada persona entra
// por un anuncio distinto y viene buscando algo distinto:
//   - personal (anuncio de tarjetas): que conecte sus tarjetas y banco, vea su
//     fecha de salida y lo que le cobran cada mes, y se ponga una meta.
//   - negocio (anuncio de fugas): que cree su negocio, conecte la cuenta
//     comercial, complete el año con PDF/CSV y vea su reporte de fugas.
// La guía sale en la app (app/dashboard/guia-prueba.tsx) y en el correo diario
// (lib/nurture-prueba.ts): siempre el próximo paso que le falta. La meta es que
// le saque provecho en 7 días y termine pagando.
export type Ruta = "personal" | "negocio";

export type Paso = {
  id: string;
  titulo: string;
  texto: string;
  cta: string;
  path?: string; // a dónde lleva el botón
  preguntar?: string; // o qué le pregunta a VICTOR en el chat
  hecho: boolean;
};

export type GuiaUsuario = { ruta_prueba?: string | null; origen?: unknown; prueba_guia?: unknown };

export function rutaDe(u: GuiaUsuario): Ruta {
  if (u.ruta_prueba === "negocio" || u.ruta_prueba === "personal") return u.ruta_prueba;
  const o = (u.origen ?? {}) as Record<string, string>;
  const pista = [o.utm_campaign, o.utm_content, o.landing].filter(Boolean).join(" ").toLowerCase();
  return pista.includes("fuga") ? "negocio" : "personal";
}

export function hechosManuales(u: GuiaUsuario): Record<string, string> {
  const g = (u.prueba_guia ?? {}) as { hechos?: Record<string, string> };
  return g.hechos && typeof g.hechos === "object" ? g.hechos : {};
}

async function contar(q: PromiseLike<{ count: number | null }>): Promise<number> {
  try {
    const { count } = await q;
    return count ?? 0;
  } catch {
    return 0;
  }
}

// Pasos que se marcan solos al hacerlos en la app y pasos que se marcan al
// tocarlos (preguntas a VICTOR, ver un reporte): esos quedan en prueba_guia.hechos.
export async function pasosPrueba(supabase: SupabaseClient, userId: string, u: GuiaUsuario): Promise<{ ruta: Ruta; pasos: Paso[] }> {
  const ruta = rutaDe(u);
  const manual = hechosManuales(u);

  if (ruta === "personal") {
    const [tarjetas, banco, deudas, metas] = await Promise.all([
      contar(supabase.from("plaid_accounts").select("id", { count: "exact", head: true }).eq("owner_id", userId).is("entity_id", null).eq("type", "credit")),
      contar(supabase.from("plaid_accounts").select("id", { count: "exact", head: true }).eq("owner_id", userId).is("entity_id", null).eq("type", "depository")),
      contar(supabase.from("deudas_plan").select("id", { count: "exact", head: true }).eq("owner_id", userId)),
      contar(supabase.from("goals").select("id", { count: "exact", head: true }).eq("owner_id", userId).is("entity_id", null)),
    ]);
    return {
      ruta,
      pasos: [
        {
          id: "tarjetas",
          titulo: "Conecta tus tarjetas de crédito",
          texto: "Conecta cada tarjeta (es de solo lectura) y VICTOR ve tus balances, intereses y fechas de pago.",
          cta: "Conectar mis tarjetas",
          path: "/dashboard/cuentas",
          hecho: tarjetas > 0,
        },
        {
          id: "banco",
          titulo: "Conecta tu cuenta de banco",
          texto: "Así VICTOR ve lo que entra y lo que sale, y te dice cuánto puedes pagarle a las tarjetas cada mes.",
          cta: "Conectar mi banco",
          path: "/dashboard/cuentas",
          hecho: banco > 0,
        },
        {
          id: "salida",
          titulo: "Mira en qué fecha sales de tus tarjetas",
          texto: "VICTOR lo calcula con tus balances e intereses reales y te dice cuál pagar primero.",
          cta: "Preguntarle a VICTOR",
          preguntar: "¿En qué fecha salgo de mis tarjetas y cuál es el camino más corto?",
          hecho: deudas > 0 || !!manual.salida,
        },
        {
          id: "cobros",
          titulo: "Descubre lo que te cobran cada mes",
          texto: "Suscripciones y cargos que se repiten, incluso los que ya olvidaste o creías cancelados.",
          cta: "Preguntarle a VICTOR",
          preguntar: "¿Qué cobros se repiten cada mes en mis cuentas?",
          hecho: !!manual.cobros,
        },
        {
          id: "meta",
          titulo: "Ponte una meta",
          texto: "Salir de una tarjeta, un fondo de emergencia o un viaje: VICTOR te dice cuánto separar cada mes.",
          cta: "Crear mi meta",
          path: "/dashboard/metas",
          hecho: metas > 0,
        },
      ],
    };
  }

  // negocio
  const { data: ents } = await supabase.from("business_entities").select("id").eq("owner_id", userId).eq("active", true);
  const entIds = (ents ?? []).map((e) => e.id as string);
  const cuentasNegocio = entIds.length
    ? await contar(supabase.from("plaid_accounts").select("id", { count: "exact", head: true }).eq("owner_id", userId).in("entity_id", entIds))
    : 0;
  let anoCompleto = false;
  if (entIds.length) {
    const { data: primera } = await supabase
      .from("transactions")
      .select("fecha")
      .eq("owner_id", userId)
      .in("entity_id", entIds)
      .order("fecha", { ascending: true })
      .limit(1);
    const desde = primera?.[0]?.fecha as string | undefined;
    anoCompleto = !!desde && desde <= fechaObjetivoAno();
  }
  return {
    ruta,
    pasos: [
      {
        id: "negocio",
        titulo: "Crea tu negocio en VICTOR",
        texto: "Nombre y tipo de negocio. Así separamos lo del negocio de lo personal.",
        cta: "Crear mi negocio",
        path: "/dashboard/entidades/nueva",
        hecho: entIds.length > 0,
      },
      {
        id: "cuenta_comercial",
        titulo: "Conecta la cuenta comercial",
        texto: "Es de solo lectura. El banco le da a VICTOR los últimos 3 meses de movimientos.",
        cta: "Conectar la cuenta",
        path: "/dashboard/cuentas",
        hecho: cuentasNegocio > 0,
      },
      {
        id: "ano_completo",
        titulo: "Completa el año con tus estados de cuenta",
        texto: "Sube en PDF o CSV los estados de los meses que faltan. VICTOR los lee y organiza por ti, y así el reporte cubre el año completo.",
        cta: "Subir estados de cuenta",
        path: "/dashboard/cuentas",
        hecho: anoCompleto,
      },
      {
        id: "fugas",
        titulo: "Mira tu reporte de fugas",
        texto: "Lo que se te está yendo sin darte cuenta: cobros repetidos, cargos del banco, intereses y facturas sin cobrar.",
        cta: "Ver mi reporte",
        path: "/dashboard/negocio/fugas",
        hecho: !!manual.fugas,
      },
    ],
  };
}

// Hasta dónde tiene que llegar la historia para decir "año completo": el 1 de
// enero de este año (con 15 días de gracia); en enero y febrero, los últimos 12 meses.
export function fechaObjetivoAno(hoy = new Date()): string {
  const y = hoy.getUTCFullYear();
  if (hoy.getUTCMonth() >= 2) return `${y}-01-15`;
  const d = new Date(hoy.getTime() - 350 * 86_400_000);
  return d.toISOString().slice(0, 10);
}

export const PASOS_MANUALES = ["salida", "cobros", "fugas"] as const;
