import fs from "node:fs";

// Qué es cada línea de un DTE, antes de que se convierta en un producto.
//
// Una factura no trae sólo mercadería. Trae el flete, el redondeo del efectivo
// y, a veces, una línea que sí es mercadería pero cuyo nombre no dice cuál.
// Hasta ahora las tres entraban al catálogo igual que una Coca-Cola: 216 líneas
// de flete por $1.367.988 y 37 ajustes de $1 a $3 se volvían productos con
// stock, y como el flete no trae EAN, cada recepción creaba uno nuevo — en el
// catálogo hay 4 "Flete de Mercaderias" distintos, cada uno con stock 1.
//
// LA CLASIFICACIÓN ES POR NOMBRE, y no puede ser de otra manera. Se intentó por
// forma —sin EAN, cantidad siempre 1, precio que varía entre facturas— y esa
// descripción calza igual de bien con "RED BULL TRADICIONAL 12PC LAT250CC", que
// aparece 53 veces con esas tres características y es un producto real. Lo
// mismo con el monto: hay fletes de $193 y fletes de $15.200.
//
// Por eso la lista es corta y literal, anclada al principio del nombre. El
// riesgo de las dos direcciones no es simétrico:
//
//   - Clasificar de más (un producto tratado como cargo) hace desaparecer
//     stock que sí llegó, en silencio.
//   - Clasificar de menos (un cargo tratado como producto) ensucia el catálogo,
//     que es visible y se arregla.
//
// Ante la duda, `producto`. Cada patrón nuevo se agrega con el conteo que lo
// justifica, y se vuelve a correr `scripts/reclasificar-lineas.mjs`.

/** Las clases posibles de una línea. El default es `producto`. */
export const CLASES_LINEA = {
    /** Mercadería con nombre propio: el caso normal, entra a stock. */
    producto: { entraAStock: true, aExcepciones: false },

    /** Flete, despacho: es parte del costo de la compra, pero no es una cosa
     *  que se pueda poner en la góndola ni contar en el inventario. */
    cargo: { entraAStock: false, aExcepciones: false },

    /** Redondeo del efectivo, $1 a $3. Ni producto ni costo relevante. */
    ajuste: { entraAStock: false, aExcepciones: false },

    /** Mercadería de verdad, con un nombre que no identifica nada:
     *  "OFERTA VENDEDOR", 25 veces por $104.481. El stock llegó, así que no se
     *  puede descartar la línea; pero crear un producto llamado "Oferta
     *  Vendedor" tampoco sirve. Va a la cola de excepciones para que una
     *  persona diga qué era. */
    sin_nombre: { entraAStock: false, aExcepciones: true },

    /** Gasto dentro de un proveedor que también trae mercadería: la carne
     *  del almuerzo del personal en Abarrotes Económicos. No es por nombre
     *  sino por proveedor y nombre (deploy/gastos-por-linea.json). */
    gasto: { entraAStock: false, aExcepciones: false },
};

// Varios XML del SII traen la tilde reemplazada por un `?` en el propio
// archivo: en la base están "Administraci?n del Servicio" y "Servicio
// P?blico", no con la ó y la ú. Un patrón que sólo contemple la tilde no
// engancha ninguna de las 79 líneas, así que las vocales acentuadas se
// escriben como clase de caracteres con el `?` adentro.
const O = "[oó?]";

// Anclados con ^ a propósito: "FLETE DE MERCADERIAS" es un cargo, pero
// "ENVASE PARA FLETE" —si algún día aparece— es una caja que se compra.
const PATRONES = [
    // 216 líneas: 203 "FLETE DE MERCADERIAS" (CCU), 7 "FLETE", 6 "COBRO POR DESPACHO".
    // `servicio de` abarca todo a proposito. Lo destapo ampliar el corpus a
    // 2,5 anos: ASF Logistica cobra "SERVICIO DE ABASTECIMIENT" en factura 33
    // de mercaderia, cantidad 1 y precio fijo, y entraba al catalogo con stock.
    // En 16.362 lineas es el unico nombre que empieza con "servicio", y en el
    // catalogo no hay ni un producto que empiece asi: un minimarket no vende
    // servicios.
    [/^(flete|cobro por despacho|costo de despacho|gasto de despacho|servicio de)\b/i, "cargo"],

    // La boleta de la luz, 79 líneas por $103.850: "Cargo por Servicio
    // Público" (31), "Administración del Servicio" (32) y "Cargo Fondo de
    // Estabilización Ley 21.472" (16). Todas con cantidad 0 y precio 0, que es
    // la huella de un cargo y no de algo que llegó en una caja.
    //
    // Hoy ninguna puede recibirse —viven en documentos de servicio y en
    // boletas, que E1 ya bloquea— pero se clasifican igual: el día que una
    // aparezca en una factura 33 de mercadería, entraría al catálogo. Y en el
    // catálogo no hay un solo producto que empiece con estas palabras.
    [new RegExp(`^(cargo\\b|administraci${O}n del servicio)`, "i"), "cargo"],

    // 37 líneas: "AJUSTE" (22, Don Jere), "AJUSTE SENCILLO" (15). Todas de $1 a $3.
    [/^ajuste\b/i, "ajuste"],

    // 25 líneas en 18 facturas. Exacto, no por prefijo: "OFERTA $1.000" y
    // "MANZANA VERDE OFERTA X KILO" sí nombran lo que llegó.
    [/^oferta vendedor\s*$/i, "sin_nombre"],

    // El nombre de la plantilla del facturador, no del producto: PYA y Sary
    // mandan "Nombre ítem 1", "Nombre ítem 2" (la tilde llega como "?" o como
    // "&iacute;") e "Item Manual", sin código. Con la clave por nombre, todo lo
    // que compra el local a PYA terminaba en un solo producto. 24 facturas.
    [/^(nombre\s+\S*tem|item\s+manual)\s*\d*\s*$/i, "sin_nombre"],
];

// NO están en la lista, a pesar de que el plan de implementación los enumera
// entre las líneas que "no son un producto". Los datos dicen otra cosa:
//
//   "Oferta $1.000"          7 líneas, todas de DON JERE, supplier_code 1000
//                            fijo, precio unitario siempre 840,3361 (= $1.000
//                            con IVA), cantidad variando entre 1 y 3.
//   "PROMO SURTIDO CARRITO"  1 línea, mismo proveedor, supplier_code 375,
//                            precio 420,1681 (= $500 con IVA).
//
// Código de proveedor estable + precio estable + cantidad variable es la firma
// de un SKU, no la de un cargo: un flete no tiene código y su monto cambia en
// cada factura. Son productos con nombre feo, que es un problema de F1
// (nombrado), no de F0. Marcarlos como cargo haría desaparecer mercadería que
// sí llegó — el error que esta lista existe para no cometer.

/**
 * Qué es esta línea. Devuelve la clave de `CLASES_LINEA`.
 *
 * Un nombre vacío es `sin_nombre`, no `producto`: llegó algo y no sabemos qué,
 * que es exactamente el caso que una persona tiene que mirar.
 */
export const clasificarLinea = (name, rut = null) => {
    const n = String(name ?? "").trim();
    if (!n) return "sin_nombre";
    if (rut && gastosDe(rut).some((re) => re.test(n))) return "gasto";
    for (const [re, clase] of PATRONES) if (re.test(n)) return clase;
    return "producto";
};

// Las reglas de gasto por línea, por RUT. Se leen una vez del archivo que
// viaja con la instalación; sin archivo, no hay reglas.
let reglasGasto = null;
const gastosDe = (rut) => {
    if (!reglasGasto) {
        reglasGasto = new Map();
        try {
            const archivo = new URL("../../deploy/gastos-por-linea.json", import.meta.url);
            for (const r of JSON.parse(fs.readFileSync(archivo, "utf8")).reglas || []) {
                const k = String(r.rut).toUpperCase();
                if (!reglasGasto.has(k)) reglasGasto.set(k, []);
                reglasGasto.get(k).push(new RegExp(r.patron, "i"));
            }
        } catch (e) {
            if (e.code !== "ENOENT") throw e;
        }
    }
    return reglasGasto.get(String(rut).toUpperCase()) || [];
};

/** ¿Esta línea puede sumar stock y fijar costo de un producto? */
export const lineaEntraAStock = (clase) =>
    CLASES_LINEA[clase]?.entraAStock === true;

/** ¿Esta línea necesita que una persona la mire antes de poder recibirla? */
export const lineaVaAExcepciones = (clase) =>
    CLASES_LINEA[clase]?.aExcepciones === true;

/** Por qué esta línea no entra a stock, en palabras que sirvan en pantalla. */
export const motivoNoEsProducto = (clase) => ({
    cargo: "es un cargo de la factura (flete, despacho o servicio), no mercadería",
    ajuste: "es un ajuste de redondeo del efectivo",
    sin_nombre: "el nombre no identifica ningún producto: hay que decir qué llegó",
}[clase] ?? null);
