import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import request from "supertest";

// Integración HTTP de estadísticas contra PostgreSQL REAL.
// ACTIVACIÓN: solo corre con `npm run test:integration` y una base EXCLUSIVA
// (TEST_DATABASE_URL distinta de DATABASE_URL y sin apuntar a producción).
const TEST_URL = process.env.TEST_DATABASE_URL;
const ES_BASE_EXCLUSIVA =
  !!TEST_URL &&
  TEST_URL !== process.env.DATABASE_URL &&
  !/neon\.tech/i.test(TEST_URL) &&
  !/inventariobd/i.test(TEST_URL);

const JWT_SECRET_TEST = "test-secret-estadisticas";

vi.mock("morgan", () => ({
  default: () => (_req: unknown, _res: unknown, next: () => void) => next(),
}));

type Metodo = "get" | "post" | "put" | "delete";
type Prisma = typeof import("./config/prisma.js")["prisma"];

interface Comercio {
  slug: string;
  comercioId: number;
  adminId: number;
  token: string;
}

const PERIODO = "periodo=personalizado&desde=2025-05-01&hasta=2025-05-31";

describe.skipIf(!ES_BASE_EXCLUSIVA)(
  "integración HTTP: estadísticas de ventas",
  () => {
    let app: import("express").Express;
    let prisma: Prisma;
    const sufijo = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
    const comercios: number[] = [];

    let A!: Comercio & {
      vendedorToken: string;
      categoria1Id: number;
      categoria2Id: number;
      producto1Id: number;
      producto2Id: number;
    };
    let B!: Comercio & {
      categoriaId: number;
      productoId: number;
    };

    const llamar = (
      metodo: Metodo,
      ruta: string,
      token?: string,
      body?: object
    ) => {
      let req = request(app)[metodo](ruta);
      if (token) req = req.set("Authorization", `Bearer ${token}`);
      return body !== undefined ? req.send(body) : req;
    };

    const registrar = async (tag: string): Promise<Comercio> => {
      const slug = `est-${tag}-${sufijo}`;
      const email = `admin-${tag}-${sufijo}@test.com`;
      const reg = await request(app).post("/comercios/registrar").send({
        nombre: `Est ${tag}`,
        slug,
        adminNombre: `Admin ${tag}`,
        adminEmail: email,
        adminPassword: "123456",
      });
      expect(reg.status, JSON.stringify(reg.body)).toBe(201);
      comercios.push(reg.body.data.comercio.id);

      const login = await request(app)
        .post("/usuarios/login")
        .send({ slug, email, password: "123456" });
      expect(login.status, JSON.stringify(login.body)).toBe(200);

      return {
        slug,
        comercioId: reg.body.data.comercio.id as number,
        adminId: reg.body.data.administrador.id as number,
        token: login.body.data.accessToken as string,
      };
    };

    const crearVenta = async (
      comercioId: number,
      venta: {
        fecha: Date;
        total: number;
        metodoPago: "EFECTIVO" | "TRANSFERENCIA" | "TARJETA";
        estado?: "COMPLETADA" | "ANULADA";
        detalles: {
          productoId: number;
          cantidad: number;
          precioUnitario: number;
          subtotal: number;
          costoUnitario?: number | null;
        }[];
      }
    ) => {
      const creada = await prisma.venta.create({
        data: {
          fecha: venta.fecha,
          total: venta.total,
          metodoPago: venta.metodoPago,
          estado: venta.estado ?? "COMPLETADA",
          comercioId,
        },
      });

      for (const detalle of venta.detalles) {
        await prisma.detalleVenta.create({
          data: {
            cantidad: detalle.cantidad,
            precioUnitario: detalle.precioUnitario,
            subtotal: detalle.subtotal,
            costoUnitario: detalle.costoUnitario ?? null,
            comercioId,
            ventaId: creada.id,
            productoId: detalle.productoId,
          },
        });
      }

      return creada.id;
    };

    beforeAll(async () => {
      process.env.DATABASE_URL = TEST_URL!;
      // JWT_SECRET se lee al cargar los módulos: debe existir antes del import.
      process.env.JWT_SECRET = JWT_SECRET_TEST;
      app = (await import("./app.js")).default as unknown as import("express").Express;
      prisma = (await import("./config/prisma.js")).prisma;
      await prisma.$queryRaw`SELECT 1`;

      // ---- Comercio A ----
      const baseA = await registrar("a");
      const categoria1 = await prisma.categoria.create({
        data: { nombre: `Bebidas-${sufijo}`, comercioId: baseA.comercioId },
      });
      const categoria2 = await prisma.categoria.create({
        data: { nombre: `Snacks-${sufijo}`, comercioId: baseA.comercioId },
      });
      const producto1 = await prisma.producto.create({
        data: {
          nombre: `Agua-${sufijo}`,
          precioCompra: 30,
          precioVenta: 50,
          stock: 100,
          comercioId: baseA.comercioId,
          categoriaId: categoria1.id,
        },
      });
      const producto2 = await prisma.producto.create({
        data: {
          nombre: `Galletitas-${sufijo}`,
          precioCompra: 5,
          precioVenta: 20,
          stock: 100,
          comercioId: baseA.comercioId,
          categoriaId: categoria2.id,
        },
      });

      // Venta principal del período (una por cada categoría).
      await crearVenta(baseA.comercioId, {
        fecha: new Date("2025-05-10T15:00:00.000Z"),
        total: 120,
        metodoPago: "EFECTIVO",
        detalles: [
          {
            productoId: producto1.id,
            cantidad: 2,
            precioUnitario: 50,
            subtotal: 100,
            costoUnitario: 30,
          },
          {
            productoId: producto2.id,
            cantidad: 1,
            precioUnitario: 20,
            subtotal: 20,
            costoUnitario: 5,
          },
        ],
      });

      // 23:30 del 20/05 en Argentina (02:30 UTC del 21/05), sin costo conocido.
      await crearVenta(baseA.comercioId, {
        fecha: new Date("2025-05-21T02:30:00.000Z"),
        total: 50,
        metodoPago: "TARJETA",
        detalles: [
          {
            productoId: producto1.id,
            cantidad: 1,
            precioUnitario: 50,
            subtotal: 50,
            costoUnitario: null,
          },
        ],
      });

      // Venta anulada: no debe sumar.
      await crearVenta(baseA.comercioId, {
        fecha: new Date("2025-05-15T15:00:00.000Z"),
        total: 999,
        metodoPago: "EFECTIVO",
        estado: "ANULADA",
        detalles: [
          {
            productoId: producto1.id,
            cantidad: 1,
            precioUnitario: 999,
            subtotal: 999,
            costoUnitario: 1,
          },
        ],
      });

      // Venta del período anterior (abril completo).
      await crearVenta(baseA.comercioId, {
        fecha: new Date("2025-04-15T15:00:00.000Z"),
        total: 60,
        metodoPago: "EFECTIVO",
        detalles: [
          {
            productoId: producto1.id,
            cantidad: 1,
            precioUnitario: 60,
            subtotal: 60,
            costoUnitario: 20,
          },
        ],
      });

      const vendedorEmail = `vendedor-${sufijo}@test.com`;
      const altaVendedor = await llamar("post", "/usuarios", baseA.token, {
        nombre: "Vendedor Est",
        email: vendedorEmail,
        password: "123456",
      });
      expect(altaVendedor.status, JSON.stringify(altaVendedor.body)).toBe(201);
      const loginVendedor = await request(app)
        .post("/usuarios/login")
        .send({ slug: baseA.slug, email: vendedorEmail, password: "123456" });
      expect(loginVendedor.status, JSON.stringify(loginVendedor.body)).toBe(200);

      A = {
        ...baseA,
        vendedorToken: loginVendedor.body.data.accessToken as string,
        categoria1Id: categoria1.id,
        categoria2Id: categoria2.id,
        producto1Id: producto1.id,
        producto2Id: producto2.id,
      };

      // ---- Comercio B: datos que nunca deben aparecer en A ----
      const baseB = await registrar("b");
      const categoriaB = await prisma.categoria.create({
        data: { nombre: `B-${sufijo}`, comercioId: baseB.comercioId },
      });
      const productoB = await prisma.producto.create({
        data: {
          nombre: `Producto B ${sufijo}`,
          precioCompra: 100,
          precioVenta: 500,
          stock: 100,
          comercioId: baseB.comercioId,
          categoriaId: categoriaB.id,
        },
      });
      await crearVenta(baseB.comercioId, {
        fecha: new Date("2025-05-10T15:00:00.000Z"),
        total: 500,
        metodoPago: "TRANSFERENCIA",
        detalles: [
          {
            productoId: productoB.id,
            cantidad: 1,
            precioUnitario: 500,
            subtotal: 500,
            costoUnitario: 100,
          },
        ],
      });

      B = {
        ...baseB,
        categoriaId: categoriaB.id,
        productoId: productoB.id,
      };
    }, 30000);

    afterAll(async () => {
      const porComercio = { comercioId: { in: comercios } };
      await prisma.detalleVenta.deleteMany({ where: porComercio });
      await prisma.venta.deleteMany({ where: porComercio });
      await prisma.movimientoStock.deleteMany({ where: porComercio });
      await prisma.producto.deleteMany({ where: porComercio });
      await prisma.categoria.deleteMany({ where: porComercio });
      await prisma.cliente.deleteMany({ where: porComercio });
      await prisma.proveedor.deleteMany({ where: porComercio });
      await prisma.refreshToken.deleteMany({ where: { usuario: porComercio } });
      await prisma.usuario.deleteMany({ where: porComercio });
      await prisma.comercio.deleteMany({ where: { id: { in: comercios } } });
      await prisma.$disconnect();
    }, 30000);

    describe("autenticación y autorización", () => {
      it("sin token responde 401", async () => {
        const res = await llamar("get", `/estadisticas/resumen?${PERIODO}`);
        expect(res.status).toBe(401);
      });

      it("un vendedor recibe 403", async () => {
        const res = await llamar(
          "get",
          `/estadisticas/resumen?${PERIODO}`,
          A.vendedorToken
        );
        expect(res.status).toBe(403);
      });
    });

    describe("GET /estadisticas/resumen", () => {
      it("devuelve actual, anterior y variaciones del período", async () => {
        const res = await llamar("get", `/estadisticas/resumen?${PERIODO}`, A.token);
        expect(res.status, JSON.stringify(res.body)).toBe(200);

        const data = res.body.data;
        expect(data.periodo).toEqual({
          desdeISO: "2025-05-01",
          hastaISO: "2025-05-31",
          dias: 31,
        });
        expect(data.actual).toEqual({
          ventas: 170,
          cantidadVentas: 2,
          unidades: 4,
          ticketPromedio: 85,
          ganancia: 55,
          margenPorcentaje: 32.35,
          coberturaCosto: 75,
        });
        expect(data.anterior).toEqual({
          ventas: 60,
          cantidadVentas: 1,
          unidades: 1,
          ticketPromedio: 60,
          ganancia: 40,
          margenPorcentaje: 66.67,
          coberturaCosto: 100,
        });
        expect(data.variacion).toEqual({
          ventas: 183.3,
          cantidadVentas: 100,
          unidades: 300,
          ticketPromedio: 41.7,
          ganancia: 37.5,
        });
      });
    });

    describe("GET /estadisticas/serie", () => {
      it("usa día para 31 días, rellena ceros y ubica la venta de 23:30", async () => {
        const res = await llamar("get", `/estadisticas/serie?${PERIODO}`, A.token);
        expect(res.status, JSON.stringify(res.body)).toBe(200);

        const data = res.body.data;
        expect(data.granularidad).toBe("dia");
        expect(data.puntos).toHaveLength(31);

        const porFecha = new Map(
          (data.puntos as any[]).map((punto) => [punto.fecha, punto])
        );
        expect(porFecha.get("2025-05-10")).toEqual({
          fecha: "2025-05-10",
          ventas: 120,
          cantidadVentas: 1,
          ganancia: 55,
        });
        expect(porFecha.get("2025-05-20")).toEqual({
          fecha: "2025-05-20",
          ventas: 50,
          cantidadVentas: 1,
          ganancia: 0,
        });
        expect(porFecha.get("2025-05-21")).toEqual({
          fecha: "2025-05-21",
          ventas: 0,
          cantidadVentas: 0,
          ganancia: 0,
        });
        expect(porFecha.get("2025-05-11")).toEqual({
          fecha: "2025-05-11",
          ventas: 0,
          cantidadVentas: 0,
          ganancia: 0,
        });
      });

      it("con comparar=true alinea el período anterior por posición", async () => {
        const res = await llamar(
          "get",
          `/estadisticas/serie?${PERIODO}&comparar=true`,
          A.token
        );
        expect(res.status, JSON.stringify(res.body)).toBe(200);

        const data = res.body.data;
        const anterior = data.anterior as any[];
        expect(anterior).toHaveLength(data.puntos.length);
        expect(anterior[0].fecha).toBe("2025-04-01");
        expect(
          anterior.reduce((total, punto) => total + punto.ventas, 0)
        ).toBe(60);
      });
    });

    describe("GET /estadisticas/por-categoria", () => {
      it("agrupa por categoría, calcula porcentaje y ordena por ventas", async () => {
        const res = await llamar(
          "get",
          `/estadisticas/por-categoria?${PERIODO}`,
          A.token
        );
        expect(res.status, JSON.stringify(res.body)).toBe(200);

        expect(res.body.data).toEqual([
          {
            categoriaId: A.categoria1Id,
            nombre: `Bebidas-${sufijo}`,
            ventas: 150,
            unidades: 3,
            ganancia: 40,
            porcentaje: 88.24,
          },
          {
            categoriaId: A.categoria2Id,
            nombre: `Snacks-${sufijo}`,
            ventas: 20,
            unidades: 1,
            ganancia: 15,
            porcentaje: 11.76,
          },
        ]);
      });
    });

    describe("GET /estadisticas/por-metodo-pago", () => {
      it("siempre devuelve los 3 métodos con ventas y porcentaje", async () => {
        const res = await llamar(
          "get",
          `/estadisticas/por-metodo-pago?${PERIODO}`,
          A.token
        );
        expect(res.status, JSON.stringify(res.body)).toBe(200);

        expect(res.body.data).toEqual([
          {
            metodoPago: "EFECTIVO",
            cantidadVentas: 1,
            ventas: 120,
            porcentaje: 70.59,
          },
          {
            metodoPago: "TRANSFERENCIA",
            cantidadVentas: 0,
            ventas: 0,
            porcentaje: 0,
          },
          {
            metodoPago: "TARJETA",
            cantidadVentas: 1,
            ventas: 50,
            porcentaje: 29.41,
          },
        ]);
      });
    });

    describe("GET /estadisticas/actividad", () => {
      it("devuelve 7 días y 24 horas, con la venta de 23:30 en su día y hora", async () => {
        const res = await llamar(
          "get",
          `/estadisticas/actividad?${PERIODO}`,
          A.token
        );
        expect(res.status, JSON.stringify(res.body)).toBe(200);

        const { porDiaSemana, porHora } = res.body.data;
        expect(porDiaSemana).toHaveLength(7);
        expect(porHora).toHaveLength(24);

        const martes = porDiaSemana.find((fila: any) => fila.dia === 2);
        expect(martes).toEqual({
          dia: 2,
          nombre: "Martes",
          cantidadVentas: 1,
          ventas: 50,
        });

        const sabado = porDiaSemana.find((fila: any) => fila.dia === 6);
        expect(sabado).toEqual({
          dia: 6,
          nombre: "Sábado",
          cantidadVentas: 1,
          ventas: 120,
        });

        const hora12 = porHora.find((fila: any) => fila.hora === 12);
        expect(hora12.ventas).toBe(120);
        const hora23 = porHora.find((fila: any) => fila.hora === 23);
        expect(hora23).toEqual({ hora: 23, cantidadVentas: 1, ventas: 50 });
      });
    });

    describe("aislamiento entre comercios", () => {
      it("el comercio B no ve ventas ni categorías de A", async () => {
        const resumen = await llamar(
          "get",
          `/estadisticas/resumen?${PERIODO}`,
          B.token
        );
        expect(resumen.status, JSON.stringify(resumen.body)).toBe(200);
        expect(resumen.body.data.actual.ventas).toBe(500);
        expect(resumen.body.data.actual.cantidadVentas).toBe(1);

        const categorias = await llamar(
          "get",
          `/estadisticas/por-categoria?${PERIODO}`,
          B.token
        );
        expect(categorias.status, JSON.stringify(categorias.body)).toBe(200);
        expect(categorias.body.data).toHaveLength(1);
        expect(categorias.body.data[0]).toEqual({
          categoriaId: B.categoriaId,
          nombre: `B-${sufijo}`,
          ventas: 500,
          unidades: 1,
          ganancia: 400,
          porcentaje: 100,
        });

        const serie = await llamar(
          "get",
          `/estadisticas/serie?${PERIODO}`,
          B.token
        );
        const punto = (serie.body.data.puntos as any[]).find(
          (item) => item.fecha === "2025-05-10"
        );
        expect(punto.ventas).toBe(500);
      });
    });
  }
);
