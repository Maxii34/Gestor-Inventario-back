const CAMPOS_DE_COSTO = new Set([
  "precioCompra",
  "precioCompraPaquete",
  "costoUnitario",
]);

export const mapearRespuestaPorRol = <T>(valor: T, rol?: string): T => {
  if (rol === "ADMIN") {
    return valor;
  }

  const mapear = (dato: unknown): unknown => {
    if (Array.isArray(dato)) {
      return dato.map(mapear);
    }

    if (dato === null || typeof dato !== "object") {
      return dato;
    }

    const prototipo = Object.getPrototypeOf(dato);
    if (prototipo !== Object.prototype && prototipo !== null) {
      return dato;
    }

    return Object.fromEntries(
      Object.entries(dato)
        .filter(([clave]) => !CAMPOS_DE_COSTO.has(clave))
        .map(([clave, contenido]) => [clave, mapear(contenido)])
    );
  };

  return mapear(valor) as T;
};
