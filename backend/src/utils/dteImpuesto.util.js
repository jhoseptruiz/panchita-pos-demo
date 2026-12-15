// Impuestos adicionales del DTE: cuáles son costo y cuáles son IVA.
//
// El parser sumaba al costo todo impuesto adicional de la línea. Para bebidas
// (27, 271) y licores (24, 25, 26) está bien: es costo y no se recupera. Pero
// varios códigos son IVA —de margen de comercialización, anticipado o
// retenido— y no costo: con ellos sumados, un cigarro de BAT (código 14, 19%)
// quedaba con un costo mayor que su precio neto, la regla 8 del aprendizaje lo
// daba por "bajo costo" y los reportes lo mostraban a pérdida. En las facturas
// reales aparecen el 14 (BAT), el 18 (carne) y el 19 (harina).
//
// Códigos del SII (tabla de impuestos adicionales y retenciones).
export const CODIGOS_IVA = new Set([
    14,                 // IVA de margen de comercialización (cigarros)
    15,                 // IVA retenido total
    17, 18, 19,         // IVA anticipado: faenamiento de carne, carne, harina
    30, 31, 32, 33, 34, 36, 37, 38, 39, 41, 47, 48,   // IVA retenido (legumbres, ganado, trigo, arroz…)
    50,                 // IVA de margen de comercialización de prepago
    51,                 // IVA anticipado gas natural
    53,                 // impuesto retenido a suplementeros
]);

export const esImpuestoIva = (codigo) => codigo != null && CODIGOS_IVA.has(Number(codigo));

/** Documentos con montos netos que entran a stock (las boletas vienen con IVA). */
const TIPOS_CON_NETO = new Set([33, 34, 46, 52]);

/**
 * Por cuánto multiplicar el costo de cada línea cuando el documento trae un
 * descuento que no viene en las líneas.
 *
 * Abarrotes Económicos aplica un "Descuento Global" en la cabecera (36 de sus
 * facturas, ~4,7%): las líneas suman más que el neto y el costo quedaba alto
 * justo en el proveedor más grande, y además saltaba entre una factura con
 * descuento y otra sin él. PYA, Fruna y HI-WORK escriben las líneas con IVA
 * (suman el neto × 1,19). En los dos casos el neto de la cabecera es lo que se
 * pagó, así que el descuento se reparte en proporción.
 *
 * Sólo descuentos. Un recargo global (Coca-Cola y Piri cobran así el flete) no
 * se reparte: el costo sigue sin flete, como hasta ahora.
 */
export const factorDescuentoGlobal = ({ docType, netAmount, exemptAmount, lines = [] }) => {
    if (!TIPOS_CON_NETO.has(Number(docType))) return 1;
    const cabecera = Number(netAmount || 0) + Number(exemptAmount || 0);
    const lineas = lines.reduce((s, l) => s + Number(l.lineAmount || 0), 0);
    if (!(cabecera > 0) || !(lineas > cabecera * 1.005)) return 1;
    const factor = cabecera / lineas;
    // Menos de la mitad no es un descuento sino otra cosa (líneas repetidas,
    // una cabecera incompleta): mejor el costo de las líneas que uno inventado.
    return factor >= 0.5 ? factor : 1;
};

/**
 * Lo que cuesta una unidad de la línea tal como viene facturada: el monto más
 * los impuestos adicionales que son costo. null si no hay cantidad.
 */
export const costoUnitarioDeLinea = ({ lineAmount, otherTaxAmount, otherTaxCode, quantity }) => {
    const cantidad = Number(quantity);
    if (!(cantidad > 0) || lineAmount == null) return null;
    const impuesto = esImpuestoIva(otherTaxCode) ? 0 : Number(otherTaxAmount || 0);
    return (Number(lineAmount) + impuesto) / cantidad;
};
