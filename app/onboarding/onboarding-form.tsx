"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { fbqTrack } from "@/lib/fbpixel";
import { leerCookieTradingCliente } from "@/lib/trading-plan";

export default function OnboardingForm({ initialFullName }: { initialFullName: string }) {
  const router = useRouter();
  const supabase = createClient();
  const [fullName, setFullName] = useState(initialFullName);

  // "CompleteRegistration" de Meta (16 sept 2026) — llegar a /onboarding
  // significa que la cuenta ya quedó creada y activa, sea por el plan
  // gratis (directo) o por el plan pagado (de vuelta de Stripe Checkout
  // exitoso vía returnTo=/onboarding). Es el punto correcto para medir
  // "registro completado" en los dos caminos con un solo evento.
  useEffect(() => {
    fbqTrack("CompleteRegistration");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [phone, setPhone] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);

    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      setError("Sesión expirada — vuelve a entrar.");
      setLoading(false);
      return;
    }

    // Dos tablas: users (cuenta/plan) y user_profiles (datos personales) —
    // así se diseñó en 0001 a propósito, para no mezclar billing con
    // preferencias. Ambas filas ya existen (las crea el trigger 0002),
    // así que aquí siempre es UPDATE, nunca INSERT.
    //
    // Bug real (30 agosto 2026, reportado por Joel): esto guardaba y
    // navegaba a /dashboard sin comprobar que el UPDATE de verdad tocara
    // una fila — si por lo que sea (RLS, timing, lo que sea) el UPDATE
    // afecta 0 filas, Supabase NO lo reporta como error, así que el código
    // de antes seguía para adelante creyendo que había guardado.
    // /dashboard vuelve a leer onboarding_completed=false y rebota a
    // /onboarding otra vez — un loop infinito sin ningún error visible.
    // Encadenar .select() aquí obliga a Supabase a devolver la fila
    // actualizada; si no vuelve ninguna, ahora se ve como un error real en
    // vez de fallar en silencio.
    const { data: usersData, error: usersError } = await supabase
      .from("users")
      .update({ full_name: fullName, onboarding_completed: true })
      .eq("id", user.id)
      .select("id");

    if (usersError) {
      setError(usersError.message);
      setLoading(false);
      return;
    }
    if (!usersData || usersData.length === 0) {
      setError("No se pudo guardar tu cuenta. Intenta cerrar sesión y volver a entrar.");
      setLoading(false);
      return;
    }

    const { data: profileData, error: profileError } = await supabase
      .from("user_profiles")
      .update({ phone })
      .eq("id", user.id)
      .select("id");

    setLoading(false);

    if (profileError) {
      setError(profileError.message);
      return;
    }
    if (!profileData || profileData.length === 0) {
      setError("No se pudo guardar tu teléfono. Intenta de nuevo en un momento.");
      return;
    }

    // Quien vino por /trading va directo a Trading (30 nov 2026): antes caía en
    // el Home de finanzas y tenía que buscar dónde bajar el guardián.
    router.push(leerCookieTradingCliente() ? "/dashboard/trading" : "/dashboard");
    router.refresh();
  }

  return (
    <form onSubmit={handleSubmit} className="vc-card flex flex-col gap-3">
      <h1 className="mb-1 text-base font-medium">Antes de empezar, ¿cómo te llamas?</h1>
      <p className="mb-2 text-xs text-muted">
        Esto es lo primero — antes de negocios, bancos o facturas, VICTOR necesita saber quién eres.
      </p>

      <div>
        <label className="mb-1 block text-xs uppercase tracking-wide text-muted">Nombre completo</label>
        <input
          className="vc-input"
          placeholder="Nombre y apellidos"
          value={fullName}
          onChange={(e) => setFullName(e.target.value)}
          required
        />
      </div>

      <div>
        <label className="mb-1 block text-xs uppercase tracking-wide text-muted">Teléfono</label>
        <input
          className="vc-input"
          placeholder="(787) 000-0000"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
        />
      </div>

      {error && (
        <p className="text-xs text-red">
          {error} Si sigue pasando,{" "}
          <a href="mailto:soporte@victorcfo.com" className="underline">
            escríbenos
          </a>
          .
        </p>
      )}

      <button type="submit" className="vc-btn-primary mt-2" disabled={loading || !fullName}>
        {loading ? "Guardando..." : "Continuar"}
      </button>
    </form>
  );
}
