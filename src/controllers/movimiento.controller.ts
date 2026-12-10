import { Request, Response } from "express";
import { movimientoService } from "../service/movimiento.service";
import { AuthRequest, requireComercio } from "../middlewares/auth.middleware";
import { leerPaginacion } from "../utils/paginacion";
import { mapearRespuestaPorRol } from "../utils/mapearRespuestaPorRol";

export const movimientoController = {

  getAll: async (req: Request, res: Response) => {
    const { page, limit } = leerPaginacion(req.query);
    const auth = req as AuthRequest;

    const resultado = await movimientoService.getAll(requireComercio(auth), page, limit);
    res.status(200).json({
      ok: true,
      mensaje: "Movimientos obtenidos correctamente",
      data: mapearRespuestaPorRol(resultado.data, auth.usuario?.rol),
      meta: resultado.meta,
    });
  },

  getById: async (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const auth = req as AuthRequest;
    const movimiento = await movimientoService.getById(id, requireComercio(auth));
    res.status(200).json({
      ok: true,
      mensaje: "Movimiento obtenido correctamente",
      data: mapearRespuestaPorRol(movimiento, auth.usuario?.rol),
    });
  },

  create: async (req: Request, res: Response) => {
    const auth = req as AuthRequest;
    const movimiento = await movimientoService.create(req.body, requireComercio(auth), auth.usuario?.id);
    res.status(201).json({
      ok: true,
      mensaje: "Movimiento creado correctamente",
      data: mapearRespuestaPorRol(movimiento, auth.usuario?.rol),
    });
  },

  update: async (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const auth = req as AuthRequest;
    const movimiento = await movimientoService.update(id, requireComercio(auth), req.body);
    res.status(200).json({
      ok: true,
      mensaje: "Movimiento actualizado correctamente",
      data: mapearRespuestaPorRol(movimiento, auth.usuario?.rol),
    });
  },

  delete: async (req: Request, res: Response) => {
    const id = Number(req.params.id);
    await movimientoService.delete(id, requireComercio(req as AuthRequest));
    res.status(200).json({ ok: true, mensaje: "Movimiento eliminado correctamente", data: null });
  },

};
