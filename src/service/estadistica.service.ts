import { prisma } from "../config/prisma";
import { ventaRepository } from "../repositores/venta.repository";
import { usuarioRepository } from "../repositores/usuario.repository";
import { BadRequestError } from "../utils/errors";
import {
  esFechaISOValida,
  finDeDiaArgentina,
  hoyArgentina,
  inicioDeDiaArgentina,
  primerDiaDelMesArgentina,
  sumarDias,
  sumarMeses,
} from "../utils/fechas";
import {
  variacionPorcentual,
  type PeriodoResuelto,
} from "../utils/periodos";
import {
  EstadoVenta,
  MetodoPago,
  Prisma,
  RolUsuario,
} from "../generated/prisma/client";

export interface RecaudacionQuery {
  desde: string;
  hasta: string;
}

export interface RangoFechasQuery {
  desde?: string;
  hasta?: string;
}

interface VendedorResumen {
  id: number;
  nombre: string;
  rol: RolUsuario;
  activo: boolean;
}

interface AcumuladoVendedor {
  vendedor: VendedorResumen | null;
  cantidadVentas: number;
  totalVendido: number;
  anuladas: { cantidad: number; total: number };
  ultimaVenta: Date | null;
}

const redondear2 = (valor: number) =>
  Math.round((valor + Number.EPSILON) * 100) / 100;

const aNumero = (valor: unknown): number =>
  valor === null || valor === undefined ? 0 : Number(valor);

// La columna "fecha" es timestamp sin zona con el instante en UTC. Para comparar
// contra un rango paramétrico se envía el instante UTC como texto sin ambigüedad.
const timestampUTC = (fecha: Date): string =>
  fecha.toISOString().replace("T", " ").slice(0, 23);

const rangoSql = (comercioId: number, desde: Date, hasta: Date) =>
  Prisma.sql`v."comercioId" = ${comercioId}
    AND v."estado" = ${EstadoVenta.COMPLETADA}::"EstadoVenta"
    AND v."fecha" >= ${timestampUTC(desde)}::timestamp
    AND v."fecha" <= ${timestampUTC(hasta)}::timestamp`;

// Agregado por venta para no duplicar el total de la venta al unir detalles.
const detallePorVentaSql = (comercioId: number) =>
  Prisma.sql`(
    SELECT "ventaId",
           SUM("cantidad") AS unidades,
           SUM(CASE WHEN "costoUnitario" IS NOT NULL
                    THEN "subtotal" - "costoUnitario" * "cantidad"
                    ELSE 0 END) AS ganancia,
           SUM(CASE WHEN "costoUnitario" IS NOT NULL THEN "cantidad" ELSE 0 END)
             AS "unidadesConCosto"
    FROM "DetalleVenta"
    WHERE "comercioId" = ${comercioId}
    GROUP BY "ventaId"
  )`;

interface FilaResumen {
  ventas: unknown;
  cantidadVentas: unknown;
  unidades: unknown;
  ganancia: unknown;
  unidadesConCosto: unknown;
}

const armarResumen = (fila?: FilaResumen) => {
  const ventas = redondear2(aNumero(fila?.ventas));
  const cantidadVentas = aNumero(fila?.cantidadVentas);
  const unidades = aNumero(fila?.unidades);
  const ganancia = redondear2(aNumero(fila?.ganancia));
  const unidadesConCosto = aNumero(fila?.unidadesConCosto);

  return {
    ventas,
    cantidadVentas,
    unidades,
    ticketPromedio:
      cantidadVentas > 0 ? redondear2(ventas / cantidadVentas) : 0,
    ganancia,
    margenPorcentaje: ventas > 0 ? redondear2((ganancia / ventas) * 100) : 0,
    coberturaCosto:
      unidades > 0 ? redondear2((unidadesConCosto / unidades) * 100) : 0,
  };
};

const consultarResumen = async (
  comercioId: number,
  desde: Date,
  hasta: Date
) => {
  const filas = await prisma.$queryRaw<FilaResumen[]>(Prisma.sql`
    SELECT
      COALESCE(SUM(v."total"), 0) AS ventas,
      COUNT(v."id") AS "cantidadVentas",
      COALESCE(SUM(d."unidades"), 0) AS unidades,
      COALESCE(SUM(d."ganancia"), 0) AS ganancia,
      COALESCE(SUM(d."unidadesConCosto"), 0) AS "unidadesConCosto"
    FROM "Venta" v
    LEFT JOIN ${detallePorVentaSql(comercioId)} d ON d."ventaId" = v."id"
    WHERE ${rangoSql(comercioId, desde, hasta)}
  `);

  return armarResumen(filas[0]);
};

export type GranularidadSerie = "dia" | "semana" | "mes";

export interface PuntoSerie {
  fecha: string;
  ventas: number;
  cantidadVentas: number;
  ganancia: number;
}

interface FilaSerie {
  fecha: string;
  ventas: unknown;
  cantidadVentas: unknown;
  ganancia: unknown;
}

const TRAMO_SQL: Record<GranularidadSerie, string> = {
  dia: "day",
  semana: "week",
  mes: "month",
};

export const granularidadParaDias = (dias: number): GranularidadSerie =>
  dias <= 31 ? "dia" : dias <= 180 ? "semana" : "mes";

// Día ISO: 1 = lunes ... 7 = domingo.
const diaSemanaISO = (fechaISO: string): number => {
  const [anio, mes, dia] = fechaISO.split("-").map(Number);
  return ((new Date(Date.UTC(anio, mes - 1, dia)).getUTCDay() + 6) % 7) + 1;
};

const inicioDeTramo = (
  fechaISO: string,
  granularidad: GranularidadSerie
): string => {
  if (granularidad === "semana") {
    return sumarDias(fechaISO, -(diaSemanaISO(fechaISO) - 1));
  }
  if (granularidad === "mes") {
    return `${fechaISO.slice(0, 7)}-01`;
  }
  return fechaISO;
};

const siguienteTramo = (
  fechaISO: string,
  granularidad: GranularidadSerie
): string => {
  if (granularidad === "semana") {
    return sumarDias(fechaISO, 7);
  }
  if (granularidad === "mes") {
    return sumarMeses(fechaISO, 1);
  }
  return sumarDias(fechaISO, 1);
};

// Calendario argentino de tramos: días, semanas que empiezan lunes o meses.
export const generarTramos = (
  desdeISO: string,
  hastaISO: string,
  granularidad: GranularidadSerie
): string[] => {
  let cursor = inicioDeTramo(desdeISO, granularidad);
  const tramos: string[] = [];

  while (cursor <= hastaISO) {
    tramos.push(cursor);
    cursor = siguienteTramo(cursor, granularidad);
  }

  return tramos;
};

// Rellena con ceros los tramos sin ventas, respetando el orden del calendario.
export const combinarSerie = (
  tramos: string[],
  filas: FilaSerie[]
): PuntoSerie[] => {
  const porFecha = new Map(filas.map((fila) => [fila.fecha, fila]));

  return tramos.map((fecha) => {
    const fila = porFecha.get(fecha);
    return {
      fecha,
      ventas: redondear2(aNumero(fila?.ventas)),
      cantidadVentas: aNumero(fila?.cantidadVentas),
      ganancia: redondear2(aNumero(fila?.ganancia)),
    };
  });
};

const consultarSerie = async (
  comercioId: number,
  desde: Date,
  hasta: Date,
  granularidad: GranularidadSerie
) => {
  const tramo = TRAMO_SQL[granularidad];

  return prisma.$queryRaw<FilaSerie[]>(Prisma.sql`
    SELECT
      to_char(
        date_trunc(
          ${tramo}::text,
          (v."fecha" AT TIME ZONE 'UTC') AT TIME ZONE 'America/Argentina/Buenos_Aires'
        ),
        'YYYY-MM-DD'
      ) AS fecha,
      COALESCE(SUM(v."total"), 0) AS ventas,
      COUNT(v."id") AS "cantidadVentas",
      COALESCE(SUM(d."ganancia"), 0) AS ganancia
    FROM "Venta" v
    LEFT JOIN ${detallePorVentaSql(comercioId)} d ON d."ventaId" = v."id"
    WHERE ${rangoSql(comercioId, desde, hasta)}
    GROUP BY 1
    ORDER BY 1
  `);
};

// Garantiza que el período anterior quede alineado por posición con el actual.
const alinearSerie = (
  serie: PuntoSerie[],
  cantidad: number,
  granularidad: GranularidadSerie
): PuntoSerie[] => {
  const alineada = serie.slice(0, cantidad);
  let cursor = alineada.length
    ? siguienteTramo(alineada[alineada.length - 1].fecha, granularidad)
    : "";

  while (alineada.length < cantidad) {
    alineada.push({
      fecha: cursor,
      ventas: 0,
      cantidadVentas: 0,
      ganancia: 0,
    });
    cursor = siguienteTramo(cursor, granularidad);
  }

  return alineada;
};

const filaVacia = (vendedor: VendedorResumen | null): AcumuladoVendedor => ({
  vendedor,
  cantidadVentas: 0,
  totalVendido: 0,
  anuladas: { cantidad: 0, total: 0 },
  ultimaVenta: null,
});

export const estadisticaService = {
  getRecaudacion: async (comercioId: number, { desde, hasta }: RecaudacionQuery) => {
    if (!esFechaISOValida(desde) || !esFechaISOValida(hasta)) {
      throw new BadRequestError("Las fechas 'desde' y 'hasta' deben ser válidas (formato AAAA-MM-DD)");
    }

    // Los límites son los del día calendario argentino, no los del servidor.
    const fechaDesde = inicioDeDiaArgentina(desde);
    const fechaHasta = finDeDiaArgentina(hasta);

    if (fechaDesde > fechaHasta) {
      throw new BadRequestError("La fecha 'desde' no puede ser posterior a 'hasta'");
    }

    const resultado = await ventaRepository.sumarRecaudacion(comercioId, fechaDesde, fechaHasta);

    return {
      desde,
      hasta,
      totalRecaudado: Number(resultado._sum.total ?? 0),
    };
  },

  getResumen: async (comercioId: number, periodo: PeriodoResuelto) => {
    const [actual, anterior] = await Promise.all([
      consultarResumen(comercioId, periodo.desde, periodo.hasta),
      consultarResumen(
        comercioId,
        periodo.anterior.desde,
        periodo.anterior.hasta
      ),
    ]);

    return {
      periodo: {
        desdeISO: periodo.desdeISO,
        hastaISO: periodo.hastaISO,
        dias: periodo.dias,
      },
      actual,
      anterior,
      variacion: {
        ventas: variacionPorcentual(actual.ventas, anterior.ventas),
        cantidadVentas: variacionPorcentual(
          actual.cantidadVentas,
          anterior.cantidadVentas
        ),
        unidades: variacionPorcentual(actual.unidades, anterior.unidades),
        ticketPromedio: variacionPorcentual(
          actual.ticketPromedio,
          anterior.ticketPromedio
        ),
        ganancia: variacionPorcentual(actual.ganancia, anterior.ganancia),
      },
    };
  },

  getSerie: async (
    comercioId: number,
    periodo: PeriodoResuelto,
    opciones: { granularidad?: GranularidadSerie; comparar: boolean }
  ) => {
    const granularidad =
      opciones.granularidad ?? granularidadParaDias(periodo.dias);

    const [filasActuales, filasAnteriores] = await Promise.all([
      consultarSerie(
        comercioId,
        periodo.desde,
        periodo.hasta,
        granularidad
      ),
      opciones.comparar
        ? consultarSerie(
            comercioId,
            periodo.anterior.desde,
            periodo.anterior.hasta,
            granularidad
          )
        : Promise.resolve([]),
    ]);

    const tramos = generarTramos(
      periodo.desdeISO,
      periodo.hastaISO,
      granularidad
    );
    const puntos = combinarSerie(tramos, filasActuales);

    const resultado: {
      granularidad: GranularidadSerie;
      puntos: PuntoSerie[];
      anterior?: PuntoSerie[];
    } = { granularidad, puntos };

    if (opciones.comparar) {
      const tramosAnteriores = generarTramos(
        periodo.anterior.desdeISO,
        periodo.anterior.hastaISO,
        granularidad
      );
      const puntosAnteriores = combinarSerie(
        tramosAnteriores,
        filasAnteriores
      );
      resultado.anterior = alinearSerie(
        puntosAnteriores,
        puntos.length,
        granularidad
      );
    }

    return resultado;
  },

  getVendedores: async (
    comercioId: number,
    { desde, hasta }: RangoFechasQuery = {}
  ) => {
    const desdeFinal = desde ?? primerDiaDelMesArgentina();
    const hastaFinal = hasta ?? hoyArgentina();

    const [grupos, usuarios] = await Promise.all([
      prisma.venta.groupBy({
        by: ["vendedorId", "estado"],
        where: {
          comercioId,
          estado: { in: [EstadoVenta.COMPLETADA, EstadoVenta.ANULADA] },
          fecha: {
            gte: inicioDeDiaArgentina(desdeFinal),
            lte: finDeDiaArgentina(hastaFinal),
          },
        },
        _count: { _all: true },
        _sum: { total: true },
        _max: { fecha: true },
      }),
      usuarioRepository.findResumenPorComercio(comercioId),
    ]);

    const acumulados = new Map<number | null, AcumuladoVendedor>();
    for (const usuario of usuarios) {
      acumulados.set(usuario.id, filaVacia(usuario));
    }

    for (const grupo of grupos) {
      let fila = acumulados.get(grupo.vendedorId);
      if (!fila) {
        // Solo las ventas sin vendedor generan una fila propia con vendedor null.
        if (grupo.vendedorId !== null) {
          continue;
        }
        fila = filaVacia(null);
        acumulados.set(null, fila);
      }

      const cantidad = grupo._count._all;
      const total = Number(grupo._sum.total ?? 0);

      if (grupo.estado === EstadoVenta.COMPLETADA) {
        fila.cantidadVentas += cantidad;
        fila.totalVendido += total;
      } else {
        fila.anuladas.cantidad += cantidad;
        fila.anuladas.total += total;
      }

      const fecha = grupo._max.fecha;
      if (fecha && (!fila.ultimaVenta || fecha > fila.ultimaVenta)) {
        fila.ultimaVenta = fecha;
      }
    }

    const filas = Array.from(acumulados.values())
      .map((fila) => ({
        vendedor: fila.vendedor,
        cantidadVentas: fila.cantidadVentas,
        totalVendido: redondear2(fila.totalVendido),
        ticketPromedio:
          fila.cantidadVentas > 0
            ? redondear2(fila.totalVendido / fila.cantidadVentas)
            : 0,
        anuladas: {
          cantidad: fila.anuladas.cantidad,
          total: redondear2(fila.anuladas.total),
        },
        ultimaVenta: fila.ultimaVenta ? fila.ultimaVenta.toISOString() : null,
      }))
      .sort((a, b) => b.totalVendido - a.totalVendido);

    const suma = filas.reduce(
      (acumulado, fila) => ({
        cantidadVentas: acumulado.cantidadVentas + fila.cantidadVentas,
        totalVendido: acumulado.totalVendido + fila.totalVendido,
        anuladas: {
          cantidad: acumulado.anuladas.cantidad + fila.anuladas.cantidad,
          total: acumulado.anuladas.total + fila.anuladas.total,
        },
      }),
      { cantidadVentas: 0, totalVendido: 0, anuladas: { cantidad: 0, total: 0 } }
    );

    return {
      desde: desdeFinal,
      hasta: hastaFinal,
      filas,
      totales: {
        cantidadVentas: suma.cantidadVentas,
        totalVendido: redondear2(suma.totalVendido),
        ticketPromedio:
          suma.cantidadVentas > 0
            ? redondear2(suma.totalVendido / suma.cantidadVentas)
            : 0,
        anuladas: {
          cantidad: suma.anuladas.cantidad,
          total: redondear2(suma.anuladas.total),
        },
      },
    };
  },
};
