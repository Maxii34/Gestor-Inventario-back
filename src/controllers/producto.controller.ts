import { Request, Response } from "express";
import { productoService } from "../service/producto.service";
import { AuthRequest, requireComercio } from "../middlewares/auth.middleware";
import { leerPaginacion } from "../utils/paginacion";
import { BadRequestError } from "../utils/errors";
import { codigoBarrasSchema } from "../validators/producto.validation";
import { mapearRespuestaPorRol } from "../utils/mapearRespuestaPorRol";

export const productoController = {
  getAll: async (req: Request, res: Response) => {
    const { page, limit } = leerPaginacion(req.query);
    const auth = req as AuthRequest;

    const resultado = await productoService.getAll(requireComercio(auth), page, limit);
    res.status(200).json({
      ok: true,
      mensaje: "Productos obtenidos",
      data: mapearRespuestaPorRol(resultado.data, auth.usuario?.rol),
      meta: resultado.meta,
    });
  },

  create: async (req: Request, res: Response) => {
    const auth = req as AuthRequest;
    const productoCreado = await productoService.create(req.body, requireComercio(auth));
    res.status(201).json({
      ok: true,
      mensaje: "Producto creado",
      data: mapearRespuestaPorRol(productoCreado, auth.usuario?.rol),
    });
  },

  getById: async (req: Request, res: Response) => {
    const auth = req as AuthRequest;
    const productoObtenido = await productoService.getById(
      Number(req.params.id),
      requireComercio(auth)
    );
    res.status(200).json({
      ok: true,
      mensaje: "Producto obtenido",
      data: mapearRespuestaPorRol(productoObtenido, auth.usuario?.rol),
    });
  },

  getByCodigoBarras: async (req: Request, res: Response) => {
    const codigo = codigoBarrasSchema.safeParse(req.params.codigo);
    if (!codigo.success) {
      throw new BadRequestError(
        codigo.error.issues[0]?.message ?? "Código de barras inválido",
      );
    }

    const auth = req as AuthRequest;
    const productoObtenido = await productoService.getByCodigoBarras(
      codigo.data,
      requireComercio(auth),
    );
    res.status(200).json({
      ok: true,
      mensaje: "Producto obtenido",
      data: mapearRespuestaPorRol(productoObtenido, auth.usuario?.rol),
    });
  },

  update: async (req: Request, res: Response) => {
    const auth = req as AuthRequest;
    const productoActualizado = await productoService.update(
      Number(req.params.id),
      requireComercio(auth),
      req.body
    );
    res.status(200).json({
      ok: true,
      mensaje: "Producto actualizado",
      data: mapearRespuestaPorRol(productoActualizado, auth.usuario?.rol),
    });
  },

  delete: async (req: Request, res: Response) => {
    const auth = req as AuthRequest;
    const productoEliminado = await productoService.delete(
      Number(req.params.id),
      requireComercio(auth)
    );
    res.status(200).json({
      ok: true,
      mensaje: "Producto eliminado",
      data: mapearRespuestaPorRol(productoEliminado, auth.usuario?.rol),
    });
  },
};
