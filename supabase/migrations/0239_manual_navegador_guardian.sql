-- Paso del Navegador en la instalación del guardián (30 nov 2026, Joel: en el
-- video la gente se perdía al arrastrar VictorGuard si el Navegador de MT5 estaba
-- cerrado). Aplicada a mano en Supabase.
update public.manual_articulos
set contenido = replace(replace(contenido,
      'VIDEO DE 52 SEGUNDOS', 'VIDEO DE 57 SEGUNDOS'),
      '4. Encender el botón Algo Trading (verde). Arrastrar VictorGuard',
      '4. Encender el botón Algo Trading (verde). Abrir el Navegador si no se ve (Ver → Navegador o Ctrl+N; en inglés View → Navigator) y desplegar Asesores Expertos (Expert Advisors). Arrastrar VictorGuard'),
    updated_at = now()
where slug = 'trading-instalar'
  and contenido like '%4. Encender el botón Algo Trading (verde). Arrastrar VictorGuard%';
