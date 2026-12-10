import { z } from "zod";
import { esFechaISOValida } from "../utils/fechas";
import { validarRango } from "./venta.validation";

export const PERIODOS_ESTADISTICA = [
  "hoy",
  "ultimos_7_dias",
  "ultimos_30_dias",
  "mes_actual",
  "mes_anterior",
  "ultimos_3_meses",
  "anio_actual",
  "personalizado",
] as const;

const fechaQuerySchema = (nombre: "desde" | "hasta") =>
  z
    .string()
    .refine(
      esFechaISOValida,
      `La fecha '${nombre}' debe ser válida (formato AAAA-MM-DD)`
    );

const periodoBaseSchema = z.object({
  periodo: z
    .enum([
      "hoy",
      "ultimos_7_dias",
      "ultimos_30_dias",
      "mes_actual",
      "mes_anterior",
      "ultimos_3_meses",
      "anio_actual",
      "personalizado",
    ])
    .default("ultimos_30_dias"),
  desde: fechaQuerySchema("desde").optional(),
  hasta: fechaQuerySchema("hasta").optional(),
});

const refinarPeriodo = (
  query: z.infer<typeof periodoBaseSchema>,
  ctx: z.RefinementCtx
) => {
  // Las fechas solo son obligatorias cuando el período es personalizado.
  if (query.periodo === "personalizado") {
    if (query.desde === undefined) {
      ctx.addIssue({
        code: "custom",
        message: "Con el período 'personalizado' la fecha 'desde' es obligatoria",
        path: ["desde"],
      });
    }
    if (query.hasta === undefined) {
      ctx.addIssue({
        code: "custom",
        message: "Con el período 'personalizado' la fecha 'hasta' es obligatoria",
        path: ["hasta"],
      });
    }
  }

  // Orden y máximo de 366 días, con el mismo criterio que el resto de la API.
  validarRango(query, ctx);
};

export const periodoQuerySchema = periodoBaseSchema.superRefine(refinarPeriodo);

export const serieQuerySchema = periodoBaseSchema
  .extend({
    granularidad: z.enum(["dia", "semana", "mes"]).optional(),
    comparar: z
      .enum(["true", "false"])
      .default("false")
      .transform((valor) => valor === "true"),
  })
  .superRefine(refinarPeriodo);

export const productosQuerySchema = periodoBaseSchema
  .extend({
    orden: z
      .enum(["mas_vendidos", "mayor_facturacion", "menos_vendidos"])
      .default("mas_vendidos"),
    limite: z.coerce
      .number()
      .int("El límite debe ser un número entero")
      .min(1, "El límite debe ser al menos 1")
      .max(50, "El límite no puede superar 50")
      .default(10),
  })
  .superRefine(refinarPeriodo);

export const sinMovimientoQuerySchema = z.object({
  dias: z.coerce
    .number()
    .int("Los días deben ser un número entero")
    .min(7, "Los días deben ser al menos 7")
    .max(365, "Los días no pueden superar 365")
    .default(30),
});

export const inventarioProductosQuerySchema = z.object({
  orden: z
    .enum(["mayor_valor", "mayor_stock", "stock_bajo", "sin_stock"])
    .default("mayor_valor"),
});

export type PeriodoEstadistica = (typeof PERIODOS_ESTADISTICA)[number];
export type PeriodoQuery = z.infer<typeof periodoQuerySchema>;
export type Granularidad = z.infer<typeof serieQuerySchema>["granularidad"];
export type SerieQuery = z.infer<typeof serieQuerySchema>;
export type ProductosQuery = z.infer<typeof productosQuerySchema>;
export type SinMovimientoQuery = z.infer<typeof sinMovimientoQuerySchema>;
export type InventarioProductosQuery = z.infer<
  typeof inventarioProductosQuerySchema
>;
