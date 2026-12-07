-- Costo del producto al momento de la venta, guardado por renglón.
-- Permite calcular márgenes históricos sin depender del costo actual del producto.

-- AlterTable
ALTER TABLE "DetalleVenta" ADD COLUMN     "costoUnitario" DECIMAL(12,4);

-- CreateIndex
CREATE INDEX "DetalleVenta_comercioId_productoId_idx" ON "DetalleVenta"("comercioId", "productoId");

-- Relleno de ventas anteriores al cambio.
-- APROXIMADO: usa el costo ACTUAL del producto, que puede no ser el que tenía
-- al momento de la venta. Solo completa los renglones que aún no tienen costo.
UPDATE "DetalleVenta" d
SET "costoUnitario" = p."precioCompra"
FROM "Producto" p
WHERE p."id" = d."productoId"
  AND p."comercioId" = d."comercioId"
  AND d."costoUnitario" IS NULL;
