import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

// Refresca la sesión de Supabase en cada request y protege /dashboard.
export async function middleware(request: NextRequest) {
  // 1 dic 2026 (Joel): quien toca un anuncio pagado de Trading cae directo en
  // la pantalla "Pruébalo 7 días, sin tarjeta" de /registro, sin pasar por la
  // landing. Se conservan los UTM. Los enlaces orgánicos (sin utm_medium=paid)
  // y los de vendedores (?socio=) siguen viendo la landing.
  if (request.nextUrl.pathname === "/trading") {
    const q = request.nextUrl.searchParams;
    if (q.get("utm_medium") === "paid" && !q.get("socio")) {
      const url = request.nextUrl.clone();
      url.pathname = "/registro";
      const p = new URLSearchParams({ plan: "core", ciclo: "mensual", trading: "1" });
      q.forEach((v, k) => {
        if (k.startsWith("utm_") || k === "v") p.set(k, v);
      });
      url.search = `?${p.toString()}`;
      return NextResponse.redirect(url);
    }
    return NextResponse.next();
  }

  let response = NextResponse.next({ request: { headers: request.headers } });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        get(name: string) {
          return request.cookies.get(name)?.value;
        },
        set(name: string, value: string, options: CookieOptions) {
          response.cookies.set({ name, value, ...options });
        },
        remove(name: string, options: CookieOptions) {
          response.cookies.set({ name, value: "", ...options });
        },
      },
    }
  );

  const { data: { user } } = await supabase.auth.getUser();

  const protectedPath =
    request.nextUrl.pathname.startsWith("/dashboard") ||
    request.nextUrl.pathname.startsWith("/onboarding");

  if (!user && protectedPath) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    return NextResponse.redirect(url);
  }

  // MFA (4 sept 2026, migración 0068): cierra el hueco de que alguien pase
  // la contraseña (sesión aal1) y en vez de completar /login/verificar,
  // escriba /dashboard directo en la URL. app/login/page.tsx ya manda a
  // /login/verificar en el flujo normal — esto es el mismo chequeo del
  // lado del servidor, por si acaso.
  if (user && protectedPath) {
    const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aal && aal.currentLevel !== aal.nextLevel) {
      const url = request.nextUrl.clone();
      url.pathname = "/login/verificar";
      url.searchParams.set("next", request.nextUrl.pathname);
      return NextResponse.redirect(url);
    }
  }

  // Gate de pago (23 agosto 2026): un usuario autenticado pero que todavía
  // no completó el checkout de Stripe tiene plan_status = 'incomplete'
  // (default desde la migración 0025). Antes de esto, cualquiera que se
  // registrara entraba gratis al dashboard para siempre, porque nada
  // revisaba el pago. Solo se aplica a /dashboard — /onboarding se deja
  // pasar porque el flujo de registro puede necesitar terminarlo antes de
  // mandar al usuario a pagar.
  if (user && request.nextUrl.pathname.startsWith("/dashboard")) {
    const { data: perfil } = await supabase
      .from("users")
      .select("plan_status, stripe_customer_id, registro_trading")
      .eq("id", user.id)
      .maybeSingle();

    if (perfil?.plan_status === "incomplete" || perfil?.plan_status === "cancelled") {
      const url = request.nextUrl.clone();
      url.pathname = "/registro/completar-pago";
      // 1 dic 2026: quien se registró y nunca arrancó la prueba (sin cliente de
      // Stripe) entra directo a su prueba de 7 días, igual que el registro simple,
      // en vez de ver la pantalla de planes y precios.
      if (perfil.plan_status === "incomplete" && !perfil.stripe_customer_id) {
        // 5 dic 2026: si se registró por Trading, su prueba es Core + Trading.
        url.search = `?plan=core&ciclo=mensual&auto=1${perfil.registro_trading ? "&trading=1" : ""}`;
      }
      return NextResponse.redirect(url);
    }
  }

  return response;
}

export const config = {
  matcher: ["/dashboard/:path*", "/onboarding/:path*", "/trading"],
};
