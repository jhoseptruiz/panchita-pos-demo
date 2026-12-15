// D7 · La factura y su pedido, juntos.
//
// Cuando una factura cubre un pedido (D4), lo que trae y el sistema no
// reconoce se propone contra lo que falta del pedido: el pedido dice qué se
// esperaba. No se vincula solo —el parecido de nombre no cuenta (Rec1)—: lo
// confirma quien recibe, con el pedido a la vista, y al confirmar quickReceive
// aprende el vínculo con su pack. La factura siguiente ya se reconoce sola.
//
// Sin esto, BAT factura "1020 Kent Neo B2K Azul 10s" con un código que el
// sistema no conoce, nace un pendiente duplicado y el stock queda donde la caja
// nunca lo pregunta: BAT no manda EAN.
import { tokenizar } from "./dteMatching.service.js";
import { multiplicadores } from "../utils/capasFusion.util.js";
import { TOLERANCIA } from "./pedidoFactura.service.js";

/** Lo que traen las cajas y los cartones: para redondear la estimación. */
const PACKS = [1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 16, 18, 20, 24, 25, 30, 36, 40, 48, 50, 60, 72,
               100, 120, 144, 180, 200, 240, 300, 360];

/** Desde aquí una propuesta por nombre se muestra; por debajo, sólo queda en la lista. */
const UMBRAL_PROPUESTA = 0.34;

const jaccard = (a, b) => {
    if (!a.size || !b.size) return 0;
    let inter = 0;
    for (const t of a) if (b.has(t)) inter++;
    return inter / (a.size + b.size - inter);
};

/** Las líneas del pedido: lo pedido, lo que ya llegó con otras facturas y el producto. */
export const itemsDelPedido = (manager, pedidoId) => manager.query(
    `SELECT poi.product_id, trim(p.name) AS nombre, p.code,
            p.cost_price::float AS costo, p.selling_price::float AS precio,
            SUM(poi.quantity_ordered)::float AS pedido, SUM(poi.quantity_received)::float AS recibido
       FROM purchase_order_items poi JOIN products p ON p.id = poi.product_id
      WHERE poi.purchase_order_id = $1 AND poi.quantity_ordered > 0
      GROUP BY poi.product_id, p.name, p.code, p.cost_price, p.selling_price
      ORDER BY trim(p.name)`, [pedidoId]);

/**
 * Cuánto cuesta una unidad respecto de su precio de venta en este proveedor,
 * aprendido de lo que ya se le reconoció con certeza (vínculo o EAN). En BAT es
 * ~0,93 del precio sugerido; en otros, ~0,6 del precio de venta. Con eso se
 * estima el pack sin suponer un margen fijo: deducirPackFactor busca el 35%, y
 * en cigarros el margen es 7% (por eso proponía 30 donde el cartón trae 20).
 * Las líneas de una fusión (match 'fusion') no cuentan: su costo no se
 * recalculó con el pack nuevo.
 */
export const relacionDelProveedor = async (manager, supplierId) => {
    if (!supplierId) return null;
    const filas = await manager.query(
        `SELECT l.unit_cost_final::float / COALESCE(NULLIF(l.suggested_price, 0), p.selling_price)::float AS k
           FROM dte_document_lines l
           JOIN dte_documents d ON d.id = l.dte_document_id
           JOIN products p ON p.id = l.product_id
          WHERE d.supplier_id = $1 AND l.match_method IN ('codigo', 'ean')
            AND l.unit_cost_final > 0 AND COALESCE(NULLIF(l.suggested_price, 0), p.selling_price) > 0
          ORDER BY d.issue_date DESC LIMIT 30`, [supplierId]);
    const ks = filas.map((f) => Number(f.k)).filter((k) => k > 0.2 && k < 1.5).sort((a, b) => a - b);
    return ks.length >= 2 ? ks[Math.floor(ks.length / 2)] : null;
};

/**
 * Cuántas unidades del producto trae una de la factura.
 *   crudo       costo de una unidad tal como viene en la factura (sin dividir)
 *   referencia  precio sugerido de la línea, o el de venta del producto
 *   k           relacionDelProveedor; sin ella, la relación con el costo del catálogo
 */
export const sugerirPack = ({ crudo, referencia, k, costo, nombreLinea }) => {
    let estimado = null, por = null;
    if (k && referencia > 0) { estimado = crudo / (k * referencia); por = "lo que cobra este proveedor"; }
    else if (costo > 0) { estimado = crudo / costo; por = "el costo del catálogo"; }
    if (!(estimado > 1.4)) return { pack: 1, por };
    const delNombre = multiplicadores(nombreLinea).find((n) => Math.abs(estimado / n - 1) <= 0.2);
    if (delNombre) return { pack: delNombre, por: `${por} y el nombre` };
    const cerca = PACKS.filter((n) => Math.abs(estimado / n - 1) <= 0.12)
        .sort((a, b) => Math.abs(estimado / a - 1) - Math.abs(estimado / b - 1))[0];
    return { pack: cerca ?? Math.max(1, Math.round(estimado)), por };
};

/** Qué tan probable es que la línea sea ese producto del pedido. */
const puntaje = (linea, item) => {
    // BAT antepone al nombre los 4 últimos dígitos del código de barras de la
    // cajetilla: "1020 Kent Neo B2K Azul 10s" es el 7802 1020 del catálogo.
    const pre = String(linea.name || "").match(/^\s*(\d{4})\s/);
    if (pre && /^\d{8,14}$/.test(item.code || "") && item.code.endsWith(pre[1])) {
        return { score: 1, razon: `El código de barras termina en ${pre[1]}, igual que el inicio del nombre en la factura.` };
    }
    const s = jaccard(tokenizar(linea.name), tokenizar(item.nombre));
    return { score: s, razon: s >= UMBRAL_PROPUESTA ? "Nombre similar." : null };
};

/**
 * Junta la factura con su pedido: a cada línea del pedido le pone cuánto trae
 * esta factura de lo ya reconocido, y a cada línea que nacería nueva, las
 * líneas del pedido que todavía faltan como opciones, con el pack sugerido y la
 * mejor como propuesta si se parece lo suficiente. Una línea del pedido se
 * propone para una sola línea de la factura: la que más se le parece.
 *
 * Anota doc.lineas en el lugar (opciones, propuesta) y devuelve los items.
 */
export const juntarConPedido = async (manager, doc, pedidoId, { proponer = true } = {}) => {
    const items = await itemsDelPedido(manager, pedidoId);
    const porProducto = new Map(items.map((it) => [it.product_id, { ...it, en_factura: 0 }]));
    for (const l of doc.lineas) {
        if (l.va_a !== "producto" || !porProducto.has(l.product_id)) continue;
        porProducto.get(l.product_id).en_factura += Number(l.quantity) * (Number(l.pack_factor) || 1);
    }
    const resultado = [...porProducto.values()];
    if (!proponer) return resultado;

    const faltan = resultado.filter((it) => it.recibido + it.en_factura < it.pedido * (1 - TOLERANCIA));
    const sueltas = doc.lineas.filter((l) => l.va_a === "nuevo");
    if (!faltan.length || !sueltas.length) return resultado;

    const k = await relacionDelProveedor(manager, doc.supplier_id);
    const pares = [];
    for (const l of sueltas) {
        const crudo = Number(l.unit_cost_final) * (Number(l.pack_factor) || 1);
        l.opciones = faltan.map((it) => {
            const { score, razon } = puntaje(l, it);
            const referencia = Number(l.suggested_price) > 0 ? Number(l.suggested_price) : it.precio;
            const { pack, por } = sugerirPack({ crudo, referencia, k, costo: it.costo, nombreLinea: l.name });
            return { productId: it.product_id, nombre: it.nombre, pack, packPor: por, score, razon,
                     costoUnitario: crudo > 0 ? crudo / pack : null };
        }).sort((a, b) => b.score - a.score);
        for (const o of l.opciones) if (o.score >= UMBRAL_PROPUESTA) pares.push({ l, o });
    }
    // Cada línea del pedido, para una sola línea de la factura: la más parecida.
    pares.sort((a, b) => b.o.score - a.o.score);
    const usados = new Set();
    for (const { l, o } of pares) {
        if (l.propuesta || usados.has(o.productId)) continue;
        l.propuesta = o;
        usados.add(o.productId);
    }
    return resultado;
};
