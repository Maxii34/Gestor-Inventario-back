import { Request, Response } from "express";
import { ventaService } from "../service/venta.service";
import { AuthRequest, requireComercio } from "../middlewares/auth.middleware";
import { leerPaginacion } from "../utils/paginacion";
import { BadRequestError, NotFoundError } from "../utils/errors";
import { ventasQuerySchema } from "../validators/venta.validation";
import { mapearRespuestaPorRol } from "../utils/mapearRespuestaPorRol";

export const ventaController = {

  getAll: async (req: Request, res: Response) => {
    const { page, limit } = leerPaginacion(req.query);
    const auth = req as AuthRequest;
    const usuario = auth.usuario;
    const query = { ...req.query };
    if (usuario?.rol === "VENDEDOR") {
      delete query.vendedorId;
    }

    const filtros = ventasQuerySchema.safeParse(query);
    if (!filtros.success) {
      throw new BadRequestError(
        filtros.error.issues[0]?.message ?? "Filtros de ventas inválidos"
      );
    }

    const filtrosAplicados =
      usuario?.rol === "VENDEDOR"
        ? { ...filtros.data, vendedorId: usuario.id }
        : filtros.data;
    const resultado = await ventaService.getAll(
      requireComercio(auth),
      page,
      limit,
      filtrosAplicados
    );
    res.status(200).json({
      ok: true,
      mensaje: "Ventas obtenidas correctamente",
      data: mapearRespuestaPorRol(resultado.data, usuario?.rol),
      meta: resultado.meta,
    });
  },

  getById: async (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const auth = req as AuthRequest;
    const usuario = auth.usuario;
    const venta = await ventaService.getById(id, requireComercio(auth));
    if (usuario?.rol === "VENDEDOR" && venta.vendedorId !== usuario.id) {
      throw new NotFoundError("Venta no encontrada");
    }
    res.status(200).json({
      ok: true,
      mensaje: "Venta obtenida correctamente",
      data: mapearRespuestaPorRol(venta, usuario?.rol),
    });
  },

  // Registra la venta directa y completa al instante. El método de pago solo
  // se guarda; el sistema no procesa pagos.
  // El vendedor queda registrado como autor desde el token (nunca del body).
  create: async (req: Request, res: Response) => {
    const auth = req as AuthRequest;
    const resultado = await ventaService.iniciarVenta(req.body, requireComercio(auth), auth.usuario!.id);
    res.status(201).json({
      ok: true,
      mensaje: "Venta registrada correctamente",
      data: mapearRespuestaPorRol(resultado, auth.usuario?.rol),
    });
  },

  update: async (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const auth = req as AuthRequest;
    const venta = await ventaService.update(id, requireComercio(auth), req.body);
    res.status(200).json({
      ok: true,
      mensaje: "Venta actualizada correctamente",
      data: mapearRespuestaPorRol(venta, auth.usuario?.rol),
    });
  },

  delete: async (req: Request, res: Response) => {
    const id = Number(req.params.id);
    await ventaService.delete(id, requireComercio(req as AuthRequest));
    res.status(200).json({ ok: true, mensaje: "Venta eliminada correctamente", data: null });
  },

  anular: async (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const auth = req as AuthRequest;
    const venta = await ventaService.anular(id, requireComercio(auth), req.body.motivo, auth.usuario!.id);
    res.status(200).json({
      ok: true,
      mensaje: "Venta anulada correctamente",
      data: mapearRespuestaPorRol(venta, auth.usuario?.rol),
    });
  },

};
