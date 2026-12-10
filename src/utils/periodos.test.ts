import { describe, it, expect } from "vitest";
import { resolverPeriodo, variacionPorcentual } from "./periodos";
import { periodoQuerySchema } from "../validators/estadistica.validation";

// 2025-06-15 12:00 en Argentina (UTC-3).
const MEDIODIA = new Date("2025-06-15T15:00:00.000Z");
// 2025-06-15 23:30 en Argentina: en UTC ya es el día siguiente.
const AL_BORDE_DEL_DIA = new Date("2025-06-16T02:30:00.000Z");

describe("resolverPeriodo - presets", () => {
  it("hoy", () => {
    const periodo = resolverPeriodo({ periodo: "hoy" }, MEDIODIA);

    expect(periodo.desdeISO).toBe("2025-06-15");
    expect(periodo.hastaISO).toBe("2025-06-15");
    expect(periodo.dias).toBe(1);
    expect(periodo.desde.toISOString()).toBe("2025-06-15T03:00:00.000Z");
    expect(periodo.hasta.toISOString()).toBe("2025-06-16T02:59:59.999Z");
  });

  it("ultimos_7_dias incluye hoy y los 6 días anteriores", () => {
    const periodo = resolverPeriodo({ periodo: "ultimos_7_dias" }, MEDIODIA);

    expect(periodo.desdeISO).toBe("2025-06-09");
    expect(periodo.hastaISO).toBe("2025-06-15");
    expect(periodo.dias).toBe(7);
  });

  it("ultimos_30_dias incluye hoy y los 29 días anteriores", () => {
    const periodo = resolverPeriodo({ periodo: "ultimos_30_dias" }, MEDIODIA);

    expect(periodo.desdeISO).toBe("2025-05-17");
    expect(periodo.hastaISO).toBe("2025-06-15");
    expect(periodo.dias).toBe(30);
  });

  it("mes_actual va del día 1° a hoy", () => {
    const periodo = resolverPeriodo({ periodo: "mes_actual" }, MEDIODIA);

    expect(periodo.desdeISO).toBe("2025-06-01");
    expect(periodo.hastaISO).toBe("2025-06-15");
    expect(periodo.dias).toBe(15);
  });

  it("mes_anterior es el mes calendario completo anterior", () => {
    const periodo = resolverPeriodo({ periodo: "mes_anterior" }, MEDIODIA);

    expect(periodo.desdeISO).toBe("2025-05-01");
    expect(periodo.hastaISO).toBe("2025-05-31");
    expect(periodo.dias).toBe(31);
  });

  it("ultimos_3_meses empieza el día siguiente al mismo día de hace 3 meses", () => {
    const periodo = resolverPeriodo({ periodo: "ultimos_3_meses" }, MEDIODIA);

    expect(periodo.desdeISO).toBe("2025-03-16");
    expect(periodo.hastaISO).toBe("2025-06-15");
    expect(periodo.dias).toBe(92);
  });

  it("anio_actual va del 1/1 a hoy", () => {
    const periodo = resolverPeriodo({ periodo: "anio_actual" }, MEDIODIA);

    expect(periodo.desdeISO).toBe("2025-01-01");
    expect(periodo.hastaISO).toBe("2025-06-15");
    expect(periodo.dias).toBe(166);
  });

  it("personalizado respeta las fechas informadas", () => {
    const periodo = resolverPeriodo(
      { periodo: "personalizado", desde: "2025-01-10", hasta: "2025-02-10" },
      MEDIODIA
    );

    expect(periodo.desdeISO).toBe("2025-01-10");
    expect(periodo.hastaISO).toBe("2025-02-10");
    expect(periodo.dias).toBe(32);
  });
});

describe("resolverPeriodo - bordes", () => {
  it("a las 23:30 de Argentina sigue usando el día argentino", () => {
    const periodo = resolverPeriodo(
      { periodo: "ultimos_7_dias" },
      AL_BORDE_DEL_DIA
    );

    expect(periodo.desdeISO).toBe("2025-06-09");
    expect(periodo.hastaISO).toBe("2025-06-15");
    expect(periodo.hasta.toISOString()).toBe("2025-06-16T02:59:59.999Z");
  });

  it("mes_anterior funciona en fin de mes", () => {
    const ahora = new Date("2025-03-31T15:00:00.000Z");
    const periodo = resolverPeriodo({ periodo: "mes_anterior" }, ahora);

    expect(periodo.desdeISO).toBe("2025-02-01");
    expect(periodo.hastaISO).toBe("2025-02-28");
    expect(periodo.dias).toBe(28);
  });

  it("mes_anterior contempla febrero de año bisiesto", () => {
    const ahora = new Date("2024-03-15T15:00:00.000Z");
    const periodo = resolverPeriodo({ periodo: "mes_anterior" }, ahora);

    expect(periodo.desdeISO).toBe("2024-02-01");
    expect(periodo.hastaISO).toBe("2024-02-29");
    expect(periodo.dias).toBe(29);
  });

  it("ultimos_3_meses aplica el tope de fin de mes", () => {
    const ahora = new Date("2024-05-31T15:00:00.000Z");
    const periodo = resolverPeriodo({ periodo: "ultimos_3_meses" }, ahora);

    // 31/05 - 3 meses se ajusta a 29/02 y el rango empieza el 01/03.
    expect(periodo.desdeISO).toBe("2024-03-01");
    expect(periodo.hastaISO).toBe("2024-05-31");
    expect(periodo.dias).toBe(92);
  });
});

describe("resolverPeriodo - período anterior", () => {
  it("toma la misma cantidad de días inmediatamente antes", () => {
    const periodo = resolverPeriodo({ periodo: "ultimos_7_dias" }, MEDIODIA);

    expect(periodo.anterior.desdeISO).toBe("2025-06-02");
    expect(periodo.anterior.hastaISO).toBe("2025-06-08");
    expect(periodo.anterior.desde.toISOString()).toBe(
      "2025-06-02T03:00:00.000Z"
    );
    expect(periodo.anterior.hasta.toISOString()).toBe(
      "2025-06-09T02:59:59.999Z"
    );
  });

  it("también se calcula para un período personalizado", () => {
    const periodo = resolverPeriodo(
      { periodo: "personalizado", desde: "2025-01-10", hasta: "2025-02-10" },
      MEDIODIA
    );

    expect(periodo.anterior.desdeISO).toBe("2024-12-09");
    expect(periodo.anterior.hastaISO).toBe("2025-01-09");
  });
});

describe("periodoQuerySchema", () => {
  const mensajes = (resultado: ReturnType<typeof periodoQuerySchema.safeParse>) =>
    resultado.success
      ? ""
      : resultado.error.issues.map((issue) => issue.message).join(" | ");

  it("usa ultimos_30_dias por defecto", () => {
    const resultado = periodoQuerySchema.parse({});
    expect(resultado.periodo).toBe("ultimos_30_dias");
  });

  it("acepta un período personalizado con fechas válidas", () => {
    const resultado = periodoQuerySchema.safeParse({
      periodo: "personalizado",
      desde: "2025-01-10",
      hasta: "2025-02-10",
    });

    expect(resultado.success).toBe(true);
  });

  it("rechaza personalizado sin 'desde'", () => {
    const resultado = periodoQuerySchema.safeParse({
      periodo: "personalizado",
      hasta: "2025-02-10",
    });

    expect(resultado.success).toBe(false);
    expect(mensajes(resultado)).toMatch(/desde.*obligatoria/i);
  });

  it("rechaza personalizado sin 'hasta'", () => {
    const resultado = periodoQuerySchema.safeParse({
      periodo: "personalizado",
      desde: "2025-01-10",
    });

    expect(resultado.success).toBe(false);
    expect(mensajes(resultado)).toMatch(/hasta.*obligatoria/i);
  });

  it("rechaza desde posterior a hasta", () => {
    const resultado = periodoQuerySchema.safeParse({
      periodo: "personalizado",
      desde: "2025-02-10",
      hasta: "2025-01-10",
    });

    expect(resultado.success).toBe(false);
    expect(mensajes(resultado)).toMatch(/no puede ser posterior/i);
  });

  it("rechaza un rango de más de 366 días", () => {
    const resultado = periodoQuerySchema.safeParse({
      periodo: "personalizado",
      desde: "2023-01-01",
      hasta: "2024-01-03",
    });

    expect(resultado.success).toBe(false);
    expect(mensajes(resultado)).toMatch(/366/);
  });

  it("rechaza un período desconocido", () => {
    const resultado = periodoQuerySchema.safeParse({ periodo: "semana" });
    expect(resultado.success).toBe(false);
  });

  it("rechaza fechas con formato inválido", () => {
    const resultado = periodoQuerySchema.safeParse({
      periodo: "personalizado",
      desde: "2025-02-31",
      hasta: "2025-03-01",
    });

    expect(resultado.success).toBe(false);
    expect(mensajes(resultado)).toMatch(/formato AAAA-MM-DD/);
  });
});

describe("variacionPorcentual", () => {
  it("calcula el porcentaje redondeado a 1 decimal", () => {
    expect(variacionPorcentual(120, 100)).toBe(20);
    expect(variacionPorcentual(80, 100)).toBe(-20);
    expect(variacionPorcentual(1, 3)).toBe(-66.7);
  });

  it("devuelve null cuando el período anterior es 0", () => {
    expect(variacionPorcentual(100, 0)).toBeNull();
    expect(variacionPorcentual(0, 0)).toBeNull();
  });
});
