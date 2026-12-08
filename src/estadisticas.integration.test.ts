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
const PERIODO_FEBRERO =
  "periodo=personalizado&desde=2025-02-01&hasta=2025-02-28";

describe.skipIf(!ES_BASE_EXCLUSIVA)(
  "integración HTTP: estadísticas de ventas",
  () => {
    let app: import("express").Express;
    let prisma: Prisma;
    const sufijo = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
    const comercios: number[] = [];

    let A!: Comercio & {
      vendedorId: number;
      vendedorToken: string;
      categoria1Id: number;
      categoria2Id: number;
      producto1Id: number;
      producto2Id: number;
      productoSinVentasId: number;
      productoSinStockId: number;
      productoStockBajoId: number;
      productoViejoVendidoId: number;
      productoRecienteVendidoId: number;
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
        vendedorId?: number | null;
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
          vendedorId: venta.vendedorId,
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

      const haceDias = (dias: number) =>
        new Date(Date.now() - dias * 24 * 60 * 60 * 1000);

      const productoSinVentas = await prisma.producto.create({
        data: {
          nombre: `Sin ventas-${sufijo}`,
          precioCompra: 10,
          precioVenta: 20,
          stock: 10,
          comercioId: baseA.comercioId,
          categoriaId: categoria1.id,
          fechaCreacion: haceDias(60),
        },
      });
      const productoSinStock = await prisma.producto.create({
        data: {
          nombre: `Sin stock-${sufijo}`,
          precioCompra: 5,
          precioVenta: 10,
          stock: 0,
          comercioId: baseA.comercioId,
          categoriaId: categoria2.id,
          fechaCreacion: haceDias(60),
        },
      });
      const productoStockBajo = await prisma.producto.create({
        data: {
          nombre: `Stock bajo-${sufijo}`,
          precioCompra: 3,
          precioVenta: 8,
          stock: 2,
          stockMinimo: 5,
          comercioId: baseA.comercioId,
          categoriaId: categoria1.id,
          fechaCreacion: haceDias(60),
        },
      });
      const productoViejoVendido = await prisma.producto.create({
        data: {
          nombre: `Viejo vendido-${sufijo}`,
          precioCompra: 4,
          precioVenta: 9,
          stock: 10,
          comercioId: baseA.comercioId,
          categoriaId: categoria2.id,
          fechaCreacion: haceDias(60),
        },
      });
      const productoRecienteVendido = await prisma.producto.create({
        data: {
          nombre: `Reciente vendido-${sufijo}`,
          precioCompra: 7,
          precioVenta: 12,
          stock: 10,
          comercioId: baseA.comercioId,
          categoriaId: categoria1.id,
          fechaCreacion: haceDias(10),
        },
      });

      // Venta vieja: deja al producto con última venta anterior al corte.
      await crearVenta(baseA.comercioId, {
        fecha: new Date("2025-01-10T15:00:00.000Z"),
        total: 9,
        metodoPago: "EFECTIVO",
        detalles: [
          {
            productoId: productoViejoVendido.id,
            cantidad: 1,
            precioUnitario: 9,
            subtotal: 9,
            costoUnitario: 4,
          },
        ],
      });

      // Producto creado hace pocos días: no debe aparecer en sin-movimiento.
      await crearVenta(baseA.comercioId, {
        fecha: haceDias(2),
        total: 12,
        metodoPago: "EFECTIVO",
        detalles: [
          {
            productoId: productoRecienteVendido.id,
            cantidad: 1,
            precioUnitario: 12,
            subtotal: 12,
            costoUnitario: 7,
          },
        ],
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
      const vendedorId = loginVendedor.body.data.usuario.id as number;

      // Ventas de febrero para vendedores y "mis ventas".
      await crearVenta(baseA.comercioId, {
        fecha: new Date("2025-02-10T15:00:00.000Z"),
        total: 80,
        metodoPago: "EFECTIVO",
        vendedorId: baseA.adminId,
        detalles: [
          {
            productoId: producto1.id,
            cantidad: 2,
            precioUnitario: 40,
            subtotal: 80,
            costoUnitario: 30,
          },
        ],
      });
      await crearVenta(baseA.comercioId, {
        fecha: new Date("2025-02-12T15:00:00.000Z"),
        total: 20,
        metodoPago: "TARJETA",
        vendedorId,
        detalles: [
          {
            productoId: producto2.id,
            cantidad: 1,
            precioUnitario: 20,
            subtotal: 20,
            costoUnitario: 5,
          },
        ],
      });

      A = {
        ...baseA,
        vendedorId,
        vendedorToken: loginVendedor.body.data.accessToken as string,
        categoria1Id: categoria1.id,
        categoria2Id: categoria2.id,
        producto1Id: producto1.id,
        producto2Id: producto2.id,
        productoSinVentasId: productoSinVentas.id,
        productoSinStockId: productoSinStock.id,
        productoStockBajoId: productoStockBajo.id,
        productoViejoVendidoId: productoViejoVendido.id,
        productoRecienteVendidoId: productoRecienteVendido.id,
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

      it("protege los endpoints nuevos", async () => {
        const administrativos = [
          `/estadisticas/productos?${PERIODO}`,
          "/estadisticas/sin-movimiento",
          "/estadisticas/inventario",
        ];

        for (const ruta of [...administrativos, `/estadisticas/mis-ventas?${PERIODO}`]) {
          expect((await llamar("get", ruta)).status).toBe(401);
        }

        for (const ruta of administrativos) {
          const res = await llamar("get", ruta, A.vendedorToken);
          expect(res.status, ruta).toBe(403);
        }

        const propias = await llamar(
          "get",
          `/estadisticas/mis-ventas?${PERIODO}`,
          A.vendedorToken
        );
        expect(propias.status, JSON.stringify(propias.body)).toBe(200);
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
        expect(anterior[0].fecha).toBe("2025-03-31");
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

    describe("GET /estadisticas/productos", () => {
      it("ordena los más vendidos del período", async () => {
        const res = await llamar(
          "get",
          `/estadisticas/productos?${PERIODO}`,
          A.token
        );
        expect(res.status, JSON.stringify(res.body)).toBe(200);

        expect(res.body.data).toEqual([
          {
            productoId: A.producto1Id,
            nombre: `Agua-${sufijo}`,
            categoria: `Bebidas-${sufijo}`,
            unidades: 3,
            ventas: 150,
            ganancia: 40,
            stock: 100,
          },
          {
            productoId: A.producto2Id,
            nombre: `Galletitas-${sufijo}`,
            categoria: `Snacks-${sufijo}`,
            unidades: 1,
            ventas: 20,
            ganancia: 15,
            stock: 100,
          },
        ]);
      });

      it("ordena por facturación y respeta el límite", async () => {
        const res = await llamar(
          "get",
          `/estadisticas/productos?${PERIODO}&orden=mayor_facturacion&limite=1`,
          A.token
        );
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        expect(res.body.data).toHaveLength(1);
        expect(res.body.data[0].productoId).toBe(A.producto1Id);
        expect(res.body.data[0].ventas).toBe(150);
      });

      it("menos vendidos incluye activos con stock y sin ventas", async () => {
        const res = await llamar(
          "get",
          `/estadisticas/productos?${PERIODO}&orden=menos_vendidos`,
          A.token
        );
        expect(res.status, JSON.stringify(res.body)).toBe(200);

        const filas = res.body.data as any[];
        expect(filas).toHaveLength(6);
        expect(filas.map((fila) => fila.unidades)).toEqual([0, 0, 0, 0, 1, 3]);
        expect(
          filas.some((fila) => fila.productoId === A.productoSinVentasId)
        ).toBe(true);
        expect(
          filas.some((fila) => fila.productoId === A.productoSinStockId)
        ).toBe(false);
        expect(filas[filas.length - 1].productoId).toBe(A.producto1Id);
      });

      it("valida orden y límite", async () => {
        expect(
          (
            await llamar(
              "get",
              `/estadisticas/productos?${PERIODO}&orden=otro`,
              A.token
            )
          ).status
        ).toBe(400);
        expect(
          (
            await llamar(
              "get",
              `/estadisticas/productos?${PERIODO}&limite=0`,
              A.token
            )
          ).status
        ).toBe(400);
      });
    });

    describe("GET /estadisticas/sin-movimiento", () => {
      it("lista productos sin ventas recientes por valor de stock", async () => {
        const res = await llamar(
          "get",
          "/estadisticas/sin-movimiento?dias=30",
          A.token
        );
        expect(res.status, JSON.stringify(res.body)).toBe(200);

        const filas = res.body.data as any[];
        expect(filas.map((fila) => fila.productoId)).toEqual([
          A.productoSinVentasId,
          A.productoViejoVendidoId,
          A.productoStockBajoId,
        ]);
        expect(filas[0]).toEqual({
          productoId: A.productoSinVentasId,
          nombre: `Sin ventas-${sufijo}`,
          stock: 10,
          valorStock: 100,
          ultimaVenta: null,
          diasSinVenta: null,
        });
        expect(filas[1].ultimaVenta).toBe("2025-01-10T15:00:00.000Z");
        expect(filas[1].diasSinVenta).toBeGreaterThan(30);
        expect(filas[2].valorStock).toBe(6);
        expect(
          filas.some((fila) => fila.productoId === A.productoSinStockId)
        ).toBe(false);
        expect(
          filas.some((fila) => fila.productoId === A.productoRecienteVendidoId)
        ).toBe(false);
      });

      it("valida los días", async () => {
        expect(
          (
            await llamar(
              "get",
              "/estadisticas/sin-movimiento?dias=3",
              A.token
            )
          ).status
        ).toBe(400);
      });
    });

    describe("GET /estadisticas/inventario", () => {
      it("clasifica stock y calcula valores y margen", async () => {
        const res = await llamar("get", "/estadisticas/inventario", A.token);
        expect(res.status, JSON.stringify(res.body)).toBe(200);

        expect(res.body.data).toMatchObject({
          totalProductos: 7,
          normales: 5,
          bajos: 1,
          sinStock: 1,
          valorCosto: 3716,
          valorVenta: 7426,
          margenPotencial: 3710,
        });

        const mayor = res.body.data.mayorStock as any[];
        expect(mayor).toHaveLength(6);
        expect(mayor[0]).toEqual({
          productoId: A.producto1Id,
          nombre: `Agua-${sufijo}`,
          stock: 100,
          valorCosto: 3000,
        });
      });
    });

    describe("GET /estadisticas/vendedores (unidades y ganancia)", () => {
      it("agrega unidades y ganancia de ventas completadas", async () => {
        const res = await llamar(
          "get",
          "/estadisticas/vendedores?desde=2025-02-01&hasta=2025-02-28",
          A.token
        );
        expect(res.status, JSON.stringify(res.body)).toBe(200);

        const filas = res.body.data.filas as any[];
        const admin = filas.find((fila) => fila.vendedor?.id === A.adminId);
        const vendedor = filas.find((fila) => fila.vendedor?.id === A.vendedorId);

        expect(admin).toMatchObject({
          cantidadVentas: 1,
          totalVendido: 80,
          unidadesVendidas: 2,
          ganancia: 20,
          ticketPromedio: 80,
        });
        expect(vendedor).toMatchObject({
          cantidadVentas: 1,
          totalVendido: 20,
          unidadesVendidas: 1,
          ganancia: 15,
          ticketPromedio: 20,
        });
        expect(res.body.data.totales).toMatchObject({
          cantidadVentas: 2,
          totalVendido: 100,
          unidadesVendidas: 3,
          ganancia: 35,
          ticketPromedio: 50,
        });
      });
    });

    describe("GET /estadisticas/mis-ventas", () => {
      it("devuelve solo las ventas del usuario del token", async () => {
        const admin = await llamar(
          "get",
          `/estadisticas/mis-ventas?${PERIODO_FEBRERO}`,
          A.token
        );
        expect(admin.status, JSON.stringify(admin.body)).toBe(200);
        expect(admin.body.data).toEqual({
          cantidadVentas: 1,
          totalVendido: 80,
          ticketPromedio: 80,
          unidadesVendidas: 2,
          ultimaVenta: "2025-02-10T15:00:00.000Z",
        });

        const vendedor = await llamar(
          "get",
          `/estadisticas/mis-ventas?${PERIODO_FEBRERO}`,
          A.vendedorToken
        );
        expect(vendedor.status, JSON.stringify(vendedor.body)).toBe(200);
        expect(vendedor.body.data).toEqual({
          cantidadVentas: 1,
          totalVendido: 20,
          ticketPromedio: 20,
          unidadesVendidas: 1,
          ultimaVenta: "2025-02-12T15:00:00.000Z",
        });
      });

      it("ignora un vendedorId ajeno en el query", async () => {
        const res = await llamar(
          "get",
          `/estadisticas/mis-ventas?${PERIODO_FEBRERO}&vendedorId=${A.adminId}`,
          A.vendedorToken
        );
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        expect(res.body.data.totalVendido).toBe(20);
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

      it("el comercio B no ve productos ni inventario de A", async () => {
        const productos = await llamar(
          "get",
          `/estadisticas/productos?${PERIODO}`,
          B.token
        );
        expect(productos.status, JSON.stringify(productos.body)).toBe(200);
        expect(productos.body.data).toEqual([
          {
            productoId: B.productoId,
            nombre: `Producto B ${sufijo}`,
            categoria: `B-${sufijo}`,
            unidades: 1,
            ventas: 500,
            ganancia: 400,
            stock: 100,
          },
        ]);

        const inventario = await llamar(
          "get",
          "/estadisticas/inventario",
          B.token
        );
        expect(inventario.status, JSON.stringify(inventario.body)).toBe(200);
        expect(inventario.body.data).toMatchObject({
          totalProductos: 1,
          normales: 1,
          bajos: 0,
          sinStock: 0,
          valorCosto: 10000,
          valorVenta: 50000,
          margenPotencial: 40000,
        });

        const sinMovimiento = await llamar(
          "get",
          "/estadisticas/sin-movimiento?dias=30",
          B.token
        );
        expect(sinMovimiento.status, JSON.stringify(sinMovimiento.body)).toBe(200);
        expect(sinMovimiento.body.data).toEqual([]);
      });
    });
  }
);
