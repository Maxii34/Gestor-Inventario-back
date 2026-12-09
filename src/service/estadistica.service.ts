import { prisma } from "../config/prisma";
import { ventaRepository } from "../repositores/venta.repository";
import { usuarioRepository } from "../repositores/usuario.repository";
import { BadRequestError } from "../utils/errors";
import {
  diferenciaEnDias,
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
  unidadesVendidas: number;
  ganancia: number;
  anuladas: { cantidad: number; total: number };
  ultimaVenta: Date | null;
}

interface FilaVendedorDetalle {
  vendedorId: number | null;
  unidadesVendidas: unknown;
  ganancia: unknown;
}

const redondear2 = (valor: number) =>
  Math.round((valor + Number.EPSILON) * 100) / 100;

const aNumero = (valor: unknown): number =>
  valor === null || valor === undefined ? 0 : Number(valor);

const aISO = (valor: unknown): string | null => {
  if (valor === null || valor === undefined) return null;
  const fecha = valor instanceof Date ? valor : new Date(valor as string);
  return Number.isNaN(fecha.getTime()) ? null : fecha.toISOString();
};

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

export const calcularPorcentaje = (parte: number, total: number): number =>
  total > 0 ? redondear2((parte / total) * 100) : 0;

interface FilaCategoria {
  categoriaId: unknown;
  nombre: string;
  ventas: unknown;
  unidades: unknown;
  ganancia: unknown;
}

const consultarPorCategoria = async (
  comercioId: number,
  desde: Date,
  hasta: Date
) => {
  const filas = await prisma.$queryRaw<FilaCategoria[]>(Prisma.sql`
    SELECT
      c."id" AS "categoriaId",
      c."nombre" AS nombre,
      COALESCE(SUM(d."subtotal"), 0) AS ventas,
      COALESCE(SUM(d."cantidad"), 0) AS unidades,
      COALESCE(SUM(
        CASE WHEN d."costoUnitario" IS NOT NULL
             THEN d."subtotal" - d."costoUnitario" * d."cantidad"
             ELSE 0 END
      ), 0) AS ganancia
    FROM "Venta" v
    JOIN "DetalleVenta" d
      ON d."ventaId" = v."id" AND d."comercioId" = v."comercioId"
    JOIN "Producto" p
      ON p."id" = d."productoId" AND p."comercioId" = d."comercioId"
    JOIN "Categoria" c
      ON c."id" = p."categoriaId" AND c."comercioId" = p."comercioId"
    WHERE ${rangoSql(comercioId, desde, hasta)}
    GROUP BY c."id", c."nombre"
    ORDER BY ventas DESC
  `);

  const total = filas.reduce(
    (acumulado, fila) => acumulado + aNumero(fila.ventas),
    0
  );

  return filas.slice(0, 20).map((fila) => {
    const ventas = redondear2(aNumero(fila.ventas));
    return {
      categoriaId: aNumero(fila.categoriaId),
      nombre: fila.nombre,
      ventas,
      unidades: aNumero(fila.unidades),
      ganancia: redondear2(aNumero(fila.ganancia)),
      porcentaje: calcularPorcentaje(ventas, redondear2(total)),
    };
  });
};

export interface FilaMetodoPago {
  metodoPago: MetodoPago;
  cantidadVentas: unknown;
  ventas: unknown;
}

const METODOS_PAGO: MetodoPago[] = [
  MetodoPago.EFECTIVO,
  MetodoPago.TRANSFERENCIA,
  MetodoPago.TARJETA,
];

export const completarMetodosPago = (filas: FilaMetodoPago[]) => {
  const total = filas.reduce(
    (acumulado, fila) => acumulado + aNumero(fila.ventas),
    0
  );
  const porMetodo = new Map(filas.map((fila) => [fila.metodoPago, fila]));

  return METODOS_PAGO.map((metodoPago) => {
    const fila = porMetodo.get(metodoPago);
    const ventas = redondear2(aNumero(fila?.ventas));
    return {
      metodoPago,
      cantidadVentas: aNumero(fila?.cantidadVentas),
      ventas,
      porcentaje: calcularPorcentaje(ventas, redondear2(total)),
    };
  });
};

const consultarPorMetodoPago = async (
  comercioId: number,
  desde: Date,
  hasta: Date
) => {
  const filas = await prisma.$queryRaw<FilaMetodoPago[]>(Prisma.sql`
    SELECT
      v."metodoPago" AS "metodoPago",
      COUNT(v."id") AS "cantidadVentas",
      COALESCE(SUM(v."total"), 0) AS ventas
    FROM "Venta" v
    WHERE ${rangoSql(comercioId, desde, hasta)}
    GROUP BY v."metodoPago"
  `);

  return completarMetodosPago(filas);
};

export interface FilaActividad {
  valor: unknown;
  cantidadVentas: unknown;
  ventas: unknown;
}

const NOMBRES_DIA = [
  "Lunes",
  "Martes",
  "Miércoles",
  "Jueves",
  "Viernes",
  "Sábado",
  "Domingo",
];

export const completarPorDiaSemana = (filas: FilaActividad[]) => {
  const porDia = new Map(filas.map((fila) => [aNumero(fila.valor), fila]));

  return NOMBRES_DIA.map((nombre, indice) => {
    const fila = porDia.get(indice + 1);
    return {
      dia: indice + 1,
      nombre,
      cantidadVentas: aNumero(fila?.cantidadVentas),
      ventas: redondear2(aNumero(fila?.ventas)),
    };
  });
};

export const completarPorHora = (filas: FilaActividad[]) => {
  const porHora = new Map(filas.map((fila) => [aNumero(fila.valor), fila]));

  return Array.from({ length: 24 }, (_, hora) => {
    const fila = porHora.get(hora);
    return {
      hora,
      cantidadVentas: aNumero(fila?.cantidadVentas),
      ventas: redondear2(aNumero(fila?.ventas)),
    };
  });
};

const consultarActividad = async (
  comercioId: number,
  desde: Date,
  hasta: Date,
  agrupacion: "dow" | "hour"
) => {
  const unidad = agrupacion === "dow" ? "isodow" : "hour";

  return prisma.$queryRaw<FilaActividad[]>(Prisma.sql`
    SELECT
      date_part(
        ${unidad}::text,
        (v."fecha" AT TIME ZONE 'UTC') AT TIME ZONE 'America/Argentina/Buenos_Aires'
      )::int AS valor,
      COUNT(v."id") AS "cantidadVentas",
      COALESCE(SUM(v."total"), 0) AS ventas
    FROM "Venta" v
    WHERE ${rangoSql(comercioId, desde, hasta)}
    GROUP BY 1
  `);
};

type OrdenProductos = "mas_vendidos" | "mayor_facturacion" | "menos_vendidos";

interface FilaProductoRanking {
  productoId: unknown;
  nombre: string;
  categoria: string;
  unidades: unknown;
  ventas: unknown;
  ganancia: unknown;
  stock: unknown;
}

const filtroProductosSql = (orden: OrdenProductos) =>
  orden === "menos_vendidos"
    ? Prisma.sql`AND p."activo" = true AND p."stock" > 0`
    : Prisma.sql`AND s."unidades" IS NOT NULL`;

const ventasPorProductoSql = (comercioId: number, desde: Date, hasta: Date) =>
  Prisma.sql`(
    SELECT
      d."productoId" AS "productoId",
      SUM(d."cantidad") AS unidades,
      SUM(d."subtotal") AS ventas,
      SUM(CASE WHEN d."costoUnitario" IS NOT NULL
               THEN d."subtotal" - d."costoUnitario" * d."cantidad"
               ELSE 0 END) AS ganancia
    FROM "DetalleVenta" d
    JOIN "Venta" v
      ON v."id" = d."ventaId" AND v."comercioId" = d."comercioId"
    WHERE ${rangoSql(comercioId, desde, hasta)}
    GROUP BY d."productoId"
  ) s`;

const consultarProductos = async (
  comercioId: number,
  desde: Date,
  hasta: Date,
  orden: OrdenProductos,
  page: number,
  limit: number
) => {
  const ordenSql =
    orden === "mas_vendidos"
      ? Prisma.sql`unidades DESC, ventas DESC, p."nombre" ASC, p."id" ASC`
      : orden === "mayor_facturacion"
        ? Prisma.sql`ventas DESC, unidades DESC, p."nombre" ASC, p."id" ASC`
        : Prisma.sql`unidades ASC, p."nombre" ASC, p."id" ASC`;

  const filtroSql = filtroProductosSql(orden);
  const offset = (page - 1) * limit;

  const [filas, totales] = await Promise.all([
    prisma.$queryRaw<FilaProductoRanking[]>(Prisma.sql`
      SELECT
        p."id" AS "productoId",
        p."nombre" AS nombre,
        c."nombre" AS categoria,
        COALESCE(s."unidades", 0) AS unidades,
        COALESCE(s."ventas", 0) AS ventas,
        COALESCE(s."ganancia", 0) AS ganancia,
        p."stock" AS stock
      FROM "Producto" p
      JOIN "Categoria" c
        ON c."id" = p."categoriaId" AND c."comercioId" = p."comercioId"
      LEFT JOIN ${ventasPorProductoSql(comercioId, desde, hasta)}
        ON s."productoId" = p."id"
      WHERE p."comercioId" = ${comercioId}
        ${filtroSql}
      ORDER BY ${ordenSql}
      LIMIT ${limit} OFFSET ${offset}
    `),
    prisma.$queryRaw<{ total: unknown }[]>(Prisma.sql`
      SELECT COUNT(*) AS total
      FROM "Producto" p
      JOIN "Categoria" c
        ON c."id" = p."categoriaId" AND c."comercioId" = p."comercioId"
      LEFT JOIN ${ventasPorProductoSql(comercioId, desde, hasta)}
        ON s."productoId" = p."id"
      WHERE p."comercioId" = ${comercioId}
        ${filtroSql}
    `),
  ]);

  const total = aNumero(totales[0]?.total);

  return {
    data: filas.map((fila) => ({
      productoId: aNumero(fila.productoId),
      nombre: fila.nombre,
      categoria: fila.categoria,
      unidades: aNumero(fila.unidades),
      ventas: redondear2(aNumero(fila.ventas)),
      ganancia: redondear2(aNumero(fila.ganancia)),
      stock: aNumero(fila.stock),
    })),
    meta: { total, page, limit, totalPaginas: Math.ceil(total / limit) },
  };
};

interface FilaSinMovimiento {
  productoId: unknown;
  nombre: string;
  stock: unknown;
  precioCompra: unknown;
  ultimaVenta: unknown;
}

interface FilaResumenSinMovimiento {
  totalProductos: unknown;
  valorTotalStock: unknown;
}

const ultimaVentaPorProductoSql = (comercioId: number, ahora: Date) =>
  Prisma.sql`(
    SELECT d."productoId" AS "productoId", MAX(v."fecha") AS "ultimaVenta"
    FROM "DetalleVenta" d
    JOIN "Venta" v
      ON v."id" = d."ventaId" AND v."comercioId" = d."comercioId"
    WHERE d."comercioId" = ${comercioId}
      AND v."estado" = ${EstadoVenta.COMPLETADA}::"EstadoVenta"
      AND v."fecha" <= ${timestampUTC(ahora)}::timestamp
    GROUP BY d."productoId"
  ) u`;

const whereSinMovimientoSql = (comercioId: number, corte: Date) =>
  Prisma.sql`p."comercioId" = ${comercioId}
      AND p."activo" = true
      AND p."stock" > 0
      AND p."fechaCreacion" < ${timestampUTC(corte)}::timestamp
      AND (u."ultimaVenta" IS NULL
           OR u."ultimaVenta" < ${timestampUTC(corte)}::timestamp)`;

const consultarSinMovimiento = async (
  comercioId: number,
  dias: number,
  page: number,
  limit: number,
  ahora: Date = new Date()
) => {
  const hoyISO = hoyArgentina(ahora);
  const corte = inicioDeDiaArgentina(sumarDias(hoyISO, -dias));
  const offset = (page - 1) * limit;

  const [filas, totales] = await Promise.all([
    prisma.$queryRaw<FilaSinMovimiento[]>(Prisma.sql`
      SELECT
        p."id" AS "productoId",
        p."nombre" AS nombre,
        p."stock" AS stock,
        p."precioCompra" AS "precioCompra",
        u."ultimaVenta" AS "ultimaVenta"
      FROM "Producto" p
      LEFT JOIN ${ultimaVentaPorProductoSql(comercioId, ahora)}
        ON u."productoId" = p."id"
      WHERE ${whereSinMovimientoSql(comercioId, corte)}
      ORDER BY (p."stock" * p."precioCompra") DESC, p."id" ASC
      LIMIT ${limit} OFFSET ${offset}
    `),
    prisma.$queryRaw<FilaResumenSinMovimiento[]>(Prisma.sql`
      SELECT
        COUNT(*) AS "totalProductos",
        COALESCE(SUM(p."stock" * p."precioCompra"), 0) AS "valorTotalStock"
      FROM "Producto" p
      LEFT JOIN ${ultimaVentaPorProductoSql(comercioId, ahora)}
        ON u."productoId" = p."id"
      WHERE ${whereSinMovimientoSql(comercioId, corte)}
    `),
  ]);

  const total = aNumero(totales[0]?.totalProductos);

  return {
    data: filas.map((fila) => {
      const stock = aNumero(fila.stock);
      const precioCompra = aNumero(fila.precioCompra);
      const ultimaVenta = aISO(fila.ultimaVenta);

      return {
        productoId: aNumero(fila.productoId),
        nombre: fila.nombre,
        stock,
        valorStock: redondear2(stock * precioCompra),
        ultimaVenta,
        diasSinVenta: ultimaVenta
          ? diferenciaEnDias(hoyArgentina(new Date(ultimaVenta)), hoyISO)
          : null,
      };
    }),
    meta: { total, page, limit, totalPaginas: Math.ceil(total / limit) },
    resumen: {
      totalProductos: total,
      valorTotalStock: redondear2(aNumero(totales[0]?.valorTotalStock)),
    },
  };
};

interface FilaResumenInventario {
  totalProductos: unknown;
  normales: unknown;
  bajos: unknown;
  sinStock: unknown;
  valorCosto: unknown;
  valorVenta: unknown;
}

interface FilaMayorStock {
  productoId: unknown;
  nombre: string;
  stock: unknown;
  valorCosto: unknown;
}

const consultarInventario = async (comercioId: number) => {
  const [resumen] = await prisma.$queryRaw<FilaResumenInventario[]>(Prisma.sql`
    SELECT
      COUNT(*) AS "totalProductos",
      COUNT(*) FILTER (
        WHERE p."stock" > 0 AND p."stock" > p."stockMinimo"
      ) AS normales,
      COUNT(*) FILTER (
        WHERE p."stock" > 0 AND p."stock" <= p."stockMinimo"
      ) AS bajos,
      COUNT(*) FILTER (WHERE p."stock" <= 0) AS "sinStock",
      COALESCE(SUM(CASE WHEN p."stock" > 0
                        THEN p."stock" * p."precioCompra"
                        ELSE 0 END), 0) AS "valorCosto",
      COALESCE(SUM(CASE WHEN p."stock" > 0
                        THEN p."stock" * p."precioVenta"
                        ELSE 0 END), 0) AS "valorVenta"
    FROM "Producto" p
    WHERE p."comercioId" = ${comercioId} AND p."activo" = true
  `);

  const mayorStock = await prisma.$queryRaw<FilaMayorStock[]>(Prisma.sql`
    SELECT
      p."id" AS "productoId",
      p."nombre" AS nombre,
      p."stock" AS stock,
      p."stock" * p."precioCompra" AS "valorCosto"
    FROM "Producto" p
    WHERE p."comercioId" = ${comercioId}
      AND p."activo" = true
      AND p."stock" > 0
    ORDER BY "valorCosto" DESC
    LIMIT 10
  `);

  const valorCosto = aNumero(resumen?.valorCosto);
  const valorVenta = aNumero(resumen?.valorVenta);

  return {
    totalProductos: aNumero(resumen?.totalProductos),
    normales: aNumero(resumen?.normales),
    bajos: aNumero(resumen?.bajos),
    sinStock: aNumero(resumen?.sinStock),
    valorCosto: redondear2(valorCosto),
    valorVenta: redondear2(valorVenta),
    margenPotencial: redondear2(valorVenta - valorCosto),
    mayorStock: mayorStock.map((fila) => ({
      productoId: aNumero(fila.productoId),
      nombre: fila.nombre,
      stock: aNumero(fila.stock),
      valorCosto: redondear2(aNumero(fila.valorCosto)),
    })),
  };
};

type OrdenInventarioProductos =
  | "mayor_valor"
  | "mayor_stock"
  | "stock_bajo"
  | "sin_stock";

interface FilaInventarioProducto {
  productoId: unknown;
  nombre: string;
  categoria: string;
  stock: unknown;
  stockMinimo: unknown;
  valorCosto: unknown;
  valorVenta: unknown;
}

const filtroInventarioProductoSql = (orden: OrdenInventarioProductos) => {
  if (orden === "stock_bajo") {
    return Prisma.sql`AND p."stock" > 0 AND p."stock" <= p."stockMinimo"`;
  }
  if (orden === "sin_stock") {
    return Prisma.sql`AND p."stock" <= 0`;
  }
  return Prisma.sql`AND p."stock" > 0`;
};

const ordenInventarioProductoSql = (orden: OrdenInventarioProductos) =>
  orden === "mayor_valor"
    ? Prisma.sql`(p."stock" * p."precioCompra") DESC, p."id" ASC`
    : orden === "mayor_stock"
      ? Prisma.sql`p."stock" DESC, p."id" ASC`
      : Prisma.sql`p."stock" ASC, p."id" ASC`;

const consultarInventarioProductos = async (
  comercioId: number,
  orden: OrdenInventarioProductos,
  page: number,
  limit: number
) => {
  const offset = (page - 1) * limit;
  const filtroSql = filtroInventarioProductoSql(orden);
  const whereSql = Prisma.sql`p."comercioId" = ${comercioId}
      AND p."activo" = true
      ${filtroSql}`;

  const [filas, totales] = await Promise.all([
    prisma.$queryRaw<FilaInventarioProducto[]>(Prisma.sql`
      SELECT
        p."id" AS "productoId",
        p."nombre" AS nombre,
        c."nombre" AS categoria,
        p."stock" AS stock,
        p."stockMinimo" AS "stockMinimo",
        p."stock" * p."precioCompra" AS "valorCosto",
        p."stock" * p."precioVenta" AS "valorVenta"
      FROM "Producto" p
      JOIN "Categoria" c
        ON c."id" = p."categoriaId" AND c."comercioId" = p."comercioId"
      WHERE ${whereSql}
      ORDER BY ${ordenInventarioProductoSql(orden)}
      LIMIT ${limit} OFFSET ${offset}
    `),
    prisma.$queryRaw<{ total: unknown }[]>(Prisma.sql`
      SELECT COUNT(*) AS total
      FROM "Producto" p
      JOIN "Categoria" c
        ON c."id" = p."categoriaId" AND c."comercioId" = p."comercioId"
      WHERE ${whereSql}
    `),
  ]);

  const total = aNumero(totales[0]?.total);

  return {
    data: filas.map((fila) => ({
      productoId: aNumero(fila.productoId),
      nombre: fila.nombre,
      categoria: fila.categoria,
      stock: aNumero(fila.stock),
      stockMinimo: aNumero(fila.stockMinimo),
      valorCosto: redondear2(aNumero(fila.valorCosto)),
      valorVenta: redondear2(aNumero(fila.valorVenta)),
    })),
    meta: { total, page, limit, totalPaginas: Math.ceil(total / limit) },
  };
};

interface FilaMisVentas {
  cantidadVentas: unknown;
  totalVendido: unknown;
  unidadesVendidas: unknown;
  ultimaVenta: unknown;
}

const consultarMisVentas = async (
  comercioId: number,
  usuarioId: number,
  desde: Date,
  hasta: Date
) => {
  const [fila] = await prisma.$queryRaw<FilaMisVentas[]>(Prisma.sql`
    SELECT
      COUNT(v."id") AS "cantidadVentas",
      COALESCE(SUM(v."total"), 0) AS "totalVendido",
      COALESCE(SUM(d."unidades"), 0) AS "unidadesVendidas",
      MAX(v."fecha") AS "ultimaVenta"
    FROM "Venta" v
    LEFT JOIN (
      SELECT "ventaId", SUM("cantidad") AS unidades
      FROM "DetalleVenta"
      WHERE "comercioId" = ${comercioId}
      GROUP BY "ventaId"
    ) d ON d."ventaId" = v."id"
    WHERE ${rangoSql(comercioId, desde, hasta)}
      AND v."vendedorId" = ${usuarioId}
  `);

  const cantidadVentas = aNumero(fila?.cantidadVentas);
  const totalVendido = aNumero(fila?.totalVendido);

  return {
    cantidadVentas,
    totalVendido: redondear2(totalVendido),
    ticketPromedio:
      cantidadVentas > 0 ? redondear2(totalVendido / cantidadVentas) : 0,
    unidadesVendidas: aNumero(fila?.unidadesVendidas),
    ultimaVenta: aISO(fila?.ultimaVenta),
  };
};

const detallePorVendedorSql = (comercioId: number, desde: Date, hasta: Date) =>
  Prisma.sql`
    SELECT
      v."vendedorId" AS "vendedorId",
      SUM(d."cantidad") AS "unidadesVendidas",
      SUM(CASE WHEN d."costoUnitario" IS NOT NULL
               THEN d."subtotal" - d."costoUnitario" * d."cantidad"
               ELSE 0 END) AS ganancia
    FROM "DetalleVenta" d
    JOIN "Venta" v
      ON v."id" = d."ventaId" AND v."comercioId" = d."comercioId"
    WHERE ${rangoSql(comercioId, desde, hasta)}
    GROUP BY v."vendedorId"
  `;

const filaVacia = (vendedor: VendedorResumen | null): AcumuladoVendedor => ({
  vendedor,
  cantidadVentas: 0,
  totalVendido: 0,
  unidadesVendidas: 0,
  ganancia: 0,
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

  getPorCategoria: async (comercioId: number, periodo: PeriodoResuelto) =>
    consultarPorCategoria(comercioId, periodo.desde, periodo.hasta),

  getPorMetodoPago: async (comercioId: number, periodo: PeriodoResuelto) =>
    consultarPorMetodoPago(comercioId, periodo.desde, periodo.hasta),

  getActividad: async (comercioId: number, periodo: PeriodoResuelto) => {
    const [dias, horas] = await Promise.all([
      consultarActividad(comercioId, periodo.desde, periodo.hasta, "dow"),
      consultarActividad(comercioId, periodo.desde, periodo.hasta, "hour"),
    ]);

    return {
      porDiaSemana: completarPorDiaSemana(dias),
      porHora: completarPorHora(horas),
    };
  },

  getVendedores: async (
    comercioId: number,
    { desde, hasta }: RangoFechasQuery = {}
  ) => {
    const desdeFinal = desde ?? primerDiaDelMesArgentina();
    const hastaFinal = hasta ?? hoyArgentina();

    const [grupos, usuarios, detalles] = await Promise.all([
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
      prisma.$queryRaw<FilaVendedorDetalle[]>(
        detallePorVendedorSql(
          comercioId,
          inicioDeDiaArgentina(desdeFinal),
          finDeDiaArgentina(hastaFinal)
        )
      ),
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

    for (const detalle of detalles) {
      let fila = acumulados.get(detalle.vendedorId);
      if (!fila) {
        if (detalle.vendedorId !== null) continue;
        fila = filaVacia(null);
        acumulados.set(null, fila);
      }

      fila.unidadesVendidas += aNumero(detalle.unidadesVendidas);
      fila.ganancia += aNumero(detalle.ganancia);
    }

    const filas = Array.from(acumulados.values())
      .map((fila) => ({
        vendedor: fila.vendedor,
        cantidadVentas: fila.cantidadVentas,
        totalVendido: redondear2(fila.totalVendido),
        unidadesVendidas: fila.unidadesVendidas,
        ganancia: redondear2(fila.ganancia),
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
        unidadesVendidas: acumulado.unidadesVendidas + fila.unidadesVendidas,
        ganancia: acumulado.ganancia + fila.ganancia,
        anuladas: {
          cantidad: acumulado.anuladas.cantidad + fila.anuladas.cantidad,
          total: acumulado.anuladas.total + fila.anuladas.total,
        },
      }),
      {
        cantidadVentas: 0,
        totalVendido: 0,
        unidadesVendidas: 0,
        ganancia: 0,
        anuladas: { cantidad: 0, total: 0 },
      }
    );

    return {
      desde: desdeFinal,
      hasta: hastaFinal,
      filas,
      totales: {
        cantidadVentas: suma.cantidadVentas,
        totalVendido: redondear2(suma.totalVendido),
        unidadesVendidas: suma.unidadesVendidas,
        ganancia: redondear2(suma.ganancia),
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

  getProductos: async (
    comercioId: number,
    periodo: PeriodoResuelto,
    opciones: { orden: OrdenProductos; page: number; limit: number }
  ) =>
    consultarProductos(
      comercioId,
      periodo.desde,
      periodo.hasta,
      opciones.orden,
      opciones.page,
      opciones.limit
    ),

  getSinMovimiento: async (
    comercioId: number,
    dias: number,
    page: number,
    limit: number
  ) => consultarSinMovimiento(comercioId, dias, page, limit),

  getInventario: async (comercioId: number) => consultarInventario(comercioId),

  getInventarioProductos: async (
    comercioId: number,
    orden: OrdenInventarioProductos,
    page: number,
    limit: number
  ) => consultarInventarioProductos(comercioId, orden, page, limit),

  getMisVentas: async (
    comercioId: number,
    usuarioId: number,
    periodo: PeriodoResuelto
  ) =>
    consultarMisVentas(
      comercioId,
      usuarioId,
      periodo.desde,
      periodo.hasta
    ),
};
