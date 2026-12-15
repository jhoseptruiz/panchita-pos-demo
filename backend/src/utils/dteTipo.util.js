// Qué significa cada tipo de DTE, en un solo lugar.
//
// El número del SII decide todo: una nota de crédito (61) no es una compra,
// aunque venga del mismo proveedor, traiga las mismas líneas y se vea igual en
// la bandeja. Sin este filtro, darle "Confirmar recepción" a una NC sumaba
// stock y fijaba costos como si fuera una factura — al revés de lo que la NC
// dice que pasó.
//
// Las boletas (39/41) sí son compras reales, pero NO entran a stock por acá:
// en una boleta el monto de la línea viene con IVA incluido, mientras que en
// una factura viene neto. El parser calcula el costo como
// `(lineAmount + otherTaxAmount) / quantity`, así que recibir una boleta
// metería el costo inflado ~19% sin que nada lo delate. Son 8 documentos de
// $1.000 a $14.420 en 18 meses: no vale ensuciar el costo del catálogo por eso.

/** Tipos de DTE que el módulo conoce. `entraAStock` = se puede recibir. */
export const TIPOS_DTE = {
    33: { nombre: "Factura electrónica", entraAStock: true },
    34: { nombre: "Factura exenta", entraAStock: true },
    46: { nombre: "Factura de compra", entraAStock: true },
    52: { nombre: "Guía de despacho", entraAStock: true },
    39: { nombre: "Boleta", entraAStock: false, motivo: "una boleta trae los montos con IVA incluido: el costo entraría inflado" },
    41: { nombre: "Boleta exenta", entraAStock: false, motivo: "una boleta trae los montos con IVA incluido: el costo entraría inflado" },
    56: { nombre: "Nota de débito", entraAStock: false, motivo: "corrige el monto de una factura, no trae mercadería" },
    61: { nombre: "Nota de crédito", entraAStock: false, motivo: "devuelve o corrige una factura: recibirla sumaría stock que no llegó" },
};

/** Los tipos que entran a stock, para filtrar en SQL. */
export const TIPOS_QUE_ENTRAN_A_STOCK = Object.keys(TIPOS_DTE)
    .filter((t) => TIPOS_DTE[t].entraAStock)
    .map(Number);

export const nombreTipo = (docType) =>
    TIPOS_DTE[Number(docType)]?.nombre ?? `Tipo ${docType}`;

/**
 * ¿Este documento puede recibirse contra stock?
 *
 * Un tipo desconocido devuelve false: si aparece un documento que nadie
 * previó, que quede fuera de la bandeja es reversible; que entre a stock con
 * el costo mal calculado, no.
 */
export const entraAStock = (docType) =>
    TIPOS_DTE[Number(docType)]?.entraAStock === true;

/** Por qué no se puede recibir, en palabras que sirvan en pantalla. */
export const motivoNoEntraAStock = (docType) => {
    const t = TIPOS_DTE[Number(docType)];
    if (!t) return `Tipo de documento ${docType} desconocido: no entra a stock`;
    return `Es una ${t.nombre.toLowerCase()} — ${t.motivo}`;
};
