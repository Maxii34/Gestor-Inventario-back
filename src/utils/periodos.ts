import {
  diferenciaEnDias,
  finDeDiaArgentina,
  hoyArgentina,
  inicioDeDiaArgentina,
  sumarDias,
  sumarMeses,
} from "./fechas";
import type { PeriodoEstadistica, PeriodoQuery } from "../validators/estadistica.validation";

export interface RangoPeriodo {
  // Instantes UTC que representan el inicio y el fin del día argentino.
  desde: Date;
  hasta: Date;
  desdeISO: string;
  hastaISO: string;
}

export interface PeriodoResuelto extends RangoPeriodo {
  periodo: PeriodoEstadistica;
  // Cantidad de días de calendario argentino incluidos en el rango.
  dias: number;
  // Mismo rango desplazado inmediatamente hacia atrás, para comparar variaciones.
  anterior: RangoPeriodo;
}

const armarRango = (desdeISO: string, hastaISO: string): RangoPeriodo => ({
  desde: inicioDeDiaArgentina(desdeISO),
  hasta: finDeDiaArgentina(hastaISO),
  desdeISO,
  hastaISO,
});

// Reglas de los períodos (todas sobre el calendario argentino):
// - "últimos N días" incluye hoy y los N-1 días anteriores.
// - "mes_actual" va del día 1° del mes actual hasta hoy.
// - "mes_anterior" es el mes calendario completo inmediatamente anterior.
// - "ultimos_3_meses" va desde el día siguiente al mismo día de hace 3 meses
//   (con tope de fin de mes) hasta hoy.
// - "anio_actual" va del 1° de enero del año actual hasta hoy.
// - "personalizado" toma las fechas informadas por el usuario.
// - El período "anterior" tiene la misma cantidad de días y termina el día
//   previo al inicio del período actual.
export function resolverPeriodo(
  query: PeriodoQuery,
  ahora: Date = new Date()
): PeriodoResuelto {
  const hoyISO = hoyArgentina(ahora);

  let desdeISO: string;
  let hastaISO: string;

  switch (query.periodo) {
    case "hoy":
      desdeISO = hoyISO;
      hastaISO = hoyISO;
      break;

    case "ultimos_7_dias":
      desdeISO = sumarDias(hoyISO, -6);
      hastaISO = hoyISO;
      break;

    case "ultimos_30_dias":
      desdeISO = sumarDias(hoyISO, -29);
      hastaISO = hoyISO;
      break;

    case "mes_actual":
      desdeISO = `${hoyISO.slice(0, 7)}-01`;
      hastaISO = hoyISO;
      break;

    case "mes_anterior": {
      const primerDiaMesActual = `${hoyISO.slice(0, 7)}-01`;
      desdeISO = sumarMeses(primerDiaMesActual, -1);
      hastaISO = sumarDias(sumarMeses(desdeISO, 1), -1);
      break;
    }

    case "ultimos_3_meses":
      desdeISO = sumarDias(sumarMeses(hoyISO, -3), 1);
      hastaISO = hoyISO;
      break;

    case "anio_actual":
      desdeISO = `${hoyISO.slice(0, 4)}-01-01`;
      hastaISO = hoyISO;
      break;

    case "personalizado":
      // El validator garantiza que ambas fechas existan y sean válidas.
      desdeISO = query.desde!;
      hastaISO = query.hasta!;
      break;

    default: {
      const periodoInvalido: never = query.periodo;
      throw new Error(`Período no soportado: ${periodoInvalido}`);
    }
  }

  const dias = diferenciaEnDias(desdeISO, hastaISO) + 1;
  const anteriorHastaISO = sumarDias(desdeISO, -1);
  const anteriorDesdeISO = sumarDias(anteriorHastaISO, -(dias - 1));

  return {
    periodo: query.periodo,
    ...armarRango(desdeISO, hastaISO),
    dias,
    anterior: armarRango(anteriorDesdeISO, anteriorHastaISO),
  };
}

// Variación porcentual redondeada a 1 decimal. Sin período anterior (0) no hay
// variación calculable.
export function variacionPorcentual(
  actual: number,
  anterior: number
): number | null {
  if (anterior === 0) {
    return null;
  }

  return Math.round(((actual - anterior) / anterior) * 1000) / 10;
}
