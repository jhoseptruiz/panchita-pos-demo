// D4 · ¿Qué pedido cubre esta factura?
//
// El pedido es una intención y la factura es un hecho. Antes, recibir una
// factura creaba siempre una orden nueva, y el pedido que se había hecho a ese
// proveedor quedaba "ordenado" para siempre: dos órdenes para una compra, y lo
// pedido contando como "en camino" aunque ya hubiera llegado. Ahora la factura
// se engancha al pedido abierto de su proveedor y lo va cubriendo (D2): muchas
// facturas o guías → un pedido (dte_documents.purchase_order_id).
//
// Con confianza baja NO se engancha: la factura entra suelta, como antes. Un
// enganche errado mueve cantidades en el pedido equivocado, y eso es peor que
// no enganchar.
import { lineaEntraAStock } from "../utils/dteLinea.util.js";

/** Los proveedores redondean: lo recibido dentro de un 2% de lo pedido da la línea por cubierta. */
export const TOLERANCIA = 0.02;

/** Estados en que un pedido todavía espera mercadería o su factura. */
export const ESTADOS_ABIERTOS = ["ordenado", "recibido"];

/**
 * Los productos a los que va la factura, con lo seguro de Rec1: el vínculo
 * aprendido o el EAN. Lo que nacería nuevo no puede estar en un pedido.
 */
const productosDeLaFactura = async (manager, lineas) => {
    const ids = new Set();
    const eans = [];
    for (const l of lineas) {
        if (!lineaEntraAStock(l.line_class)) continue;
        if (l.product_id && (l.match_method === "codigo" || l.match_method === "ean")) ids.add(l.product_id);
        else if (l.ean13) eans.push(l.ean13);
    }
    if (eans.length) {
        const filas = await manager.query(
            `SELECT id FROM products WHERE code = ANY($1::varchar[])`, [eans]);
        for (const f of filas) ids.add(f.id);
    }
    return ids;
};

/**
 * El pedido abierto que cubre esta factura, o null.
 *
 * Mismo proveedor, hecho a más tardar el día después de emitida la factura
 * (la factura de una entrega no puede ser anterior al pedido, salvo por la
 * zona horaria), y con al menos un producto en común. Si hay varios, gana el
 * que más productos comparte; con empate, el más reciente; si también empatan
 * en fecha, no se engancha.
 *
 * @returns {Promise<null | {id, status, order_date, comunes, pedidos}>}
 */
export const pedidoQueCubre = async (manager, doc, lineas) => {
    if (!doc?.supplier_id) return null;
    const candidatos = await manager.query(
        `SELECT po.id, po.status, po.order_date,
                array_agg(DISTINCT poi.product_id::text) AS productos
           FROM purchase_orders po
           JOIN purchase_order_items poi ON poi.purchase_order_id = po.id
          WHERE po.supplier_id = $1
            AND po.source = 'manual'
            AND po.status = ANY($2)
            AND po.order_date::date <= $3::date + 1
          GROUP BY po.id`,
        [doc.supplier_id, ESTADOS_ABIERTOS, doc.issue_date]);
    if (candidatos.length === 0) return null;

    const enFactura = await productosDeLaFactura(manager, lineas);
    const conComunes = candidatos
        .map((c) => ({ ...c, comunes: c.productos.filter((p) => enFactura.has(p)).length, pedidos: c.productos.length }))
        .filter((c) => c.comunes > 0)
        .sort((a, b) => b.comunes - a.comunes || new Date(b.order_date) - new Date(a.order_date));
    if (conComunes.length === 0) return null;

    const [primero, segundo] = conComunes;
    if (segundo && segundo.comunes === primero.comunes &&
        new Date(segundo.order_date).getTime() === new Date(primero.order_date).getTime()) return null;

    const { productos, ...pedido } = primero;
    return pedido;
};

/**
 * Suma a una línea del pedido lo que trajo la factura. Si el producto no
 * estaba pedido (otra marca, algo de más), entra como línea extra con pedido =
 * lo facturado, igual que en una orden que nace de factura: así se ve en el
 * pedido sin inflar lo que queda por llegar.
 */
export const sumarAlPedido = async (manager, { pedidoId, productId, unidades, facturadas, costoUnitario, pack }) => {
    const r = await manager.query(
        `UPDATE purchase_order_items
            SET quantity_received = quantity_received + $3,
                cost_unit_final = $4
          WHERE id = (SELECT id FROM purchase_order_items
                       WHERE purchase_order_id = $1 AND product_id = $2
                       ORDER BY quantity_ordered - quantity_received DESC LIMIT 1)
          RETURNING id`,
        [pedidoId, productId, unidades, costoUnitario]);
    const filas = Array.isArray(r) && r.length === 2 && Array.isArray(r[0]) ? r[0] : r;
    if (filas.length > 0) return "pedido";
    const pedidas = Math.max(Number(facturadas) || 0, Number(unidades) || 0);
    if (!(pedidas > 0)) return null;
    await manager.query(
        `INSERT INTO purchase_order_items (purchase_order_id, product_id, quantity_ordered,
                                           quantity_received, cost_price_at_purchase,
                                           pack_factor, cost_unit_final)
         VALUES ($1, $2, $3, $4, $5, $6, $5)`,
        [pedidoId, productId, pedidas, unidades, costoUnitario, pack]);
    return "extra";
};

/** Los productos que tiene un pedido, para saber qué líneas de la factura ya estaban pedidas. */
export const productosDelPedido = async (manager, pedidoId) =>
    new Set((await manager.query(
        `SELECT DISTINCT product_id::text AS id FROM purchase_order_items WHERE purchase_order_id = $1`,
        [pedidoId])).map((f) => f.id));

/**
 * Después de cada factura enganchada: si ya llegó todo, el pedido queda
 * valorizado (por pagar); si falta algo, sigue ordenado y lo que falta sigue
 * "en camino". Un pedido que nunca termina de llegar NO se cierra solo:
 * cerrarlo escondería a un proveedor que no entregó.
 */
export const actualizarPedido = async (manager, { pedidoId, estadoAntes, totalFactura, nota }) => {
    const [{ faltan }] = await manager.query(
        `SELECT COUNT(*) FILTER (WHERE quantity_received < quantity_ordered * (1 - $2::numeric))::int AS faltan
           FROM purchase_order_items WHERE purchase_order_id = $1`, [pedidoId, TOLERANCIA]);
    // Uno recibido a mano ya tenía su stock: con la factura sólo le faltaba el costo.
    const estado = faltan === 0 || estadoAntes === "recibido" ? "valorizado" : "ordenado";
    await manager.query(
        `UPDATE purchase_orders
            SET status = $2::varchar, is_valued = ($2::varchar = 'valorizado'),
                actual_cost = COALESCE(actual_cost, 0) + $3,
                notes = concat_ws(' · ', notes, $4::text)
          WHERE id = $1`,
        [pedidoId, estado, Number(totalFactura) || 0, nota]);
    return { estado, faltan };
};
