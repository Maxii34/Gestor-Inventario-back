import { Request, Response } from "express";
import { estadisticaService } from "../service/estadistica.service";
import { BadRequestError } from "../utils/errors";
import { AuthRequest, requireComercio } from "../middlewares/auth.middleware";
import { rangoFechasQuerySchema } from "../validators/venta.validation";
import {
  periodoQuerySchema,
  productosQuerySchema,
  serieQuerySchema,
  sinMovimientoQuerySchema,
  inventarioProductosQuerySchema,
} from "../validators/estadistica.validation";
import { resolverPeriodo } from "../utils/periodos";
import { leerPaginacion } from "../utils/paginacion";

const LIMITE_ESTADISTICAS = 50;

const paginacion = (query: Request["query"]) => {
  const { page, limit } = leerPaginacion(query);
  return { page, limit: Math.min(limit, LIMITE_ESTADISTICAS) };
};

const parsearPeriodo = (query: unknown) => {
  const resultado = periodoQuerySchema.safeParse(query);
  if (!resultado.success) {
    throw new BadRequestError(
      resultado.error.issues[0]?.message ?? "Período de estadísticas inválido"
    );
  }
  return resolverPeriodo(resultado.data);
};

export const estadisticaController = {
  getRecaudacion: async (req: Request, res: Response) => {
    const { desde, hasta } = req.query;

    if (!desde || !hasta || typeof desde !== "string" || typeof hasta !== "string") {
      throw new BadRequestError("Los parámetros 'desde' y 'hasta' son obligatorios");
    }

    const resultado = await estadisticaService.getRecaudacion(requireComercio(req as AuthRequest), { desde, hasta });
    res.status(200).json({ ok: true, mensaje: "Recaudación obtenida correctamente", data: resultado });
  },

  getResumen: async (req: Request, res: Response) => {
    const periodo = parsearPeriodo(req.query);
    const resultado = await estadisticaService.getResumen(
      requireComercio(req as AuthRequest),
      periodo
    );
    res.status(200).json({
      ok: true,
      mensaje: "Resumen de ventas obtenido correctamente",
      data: resultado,
    });
  },

  getSerie: async (req: Request, res: Response) => {
    const query = serieQuerySchema.safeParse(req.query);
    if (!query.success) {
      throw new BadRequestError(
        query.error.issues[0]?.message ?? "Serie de ventas inválida"
      );
    }

    const periodo = resolverPeriodo(query.data);
    const resultado = await estadisticaService.getSerie(
      requireComercio(req as AuthRequest),
      periodo,
      {
        granularidad: query.data.granularidad,
        comparar: query.data.comparar,
      }
    );
    res.status(200).json({
      ok: true,
      mensaje: "Serie de ventas obtenida correctamente",
      data: resultado,
    });
  },

  getPorCategoria: async (req: Request, res: Response) => {
    const periodo = parsearPeriodo(req.query);
    const resultado = await estadisticaService.getPorCategoria(
      requireComercio(req as AuthRequest),
      periodo
    );
    res.status(200).json({
      ok: true,
      mensaje: "Estadísticas por categoría obtenidas correctamente",
      data: resultado,
    });
  },

  getPorMetodoPago: async (req: Request, res: Response) => {
    const periodo = parsearPeriodo(req.query);
    const resultado = await estadisticaService.getPorMetodoPago(
      requireComercio(req as AuthRequest),
      periodo
    );
    res.status(200).json({
      ok: true,
      mensaje: "Estadísticas por método de pago obtenidas correctamente",
      data: resultado,
    });
  },

  getActividad: async (req: Request, res: Response) => {
    const periodo = parsearPeriodo(req.query);
    const resultado = await estadisticaService.getActividad(
      requireComercio(req as AuthRequest),
      periodo
    );
    res.status(200).json({
      ok: true,
      mensaje: "Actividad de ventas obtenida correctamente",
      data: resultado,
    });
  },

  getVendedores: async (req: Request, res: Response) => {
    const rango = rangoFechasQuerySchema.safeParse(req.query);
    if (!rango.success) {
      throw new BadRequestError(
        rango.error.issues[0]?.message ?? "Rango de fechas inválido"
      );
    }

    const resultado = await estadisticaService.getVendedores(
      requireComercio(req as AuthRequest),
      rango.data
    );
    res.status(200).json({
      ok: true,
      mensaje: "Estad��sticas de vendedores obtenidas correctamente",
      data: resultado,
    });
  },

  getProductos: async (req: Request, res: Response) => {
    const query = productosQuerySchema.safeParse(req.query);
    if (!query.success) {
      throw new BadRequestError(
        query.error.issues[0]?.message ?? "Parǭmetros de productos invǭlidos"
      );
    }

    const periodo = resolverPeriodo(query.data);
    const { page, limit: limitPaginado } = paginacion(req.query);
    const limit =
      req.query.limit !== undefined ? limitPaginado : query.data.limite;
    const resultado = await estadisticaService.getProductos(
      requireComercio(req as AuthRequest),
      periodo,
      { orden: query.data.orden, page, limit }
    );
    res.status(200).json({
      ok: true,
      mensaje: "Estad��sticas de productos obtenidas correctamente",
      data: resultado.data,
      meta: resultado.meta,
    });
  },

  getSinMovimiento: async (req: Request, res: Response) => {
    const query = sinMovimientoQuerySchema.safeParse(req.query);
    if (!query.success) {
      throw new BadRequestError(
        query.error.issues[0]?.message ?? "Parǭmetro 'dias' invǭlido"
      );
    }

    const { page, limit } = paginacion(req.query);
    const resultado = await estadisticaService.getSinMovimiento(
      requireComercio(req as AuthRequest),
      query.data.dias,
      page,
      limit
    );
    res.status(200).json({
      ok: true,
      mensaje: "Productos sin movimiento obtenidos correctamente",
      data: resultado.data,
      meta: resultado.meta,
      resumen: resultado.resumen,
    });
  },

  getInventarioProductos: async (req: Request, res: Response) => {
    const query = inventarioProductosQuerySchema.safeParse(req.query);
    if (!query.success) {
      throw new BadRequestError(
        query.error.issues[0]?.message ?? "Parámetro 'orden' inválido"
      );
    }

    const { page, limit } = paginacion(req.query);
    const resultado = await estadisticaService.getInventarioProductos(
      requireComercio(req as AuthRequest),
      query.data.orden,
      page,
      limit
    );
    res.status(200).json({
      ok: true,
      mensaje: "Productos de inventario obtenidos correctamente",
      data: resultado.data,
      meta: resultado.meta,
    });
  },

  getInventario: async (req: Request, res: Response) => {
    const resultado = await estadisticaService.getInventario(
      requireComercio(req as AuthRequest)
    );
    res.status(200).json({
      ok: true,
      mensaje: "Estad��sticas de inventario obtenidas correctamente",
      data: resultado,
    });
  },

  getMisVentas: async (req: Request, res: Response) => {
    const auth = req as AuthRequest;
    const periodo = parsearPeriodo(req.query);
    const resultado = await estadisticaService.getMisVentas(
      requireComercio(auth),
      auth.usuario!.id,
      periodo
    );
    res.status(200).json({
      ok: true,
      mensaje: "Mis ventas obtenidas correctamente",
      data: resultado,
    });
  },
};
