import { describe, it, expect, vi } from "vitest";
import {
  calcularPorcentaje,
  combinarSerie,
  completarMetodosPago,
  completarPorDiaSemana,
  completarPorHora,
  generarTramos,
  granularidadParaDias,
} from "./estadistica.service";
import { variacionPorcentual } from "../utils/periodos";

vi.mock("../config/prisma", () => ({ prisma: {} }));

describe("granularidadParaDias", () => {
  it("elige día hasta 31 días, semana hasta 180 y mes para más", () => {
    expect(granularidadParaDias(1)).toBe("dia");
    expect(granularidadParaDias(31)).toBe("dia");
    expect(granularidadParaDias(32)).toBe("semana");
    expect(granularidadParaDias(180)).toBe("semana");
    expect(granularidadParaDias(181)).toBe("mes");
  });
});

describe("generarTramos", () => {
  it("genera días consecutivos", () => {
    expect(generarTramos("2025-06-13", "2025-06-15", "dia")).toEqual([
      "2025-06-13",
      "2025-06-14",
      "2025-06-15",
    ]);
  });

  it("genera semanas que empiezan el lunes", () => {
    // 2025-06-04 es miércoles: el primer tramo es el lunes 2025-06-02.
    expect(generarTramos("2025-06-04", "2025-06-17", "semana")).toEqual([
      "2025-06-02",
      "2025-06-09",
      "2025-06-16",
    ]);
  });

  it("genera meses desde el primer día de cada mes", () => {
    expect(generarTramos("2025-01-15", "2025-03-10", "mes")).toEqual([
      "2025-01-01",
      "2025-02-01",
      "2025-03-01",
    ]);
  });
});

describe("combinarSerie", () => {
  it("rellena con ceros los tramos sin ventas", () => {
    const puntos = combinarSerie(
      ["2025-06-13", "2025-06-14", "2025-06-15"],
      [
        {
          fecha: "2025-06-14",
          ventas: "100.5",
          cantidadVentas: 2n,
          ganancia: "20.25",
        },
      ]
    );

    expect(puntos).toEqual([
      { fecha: "2025-06-13", ventas: 0, cantidadVentas: 0, ganancia: 0 },
      {
        fecha: "2025-06-14",
        ventas: 100.5,
        cantidadVentas: 2,
        ganancia: 20.25,
      },
      { fecha: "2025-06-15", ventas: 0, cantidadVentas: 0, ganancia: 0 },
    ]);
  });
});

describe("calcularPorcentaje", () => {
  it("calcula y redondea a 2 decimales", () => {
    expect(calcularPorcentaje(25, 100)).toBe(25);
    expect(calcularPorcentaje(1, 3)).toBe(33.33);
  });

  it("devuelve 0 si el total es 0", () => {
    expect(calcularPorcentaje(0, 0)).toBe(0);
  });
});

describe("completarMetodosPago", () => {
  it("siempre devuelve los 3 métodos, en orden y con ceros", () => {
    const filas = completarMetodosPago([
      { metodoPago: "EFECTIVO", cantidadVentas: 2n, ventas: "100" },
      { metodoPago: "TARJETA", cantidadVentas: 1n, ventas: "50" },
    ] as any);

    expect(filas.map((fila) => fila.metodoPago)).toEqual([
      "EFECTIVO",
      "TRANSFERENCIA",
      "TARJETA",
    ]);
    expect(filas[0]).toEqual({
      metodoPago: "EFECTIVO",
      cantidadVentas: 2,
      ventas: 100,
      porcentaje: 66.67,
    });
    expect(filas[1]).toEqual({
      metodoPago: "TRANSFERENCIA",
      cantidadVentas: 0,
      ventas: 0,
      porcentaje: 0,
    });
    expect(filas[2].porcentaje).toBe(33.33);
  });
});

describe("completarPorDiaSemana", () => {
  it("siempre devuelve 7 filas de lunes a domingo", () => {
    const filas = completarPorDiaSemana([
      { valor: 1, cantidadVentas: 2n, ventas: "100" },
      { valor: 7, cantidadVentas: 1n, ventas: "50" },
    ] as any);

    expect(filas).toHaveLength(7);
    expect(filas[0]).toEqual({
      dia: 1,
      nombre: "Lunes",
      cantidadVentas: 2,
      ventas: 100,
    });
    expect(filas[6]).toEqual({
      dia: 7,
      nombre: "Domingo",
      cantidadVentas: 1,
      ventas: 50,
    });
    expect(filas[2].ventas).toBe(0);
  });
});

describe("completarPorHora", () => {
  it("siempre devuelve 24 filas y rellena con ceros", () => {
    const filas = completarPorHora([
      { valor: 0, cantidadVentas: 1n, ventas: "10" },
      { valor: 23, cantidadVentas: 2n, ventas: "20" },
    ] as any);

    expect(filas).toHaveLength(24);
    expect(filas[0]).toEqual({ hora: 0, cantidadVentas: 1, ventas: 10 });
    expect(filas[23]).toEqual({ hora: 23, cantidadVentas: 2, ventas: 20 });
    expect(filas[12]).toEqual({ hora: 12, cantidadVentas: 0, ventas: 0 });
  });
});

describe("variacionPorcentual", () => {
  it("calcula la variación a 1 decimal y devuelve null si el anterior es 0", () => {
    expect(variacionPorcentual(150, 100)).toBe(50);
    expect(variacionPorcentual(80, 100)).toBe(-20);
    expect(variacionPorcentual(100, 0)).toBeNull();
  });
});
