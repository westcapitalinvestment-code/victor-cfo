-- Video de instalación del guardián (30 nov 2026, pedido de Joel): 52 s con los
-- 4 pasos. Vive en /descargas/instalar-guardian.mp4 y también se muestra en la
-- tarjeta "Conecta el guardián en MT5" de Trading → Reglas.
update public.manual_articulos
set contenido = replace(
      contenido,
      'PASO A PASO (unos 3 minutos, una sola vez).',
      'VIDEO DE 52 SEGUNDOS con los 4 pasos: https://www.victorcfo.com/descargas/instalar-guardian.mp4 (también sale en Trading → Reglas, en la tarjeta "Conecta el guardián en MT5"). Si la persona se traba, mándale ese link.' || E'\n\n' || 'PASO A PASO (unos 3 minutos, una sola vez).'),
    updated_at = now()
where slug = 'trading-instalar'
  and contenido not like '%instalar-guardian.mp4%';
