import { Router } from "express";
import { estadisticaController } from "../controllers/estadistica.controller";
import { verificarToken, esAdmin } from "../middlewares/auth.middleware";

const router = Router();

router.get(
  "/recaudacion",
  verificarToken,
  esAdmin,
  estadisticaController.getRecaudacion
);
router.get("/resumen", verificarToken, esAdmin, estadisticaController.getResumen);
router.get("/serie", verificarToken, esAdmin, estadisticaController.getSerie);
router.get(
  "/por-categoria",
  verificarToken,
  esAdmin,
  estadisticaController.getPorCategoria
);
router.get(
  "/por-metodo-pago",
  verificarToken,
  esAdmin,
  estadisticaController.getPorMetodoPago
);
router.get(
  "/actividad",
  verificarToken,
  esAdmin,
  estadisticaController.getActividad
);
router.get(
  "/productos",
  verificarToken,
  esAdmin,
  estadisticaController.getProductos
);
router.get(
  "/sin-movimiento",
  verificarToken,
  esAdmin,
  estadisticaController.getSinMovimiento
);
router.get(
  "/inventario/productos",
  verificarToken,
  esAdmin,
  estadisticaController.getInventarioProductos
);
router.get(
  "/inventario",
  verificarToken,
  esAdmin,
  estadisticaController.getInventario
);
router.get("/vendedores", verificarToken, esAdmin, estadisticaController.getVendedores);
router.get(
  "/mis-ventas",
  verificarToken,
  estadisticaController.getMisVentas
);

export default router;