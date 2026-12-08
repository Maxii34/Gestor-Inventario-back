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

export type PeriodoEstadistica = (typeof PERIODOS_ESTADISTICA)[number];
export type PeriodoQuery = z.infer<typeof periodoQuerySchema>;
export type Granularidad = z.infer<typeof serieQuerySchema>["granularidad"];
export type SerieQuery = z.infer<typeof serieQuerySchema>;
