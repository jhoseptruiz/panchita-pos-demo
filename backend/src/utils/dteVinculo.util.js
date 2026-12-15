// Con qué se recuerda que un SKU del proveedor es tal producto del catálogo.
//
// Lo normal es el código del proveedor. Pero muchos proveedores chicos facturan
// sin código —los quesos de Negrete aparecen 137 veces y ninguna trae uno— y
// esas líneas no tenían con qué recordarse: se resolvían a mano una vez y a la
// factura siguiente volvían a la cola.
//
// Para esas se usa el nombre, prefijado para que nunca choque con un código
// real. Es seguro porque la clave incluye al proveedor, y dentro de un mismo
// proveedor el nombre identifica el producto: medido, sólo el 1,9% de los pares
// (proveedor, código) tiene más de un nombre asociado.
//
// Vive en utils y no en dteMatching.service.js aunque sea ahí donde más se use:
// ese servicio importa dte.service.js para deducir el pack, que a su vez pide
// fast-xml-parser. El host no tiene esa dependencia (el parser corre dentro del
// contenedor), así que importar el servicio desde quickReceive arrastraba el
// parser de XML a la suite de tests y las tres suites dejaban de cargar.

/**
 * @param {{supplierCode?: string|null, name?: string|null}} linea
 * @returns {string} la clave con la que se guarda y se busca el vínculo
 */
export const claveDeVinculo = (linea) =>
    linea.supplierCode || `nombre:${String(linea.name ?? "").trim().toLowerCase()}`;
