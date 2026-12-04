import Link from "next/link";
import styles from "./landing.module.css";
import LandingPricing from "./landing-pricing";
import LandingProductTour from "./landing-product-tour";
import LandingVictorBubble from "./landing-victor-bubble";
import LandingCalculadoraDeduccion from "./landing-calculadora-deduccion";

// Landing page público de VICTOR (victorcfo.com) — calcado de
// "VICTOR — Tu CFO Virtual.html". Vive dentro de la misma app Next.js
// (un solo proyecto, un solo deploy en Vercel) para que los botones de
// "Comienza ahora" enlacen directo a /registro sin configurar dominios ni
// proyectos aparte. Los estilos están aislados en landing.module.css —
// no tocan la paleta clara de /dashboard/*.
export default function LandingPage() {
  return (
    <div className={styles.root}>
      <nav className={styles.nav}>
        <div className={styles.navLogo}>
          <img src="/victor-avatar.png" alt="VICTOR" className={styles.navLogoImg} />
          VICTOR<span>.cfo</span>
        </div>
        <div className={styles.navLinks}>
          <a href="#">Inicio</a>
          <a href="#como-funciona">Cómo funciona</a>
          <a href="#victor">VICTOR</a>
          <a href="#quien-hace-que">Nómina</a>
          <a href="#confianza">Confianza</a>
          <a href="#precios">Precios</a>
          {/* Nav cambiado de "Embajadores" a "Vendedores" (pedido de Joel,
              3 oct 2026): ver comentario junto a la sección #vendedores más
              abajo para el porqué completo del swap. */}
          <a href="#vendedores">Vendedores</a>
          {/* Calculadora después de Vendedores en el nav (3 oct 2026, pedido
              de Joel) — mismo orden que en el body: Vendedores primero,
              Calculadora después. */}
          <a href="#calculadora">Calculadora</a>
          {/* Contables (22 oct 2026, pedido de Joel): lleva a la landing de
              registro del contable (/contables → /registro/cpa). */}
          <Link href="/contables">Contables</Link>
          <Link href="/registro" className={styles.navCta}>
            Comienza Gratis
          </Link>
        </div>
      </nav>

      <div className={styles.hero}>
        <div className={styles.heroBadge}>
          <span className={styles.badgeDot} />
          Tu CFO Virtual · disponible 24/7
        </div>

        <h1>
          Conecta tu banco.
          <br />
          <em>VICTOR hace el resto.</em>
        </h1>

        <p className={styles.heroSub}>
          El primer CFO virtual personal y para negocios de habla hispana. Organiza tus finanzas, genera
          reportes automáticos, y te guía paso a paso hacia una estructura que realmente funciona.
        </p>

        <div className={styles.heroActions}>
          {/* Antes iba a #precios — causaba confusión: el visitante daba
              clic en "Comienza Gratis" y caía en la sección de precios en
              vez de arrancar el registro (reporte de Joel, 27 sept 2026). */}
          <Link href="/registro" className={styles.btnPrimary}>
            Comienza Gratis
          </Link>
          <a href="#como-funciona" className={styles.btnGhost}>
            Ver cómo funciona →
          </a>
        </div>

        <div className={styles.terminal}>
          <div className={styles.termBar}>
            <span className={`${styles.termDot} ${styles.dR}`} />
            <span className={`${styles.termDot} ${styles.dY}`} />
            <span className={`${styles.termDot} ${styles.dG}`} />
            <span className={styles.termTitle}>VICTOR — CFO Virtual</span>
          </div>
          <div className={styles.termBody}>
            <div className={styles.tl}>
              <span className={styles.tm}>VICTOR </span>
              <span className={styles.tt}>›</span> <span className={styles.tw}>Buenos días. Aquí tu resumen de la semana.</span>
            </div>
            <div className={styles.tl}>&nbsp;</div>
            <div className={styles.tl}>
              <span className={styles.tm}>Ingresos </span>
              <span className={styles.tg}> $18,400.00 </span>
              <span className={styles.tm}> ↑ 8% vs semana anterior</span>
            </div>
            <div className={styles.tl}>
              <span className={styles.tm}>Gastos </span>
              <span className={styles.tw}> $5,920.00 </span>
              <span className={styles.tm}> dentro del presupuesto ✓</span>
            </div>
            <div className={styles.tl}>
              <span className={styles.tm}>Excedente </span>
              <span className={styles.tt}> $12,480.00 </span>
              <span className={styles.tm}> disponible para invertir</span>
            </div>
            <div className={styles.tl}>&nbsp;</div>
            <div className={styles.tl}>
              <span className={styles.ty}>⚠ </span>
              <span className={styles.tw}>3 gastos sin categorizar por $840 — ¿los revisamos?</span>
            </div>
            <div className={styles.tl}>&nbsp;</div>
            <div className={styles.tl}>
              <span className={styles.tt}>VICTOR › </span>
              <span className={styles.tw}>Tu excedente lleva 60 días quieto en el banco.</span>
            </div>
            <div className={styles.tl}>
              <span className={styles.tm}> Podría estar trabajando para ti. ¿Te cuento cómo? </span>
              <span className={styles.cursor} />
            </div>
          </div>
        </div>
      </div>

      <div className={styles.statsWrap}>
        <div className={styles.stats}>
          <div className={styles.stat}>
            <div className={styles.statNum}>$8T</div>
            <div className={styles.statLabel}>
              activos digitales
              <br />
              proyectados al 2030
            </div>
          </div>
          <div className={styles.stat}>
            <div className={styles.statNum}>500M+</div>
            <div className={styles.statLabel}>
              inversores
              <br />
              globales hoy
            </div>
          </div>
          <div className={styles.stat}>
            <div className={styles.statNum}>$14.99</div>
            <div className={styles.statLabel}>
              al mes — menos que
              <br />
              un café a la semana
            </div>
          </div>
          <div className={styles.stat}>
            <div className={styles.statNum}>24/7</div>
            <div className={styles.statLabel}>
              VICTOR trabaja
              <br />
              cuando tú no puedes
            </div>
          </div>
        </div>
      </div>

      <div className={styles.section} id="como-funciona">
        <div className={styles.sectionLabel}>// cómo funciona</div>
        <h2 className={styles.sectionTitle}>De cero a organizado en minutos.</h2>
        <p className={styles.sectionSub}>Sin papeles, sin esperar a fin de año. VICTOR trabaja desde el primer día.</p>
        <div className={styles.steps}>
          <div className={styles.stepCard}>
            <div className={styles.stepNum}>01</div>
            <div className={styles.stepIcon}>🏦</div>
            <div className={styles.stepTitle}>Conecta tu banco</div>
            <div className={styles.stepDesc}>
              Vincula tu cuenta en segundos vía Plaid. Seguro, encriptado, sin compartir contraseñas. Compatible con los principales bancos.
            </div>
          </div>
          <div className={styles.stepCard}>
            <div className={styles.stepNum}>02</div>
            <div className={styles.stepIcon}>🤖</div>
            <div className={styles.stepTitle}>VICTOR analiza todo</div>
            <div className={styles.stepDesc}>
              Categoriza tus transacciones, identifica patrones de gasto, y detecta oportunidades de ahorro que estabas perdiendo.
            </div>
          </div>
          <div className={styles.stepCard}>
            <div className={styles.stepNum}>03</div>
            <div className={styles.stepIcon}>📊</div>
            <div className={styles.stepTitle}>Dashboard en tiempo real</div>
            <div className={styles.stepDesc}>
              Ve tus ingresos, gastos y excedente en un solo lugar. Siempre actualizado, accesible desde cualquier dispositivo.
            </div>
          </div>
          <div className={styles.stepCard}>
            <div className={styles.stepNum}>04</div>
            <div className={styles.stepIcon}>📩</div>
            <div className={styles.stepTitle}>Reporte mensual automático</div>
            <div className={styles.stepDesc}>
              Cada mes recibes un resumen ejecutivo completo — listo para tu contable, tus socios, o para tomar mejores decisiones.
            </div>
          </div>
        </div>
      </div>

      <div className={styles.section} id="producto">
        <div className={styles.sectionLabel}>// mira el producto por dentro</div>
        <h2 className={styles.sectionTitle}>Así se ve VICTOR trabajando.</h2>
        <p className={styles.sectionSub}>Haz clic en cada pestaña y explora las pantallas reales de la app.</p>
        <LandingProductTour />
      </div>

      {/* Banner conciliación automática — pedido de Joel (2 oct 2026): el
          cheque/ACH/transferencia llega al banco y VICTOR cierra la
          factura sola, sin que nadie la marque pagada a mano. Diferencial
          real frente a FreshBooks/QuickBooks en PR — merece su propio
          banner, no enterrado en una lista de features. */}
      <div className={styles.section} style={{ paddingTop: 0 }}>
        <div className={styles.reconBanner}>
          <div className={styles.reconBannerIcon}>🔄</div>
          <div className={styles.reconBannerBody}>
            <div className={styles.reconBannerTag}>// tus facturas se reconcilian solas</div>
            <div className={styles.reconBannerTitle}>El cliente deposita. VICTOR cierra la factura. Tú no tocas nada.</div>
            <p className={styles.reconBannerDesc}>
              Le depositaron un cheque, una transferencia o un ACH en el banco por el monto exacto de una factura
              pendiente — VICTOR lo detecta solo, marca la factura como pagada, y le pone el método correcto. Sin
              abrir la factura, sin "Registrar pago" a mano, sin esperar a fin de mes para cuadrar. Esto no es común
              — y mucho menos en Puerto Rico.
            </p>
          </div>
        </div>
      </div>

      <div className={styles.section} id="victor" style={{ paddingTop: 0 }}>
        <div className={styles.victorBox}>
          <div className={styles.victorAvatar}>
            <img
              src="/victor-avatar.png"
              alt="VICTOR"
              style={{ width: "100%", height: "100%", borderRadius: "50%", objectFit: "cover" }}
            />
          </div>
          <div className={styles.victorName}>VICTOR</div>
          <div className={styles.victorRole}>Tu Director Financiero Personal · Disponible 24/7</div>
          <p className={styles.victorMessage}>
            Hola, soy VICTOR. No soy un chatbot genérico. Soy tu Director Financiero Personal, entrenado para la vida real.
            <br />
            <br />
            Fui creado para personas reales. Ya sea que estés cobrando una nómina, administrando los gastos de la casa, o
            escalando tu propia empresa. Conozco cómo se mueve el dinero aquí, entiendo los dolores de cabeza de los
            impuestos y sé lo que necesitas para estar tranquilo.
            <br />
            <br />
            <strong>Mi trabajo es simple:</strong> Tú sigues con tu vida mientras yo analizo, organizo y monitoreo. Si hay
            un gasto oculto, una oportunidad para pagar menos impuestos, o una factura a punto de vencer, yo te aviso. Deja
            de adivinar cómo están tus finanzas y empieza a verlas crecer con estrategia. No esperes a fin de mes — o a la
            temporada de planillas — para descubrir a dónde se fue tu dinero. Encuentro lo que tú no ves — y generalmente
            me pago solo.
          </p>
          <div className={styles.victorGrid}>
            <div className={styles.victorFeature}>
              <div className={styles.victorFeatureIcon}>📊</div>
              <div className={styles.victorFeatureTitle}>Monitoreo en tiempo real</div>
              <div className={styles.victorFeatureDesc}>Reviso tus transacciones diariamente y te alerto si algo no cuadra.</div>
            </div>
            <div className={styles.victorFeature}>
              <div className={styles.victorFeatureIcon}>💡</div>
              <div className={styles.victorFeatureTitle}>Recomendaciones inteligentes</div>
              <div className={styles.victorFeatureDesc}>Detecto cuándo es el momento de optimizar tu estructura, invertir, o reducir gastos.</div>
            </div>
            <div className={styles.victorFeature}>
              <div className={styles.victorFeatureIcon}>📅</div>
              <div className={styles.victorFeatureTitle}>Alertas de vencimientos</div>
              <div className={styles.victorFeatureDesc}>Licencias, contratos, fechas fiscales — te aviso con 90, 30 y 7 días de anticipación.</div>
            </div>
            <div className={styles.victorFeature}>
              <div className={styles.victorFeatureIcon}>📩</div>
              <div className={styles.victorFeatureTitle}>Reporte mensual automático</div>
              <div className={styles.victorFeatureDesc}>Cada fin de mes recibes un resumen ejecutivo completo sin hacer nada.</div>
            </div>
            <div className={styles.victorFeature}>
              <div className={styles.victorFeatureIcon}>🔒</div>
              <div className={styles.victorFeatureTitle}>Documentos</div>
              <div className={styles.victorFeatureDesc}>Sube cualquier documento — yo lo leo, categorizo y recuerdo por ti.</div>
            </div>
            <div className={styles.victorFeature}>
              <div className={styles.victorFeatureIcon}>🤝</div>
              <div className={styles.victorFeatureTitle}>Guía paso a paso</div>
              <div className={styles.victorFeatureDesc}>Te recomiendo cada servicio cuando tu negocio lo necesita. Nunca antes, nunca después.</div>
            </div>
          </div>
        </div>
      </div>

      {/* Trust bar — pedido de Joel (9 sept 2026): quien no conoce Plaid o
          Stripe puede desconfiar de conectar su banco o su tarjeta. Esto le
          da un preview de quiénes son, qué hacen, y qué apps conocidas ya
          los usan — para que se vea como un producto serio, no un invento.
          Números y ejemplos de clientes tomados directo de plaid.com y
          stripe.com (9 sept 2026) — no logos ajenos, solo texto, para no
          usar marcas de terceros sin permiso. */}
      <div className={styles.section} id="confianza" style={{ paddingTop: 0 }}>
        <div className={styles.sectionLabel}>// tecnología de confianza</div>
        <h2 className={styles.sectionTitle}>Tu banco y tu tarjeta, en manos serias.</h2>
        <p className={styles.sectionSub}>
          VICTOR no inventa su propia infraestructura para tocar tu dinero — usa la misma que ya corre por debajo de
          las apps financieras más grandes de Estados Unidos.
        </p>
        <div className={styles.trustGrid}>
          <div className={styles.trustCard}>
            <div className={styles.trustHead}>
              <span className={styles.trustLogo}>Plaid</span>
            </div>
            <p className={styles.trustDesc}>
              Es quien conecta tu cuenta de banco con VICTOR de forma segura — tu contraseña del banco nunca la vemos
              ni la guardamos, solo Plaid habla directo con tu banco. La usan Robinhood, Acorns, H&R Block y
              Rocket, entre miles de apps más.
            </p>
            <div className={styles.trustStats}>
              <div className={styles.trustStat}>
                <div className={styles.trustStatNum}>9,000+</div>
                <div className={styles.trustStatLabel}>apps la usan</div>
              </div>
              <div className={styles.trustStat}>
                <div className={styles.trustStatNum}>12,000+</div>
                <div className={styles.trustStatLabel}>bancos conectados</div>
              </div>
              <div className={styles.trustStat}>
                <div className={styles.trustStatNum}>1 de 2</div>
                <div className={styles.trustStatLabel}>adultos en EEUU la ha usado</div>
              </div>
            </div>
          </div>
          <div className={styles.trustCard}>
            <div className={styles.trustHead}>
              <span className={styles.trustLogo}>Stripe</span>
            </div>
            <p className={styles.trustDesc}>
              Es quien procesa los cobros con tarjeta de tus facturas — tus clientes pagan directo a través de
              Stripe, nunca nos pasa a nosotros el número de la tarjeta. Es la misma infraestructura de pagos que
              usan más de 5 millones de negocios alrededor del mundo.
            </p>
            <div className={styles.trustStats}>
              <div className={styles.trustStat}>
                <div className={styles.trustStatNum}>5M+</div>
                <div className={styles.trustStatLabel}>negocios la usan</div>
              </div>
              <div className={styles.trustStat}>
                <div className={styles.trustStatNum}>Trillones</div>
                <div className={styles.trustStatLabel}>de dólares procesados al año</div>
              </div>
              <div className={styles.trustStat}>
                <div className={styles.trustStatNum}>PCI</div>
                <div className={styles.trustStatLabel}>nivel máximo de seguridad</div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Sección nueva (30 sept 2026, pedido de Joel: "añade todo lo que vamos
          a tener") — las 3 capacidades contributivas que VICTOR acaba de
          ganar: importar histórico de contratistas, el 480.6SP/480.9A hecho
          correctamente (mensual, no trimestral), y respuestas de impuestos
          con respaldo verificado en vez de adivinadas. */}
      <div className={styles.section} id="impuestos" style={{ paddingTop: 0 }}>
        <div className={styles.sectionLabel}>// tus contribuciones, bien hechas</div>
        <h2 className={styles.sectionTitle}>Nada de adivinar con tus números.</h2>
        <p className={styles.sectionSub}>
          VICTOR no improvisa cuando se trata de impuestos — cada regla que te da viene de una base verificada, no de
          "memoria".
        </p>
        <div className={styles.victorGrid}>
          <div className={styles.victorFeature}>
            <div className={styles.victorFeatureIcon}>📥</div>
            <div className={styles.victorFeatureTitle}>Importa tu historial de contratistas</div>
            <div className={styles.victorFeatureDesc}>
              ¿Ya le pagabas a tus contratistas en Excel o en otro sistema? Súbelo en un CSV y esos pagos cuentan de
              inmediato hacia el acumulado de $500 — no empiezas de $0 por llegar a mitad de año.
            </div>
          </div>
          <div className={styles.victorFeature}>
            <div className={styles.victorFeatureIcon}>🧾</div>
            <div className={styles.victorFeatureTitle}>480.6SP y 480.9A sin sorpresas</div>
            <div className={styles.victorFeatureDesc}>
              Retención automática sobre el exceso de los primeros $500 (10% o 6% con Certificado de Relevo), aviso
              del depósito MENSUAL antes del día 15 para que nunca se te pase la fecha, y la exportación anual con
              las 4 casillas reales de la 480.6SP para tu CPA.
            </div>
          </div>
          <div className={styles.victorFeature}>
            <div className={styles.victorFeatureIcon}>📚</div>
            <div className={styles.victorFeatureTitle}>Respuestas con respaldo, no adivinadas</div>
            <div className={styles.victorFeatureDesc}>
              IVU general y el 4% especial entre comerciantes, Ley 60-2019, deducibilidad de gastos, salario de
              accionista vs. distribución de dividendos — VICTOR confirma la sección y la tasa antes de contestar, en
              vez de inventar un número.
            </div>
          </div>
        </div>
      </div>

      {/* #789 (1 oct 2026, pedido de Joel: "quién hace qué") — tabla de
          responsabilidades entre Nómina externa / VICTOR CFO / tu CPA. Pedido
          de onboarding original, resuelto aquí en la landing (lo primero que
          ve un dueño antes de registrarse) en vez de dentro del dashboard,
          para cortar de raíz las dos preguntas que más confunden a un
          usuario nuevo: "¿VICTOR me corre la nómina?" y "¿si tengo VICTOR
          todavía necesito contable?". Mismo patrón visual que #confianza
          (trustGrid/trustCard) — no se tocó landing.module.css. */}
      <div className={styles.section} id="quien-hace-que" style={{ paddingTop: 0 }}>
        <div className={styles.sectionLabel}>// quién hace qué</div>
        <h2 className={styles.sectionTitle}>Tu nómina, de dos maneras.</h2>
        <p className={styles.sectionSub}>
          Ya sea que tu nómina la corra alguien más o que quieras que VICTOR la corra, VICTOR trabaja contigo y con tu
          contable — nunca lo reemplaza.
        </p>
        <div className={styles.trustGrid}>
          <div className={styles.trustCard}>
            <div className={styles.trustHead}>
              <span className={styles.trustLogo}>1. Ya tengo nómina externa</span>
            </div>
            <p className={styles.trustDesc}>Tu contable o un servicio externo sigue corriendo tu nómina. VICTOR no la toca, pero te la ordena.</p>
            <ul style={{ margin: 0, padding: 0, listStyle: "none" }}>
              {[
                "Ellos pagan a tus empleados y radican W-2/941-PR y los depósitos",
                "VICTOR ve el débito de nómina en tu banco, lo categoriza y lo concilia",
                "VICTOR separa sueldos, retenciones y costo patronal en tus reportes",
                "VICTOR entrega todo listo para tu CPA, sin caja de recibos",
              ].map(
                (t) => (
                  <li key={t} style={{ fontSize: "0.82rem", color: "var(--muted)", lineHeight: 1.6, marginBottom: "0.35rem" }}>
                    ✓ {t}
                  </li>
                )
              )}
            </ul>
          </div>
          <div className={styles.trustCard} style={{ borderColor: "var(--teal)" }}>
            <div className={styles.trustHead}>
              <span className={styles.trustLogo}>2. Quiero que VICTOR la corra</span>
            </div>
            <p className={styles.trustDesc}>No tienes nómina externa y quieres que VICTOR la calcule por ti.</p>
            <ul style={{ margin: 0, padding: 0, listStyle: "none" }}>
              {[
                "Calcula cada corrida: retenciones, costo patronal, recibo de cada empleado y asiento contable",
                "Te dice cuánto depositar y la fecha estimada",
                "Maneja horas extra, comisiones, bonos, vacaciones, enfermedad y liquidación al salir",
                "Reportes por empleado y por período, con historial de quién hizo qué",
                "Tu contable puede correrla desde su portal, si tú lo autorizas",
              ].map((t) => (
                <li key={t} style={{ fontSize: "0.82rem", color: "var(--muted)", lineHeight: 1.6, marginBottom: "0.35rem" }}>
                  ✓ {t}
                </li>
              ))}
            </ul>
          </div>
          <div className={styles.trustCard}>
            <div className={styles.trustHead}>
              <span className={styles.trustLogo}>En ambos casos: tu CPA</span>
            </div>
            <p className={styles.trustDesc}>El profesional con licencia que firma al final.</p>
            <ul style={{ margin: 0, padding: 0, listStyle: "none" }}>
              {["Radica tu planilla y los depósitos, a tiempo", "Toma las decisiones de juicio profesional", "Confirma los cálculos finales con los números que VICTOR ya le organizó"].map(
                (t) => (
                  <li key={t} style={{ fontSize: "0.82rem", color: "var(--muted)", lineHeight: 1.6, marginBottom: "0.35rem" }}>
                    ✓ {t}
                  </li>
                )
              )}
            </ul>
          </div>
        </div>
        <p className="mt-4" style={{ fontSize: "0.8rem", color: "var(--muted)" }}>
          VICTOR CFO calcula tu nómina, pero nunca radica tu planilla, hace los depósitos ni paga a tus empleados — y nunca reemplaza el juicio profesional de tu CPA.
        </p>
      </div>

      {/* #792 (1 oct 2026, pedido de Joel: "la fiscalización ya es
          algorítmica") — reescrito el 2 oct 2026 (pedido de Joel: "no
          debemos poner nada con Hacienda, gobierno, SURI, IRS... da la
          impresión de que es algo inventado o específico — tiene que apelar
          a lo que vive la gente día a día"). El argumento original citaba
          comunicados de prensa reales con cifras de notificaciones y cruces
          de datos; se cambia el ángulo por completo: en vez de nombrar
          agencias y citar estadísticas de fiscalización, apela a la
          experiencia cotidiana real de un dueño de negocio — el recargo que
          crece por un depósito que se atrasó, el formulario que nadie llenó
          porque nadie sabía que hacía falta, las horas perdidas
          reconstruyendo meses de recibos. Mismo patrón visual
          trustGrid/trustStats que #confianza — no se tocó landing.module.css. */}
      <div className={styles.section} id="fiscalizacion-algoritmica" style={{ paddingTop: 0 }}>
        <div className={styles.sectionLabel}>// el verdadero costo del desorden</div>
        <h2 className={styles.sectionTitle}>No es que quieras evadir — es que se te escapa.</h2>
        <p className={styles.sectionSub}>
          La mayoría de los problemas no vienen de alguien que quiso hacer trampa. Vienen de un depósito que se pasó
          de fecha, un formulario que nadie llenó porque nadie sabía que hacía falta, o un fin de año entero
          reconstruyendo recibos que debieron quedar organizados desde el primer mes.
        </p>
        <div className={styles.trustGrid}>
          <div className={styles.trustCard}>
            <div className={styles.trustHead}>
              <span className={styles.trustLogo}>Atraso</span>
            </div>
            <p className={styles.trustDesc}>
              Cada mes que un depósito o una planilla se atrasa, el recargo sigue creciendo — y casi nunca es porque
              alguien decidió no pagar. Es porque nadie se dio cuenta a tiempo.
            </p>
          </div>
          <div className={styles.trustCard}>
            <div className={styles.trustHead}>
              <span className={styles.trustLogo}>Desconocimiento</span>
            </div>
            <p className={styles.trustDesc}>
              No reportar algo no es lo mismo que esconderlo — pero el resultado se siente igual si nadie te explicó
              qué formulario te tocaba o cuándo vencía.
            </p>
          </div>
          <div className={styles.trustCard}>
            <div className={styles.trustHead}>
              <span className={styles.trustLogo}>Tiempo perdido</span>
            </div>
            <p className={styles.trustDesc}>
              Las horas que se van buscando recibos, reconstruyendo meses atrasados o explicándole a tu contable qué
              fue cada transacción — ese tiempo también cuesta, aunque no salga en ninguna factura.
            </p>
          </div>
        </div>
        <p className="mt-4" style={{ fontSize: "0.8rem", color: "var(--muted)" }}>
          El momento de organizarte es ahora, antes de que un descuido se vuelva un problema grande.
        </p>
      </div>

      <div className={styles.section} id="precios" style={{ paddingTop: 0 }}>
        <div className={styles.sectionLabel}>// precios</div>
        <h2 className={styles.sectionTitle}>Empieza simple. Crece cuando estés listo.</h2>
        <p className={styles.sectionSub}>Sin contratos, sin sorpresas. Cancela cuando quieras — aunque sabemos que no querrás.</p>

        <LandingPricing />

        <div style={{ marginTop: "3rem" }}>
          <div className={styles.sectionLabel}>// add-ons · VICTOR te avisa cuándo activarlos</div>
          <h3 style={{ fontSize: "1.15rem", fontWeight: 600, margin: "0.5rem 0 0.4rem" }}>Add-ons</h3>
          <p style={{ fontSize: "0.9rem", color: "var(--muted)", marginBottom: "1.5rem" }}>
            Actívalos cuando tu negocio los necesite. VICTOR te guía al momento correcto.
          </p>
          <div className={styles.addonsGrid}>
            <div className={styles.addonCard}>
              <div className={styles.addonIcon}>🧑‍💼</div>
              <div>
                <div className={styles.addonName}>
                  Secretaria / Administrador
                  <div style={{ fontSize: "0.7rem", color: "var(--teal-mid)", fontWeight: 600, marginTop: "0.2rem" }}>
                    Plan Pro
                  </div>
                </div>
                <div className={styles.addonDesc}>
                  $10/mes Secretaria — acceso para llevar los números · $20/mes Administrador — acceso ampliado a
                  Pagos, Metas, Documentos y Cuentas (solo lectura)
                </div>
              </div>
            </div>
            <div className={styles.addonCard}>
              <div className={styles.addonIcon}>💳</div>
              <div>
                <div className={styles.addonName}>
                  Pagos
                  <div style={{ fontSize: "0.7rem", color: "var(--teal-mid)", fontWeight: 600, marginTop: "0.2rem" }}>
                    Plan Pro
                  </div>
                </div>
                <div className={styles.addonDesc}>
                  $24.99/mes · registra tus pagos a contratistas con retención automática (10% / 6%), control
                  mensual del depósito para que nunca se te pase la fecha, exportación directa de la 480.6SP al
                  cierre fiscal, archivo ACH para tu banco y cheques impresos con la retención ya registrada
                </div>
              </div>
            </div>
            {/* Nómina (4 dic 2026, Joel: "no lo veo en los addons"): addon de
                $24.99/mes desde el 19 oct (lib/stripe.ts priceIdAddonNomina), sin
                límite de empleados. Faltaba en esta lista. */}
            <div className={styles.addonCard}>
              <div className={styles.addonIcon}>🧾</div>
              <div>
                <div className={styles.addonName}>
                  Nómina
                  <div style={{ fontSize: "0.7rem", color: "var(--teal-mid)", fontWeight: 600, marginTop: "0.2rem" }}>
                    Plan Pro
                  </div>
                </div>
                <div className={styles.addonDesc}>
                  $24.99/mes · empleados ilimitados · nómina de Puerto Rico con retenciones, costo patronal, vacaciones y
                  enfermedad, talonarios y reportes (941 y acumulados). Tu contable también puede correrla desde su portal
                </div>
              </div>
            </div>
            <div className={styles.addonCard}>
              <div className={styles.addonIcon}>👥</div>
              <div>
                <div className={styles.addonName}>
                  Equipo/Técnicos
                  <div style={{ fontSize: "0.7rem", color: "var(--teal-mid)", fontWeight: 600, marginTop: "0.2rem" }}>
                    Plan Pro
                  </div>
                </div>
                <div className={styles.addonDesc}>$20/mes · añade hasta 3 de tu equipo</div>
              </div>
            </div>
            <div className={styles.addonCard}>
              <div className={styles.addonIcon}>🏢</div>
              <div>
                <div className={styles.addonName}>
                  Entidad Adicional
                  <div style={{ fontSize: "0.7rem", color: "var(--teal-mid)", fontWeight: 600, marginTop: "0.2rem" }}>
                    Plan Pro
                  </div>
                </div>
                <div className={styles.addonDesc}>$24.99/mes · conecta y administra otra entidad de negocio separada</div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Programa de Socios (5 sept 2026, pedido de Joel) — a propósito sin
          monto ni método de pago aquí ("debe ser más una relación
          profesional, no me gusta que diga el precio ahí"): el CTA es un
          mailto en vez de un link directo a /socios — quiere que le
          escriban primero y les manda el link él mismo después de hablar
          con cada quien, no un formulario público autoservicio.
          Ampliado 5 sept 2026 (misma tarde): el copy original ("¿Eres CPA,
          contador, o influencer?") sonaba a requisito de identidad y
          dejaba fuera a cualquiera que quisiera promocionar activamente
          sin encajar en esas tres categorías — los Términos del programa
          ya decían "cualquier persona en Puerto Rico", el copy público
          simplemente no lo reflejaba. Ahora es "Embajador o Afiliado":
          abre la puerta a cualquiera, mencionando CPA/contador/influencer
          como ejemplos en vez de como filtro. El programa interno
          (Dashboard, Términos, nombres de tabla/código) sigue llamándose
          "Programa de Socios" — este es solo el gancho público.
          Copy sin promesa de comisión en dólares (pedido de Joel, 3 oct
          2026) — el programa de comisión para embajador/CPA/influencer
          está pausado mientras lanza el equipo de ventas (ver
          app/socios/page.tsx y app/api/stripe/webhook/route.ts para el
          mismo cambio).
          Sección DESACTIVADA primero (mismo día, misma conversación) —
          Joel: "no tiene sentido tenerlo ahí si no le vamos a pagar
          comisión" — y luego, un mensaje después, pidió cambiarla por
          Vendedores en vez de dejarla apagada ("coño lo hubiesemos
          cambiado por vendedores en lugar de embajadores"): tiene sentido
          porque a los vendedores SÍ se les paga comisión real y activa
          (70/30 mensual, 20% único anual — ver webhook
          procesarComisionVendedor), así que el hueco en la landing ahora
          lo llena ese CTA en vez de quedar vacío. El bloque original de
          embajadores (comentado arriba) sigue disponible en el historial
          de git si Joel quiere reactivarlo más adelante en vez de este.
          Orden con la calculadora (ver LandingCalculadoraDeduccion justo
          debajo de este bloque): originalmente la calculadora iba ANTES de
          Vendedores; Joel pidió invertirlo el mismo día ("me gustaria que
          tuviera si tab arriba luego de Vendedores y asi mismo abajo
          primero Vendedores y luego Calculadora") — ahora Vendedores va
          primero y la Calculadora después, igual que en el nav de arriba.
          CTA cambiado de mailto a Link a /socios (mismo día, Joel: "se
          puede hacer para que el participante aplique en victorcfo.com")
          — usa el formulario público ya existente (app/socios/page.tsx →
          POST /api/socios), que entra siempre en estado='pendiente'.
          /api/socios/route.ts solo acepta tipo cpa/influencer/otro —
          "vendedor" NO es auto-seleccionable a propósito (es una relación
          de comisión, Joel la aprueba y reclasifica a mano desde el
          Dashboard de Operaciones, igual que con embajadores — ver
          app/api/socios/[id]/route.ts). No se tocó ese guardrail. */}
      <div id="vendedores" className={styles.sociosBanner}>
        <div className={styles.sociosBadge}>// vendedores</div>
        <h3>¿Quieres vender VICTOR CFO y ganar comisión real?</h3>
        <p>
          Buscamos vendedores en Puerto Rico para llevar VICTOR CFO directo a dueños de negocio.
          Ganas comisión real por cada cliente que cierres — sin límite, mientras más cierres, más ganas.
        </p>
        <Link href="/socios" className={styles.sociosBtn}>
          Quiero ser Vendedor →
        </Link>
      </div>

      <LandingCalculadoraDeduccion />

      <div className={styles.ctaFinal}>
        <div className={styles.sectionLabel} style={{ textAlign: "center" }}>
          // la pregunta que importa
        </div>
        <h2>
          ¿Cuánto te está costando <em>no tenerlo</em>?
        </h2>
        <p>Sin compromisos largos. Cancela cuando quieras. Solo conecta tu banco y deja que VICTOR haga el trabajo.</p>
        <Link href="/registro" className={styles.btnPrimary} style={{ fontSize: "1rem", padding: "0.9rem 2.25rem" }}>
          Comienza ahora →
        </Link>
      </div>

      <a href="#" className={styles.backTop} title="Inicio">
        ↑
      </a>

      <LandingVictorBubble />

      <footer className={styles.footer}>
        <div className={styles.footerLogo}>VICTOR — Tu CFO Virtual</div>
        <div className={styles.footerSub}>by West Capital Ventures LLC · victorcfo.com</div>
        <div className={styles.footerSub}>Puerto Rico · LATAM · España</div>
        <div className={styles.footerSub} style={{ marginTop: "0.5rem" }}>
          <Link href="/seguridad" style={{ color: "inherit" }}>Seguridad y privacidad</Link>
          {" · "}
          <Link href="/privacidad" style={{ color: "inherit" }}>Política de Privacidad</Link>
          {" · "}
          <Link href="/terminos" style={{ color: "inherit" }}>Términos de Servicio</Link>
        </div>
      </footer>
    </div>
  );
}
