// Recordatorio de seguimiento para vendedores (30 nov 2026, pedido de Joel).
// Ritmo del entrenamiento "Seguimiento": a los 2, 7, 14 y 30 días del primer
// contacto; después, cada 30 días mientras siga abierto. Un contacto cuenta
// para el escalón cuya fecha ya pasó, así que el próximo seguimiento es la
// primera fecha del ritmo que cae DESPUÉS del último contacto.

export const RITMO_SEGUIMIENTO_DIAS = [2, 7, 14, 30] as const;
const DIA = 86400000;

// Estados que ya no necesitan seguimiento.
export function cerradoParaSeguimiento(estado: string | null | undefined): boolean {
  return estado === "rechazo";
}

export function proximoSeguimiento(creadoEn: string, ultimoContactoEn: string | null | undefined): Date {
  const creado = new Date(creadoEn).getTime();
  const ultimo = ultimoContactoEn ? new Date(ultimoContactoEn).getTime() : creado;
  for (const d of RITMO_SEGUIMIENTO_DIAS) {
    const fecha = creado + d * DIA;
    if (fecha > ultimo) return new Date(fecha);
  }
  return new Date(ultimo + 30 * DIA);
}

export function datosSeguimiento(creadoEn: string, ultimoContactoEn: string | null | undefined, ahora: number = Date.now()) {
  const ultimo = ultimoContactoEn ?? creadoEn;
  const proximo = proximoSeguimiento(creadoEn, ultimo);
  return {
    ultimoContactoEn: ultimo,
    proximoSeguimiento: proximo.toISOString(),
    diasSinContacto: Math.max(0, Math.floor((ahora - new Date(ultimo).getTime()) / DIA)),
    toca: proximo.getTime() <= ahora,
  };
}
