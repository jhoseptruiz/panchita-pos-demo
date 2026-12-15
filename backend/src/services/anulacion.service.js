// E2 · Una nota de crédito que anula una factura ya recibida tiene que
// devolver el stock que esa factura metió.
//
// Antes de esto la anulación era un solo UPDATE que ponía `status = 'anulado'`
// y nada más. Sobre una factura `pendiente` eso alcanza —nunca entró nada—,
// pero sobre una `procesado` el stock ya está sumado, el costo ya se fijó y la
// orden de compra ya existe: marcarla anulada sólo apaga el cartel y deja la
// mercadería fantasma adentro del inventario.
//
// Hoy el bug es latente: las 25 notas de crédito con CodRef=1 del corpus
// llegaron todas antes de que nadie recibiera la factura. Se vuelve real en el
// orden de producción, que es el inverso: la factura llega con la mercadería y
// se recibe en el momento, y la nota de crédito aparece días después.
import { registerMovement } from "./stockMovement.service.js";

/**
 * Devuelve el stock que metió una recepción.
 *
 * No borra el movimiento original: registra uno compensatorio. El historial de
 * lo que pasó es justo lo que estamos construyendo, y una recepción que
 * después se anuló es un hecho, no un error de tipeo.
 */
const revertirRecepcion = async (manager, orig, nc) => {
    const detalle = { productos: 0, unidades: 0, noAlcanzo: [] };
    if (!orig.purchase_order_id) return detalle;

    // D4. Si la factura cubrió un pedido hecho a mano, ese pedido recibe
    // varias facturas: lo que se devuelve es sólo lo que entró con ÉSTA (sus
    // movimientos de stock), y el pedido sigue vivo con eso otra vez por llegar.
    const [orden] = await manager.query(
        `SELECT source FROM purchase_orders WHERE id = $1`, [orig.purchase_order_id]);
    const esPedido = orden?.source === "manual";

    // Agrupado por producto, no por línea. Un mismo producto puede venir en
    // varias líneas de la misma factura (una Coca-Cola llegó en tres), y ahí
    // `p.stock` se lee una sola vez para todas: la segunda fila restaría contra
    // un stock rancio. Sumando primero, cada producto se toca una vez y con el
    // valor real.
    const items = esPedido
        ? await manager.query(
            `SELECT m.product_id, SUM(m.quantity_change) AS quantity_received, p.stock, p.name
               FROM stock_movements m
               JOIN products p ON p.id = m.product_id
              WHERE m.reference_id = $1 AND m.reason = 'compra'
              GROUP BY m.product_id, p.stock, p.name
             HAVING SUM(m.quantity_change) > 0`,
            [orig.id])
        : await manager.query(
            `SELECT poi.product_id, SUM(poi.quantity_received) AS quantity_received,
                    p.stock, p.name
               FROM purchase_order_items poi
               JOIN products p ON p.id = poi.product_id
              WHERE poi.purchase_order_id = $1 AND poi.quantity_received > 0
              GROUP BY poi.product_id, p.stock, p.name`,
            [orig.purchase_order_id]);

    for (const it of items) {
        const entraron = Number(it.quantity_received);
        const hay = Number(it.stock);

        // `products.stock` tiene CHECK (stock >= 0). Si entraron 10 y ya se
        // vendieron 8, restar 10 no es "dejar -8": es reventar la transacción
        // entera de ingesta por un documento. Se devuelve lo que queda y la
        // diferencia se reporta — esas unidades se vendieron de verdad, y que
        // salieran de una factura anulada es información, no un descuadre.
        const aDevolver = Math.min(entraron, hay);
        if (aDevolver < entraron) {
            detalle.noAlcanzo.push({
                producto: it.name, entraron, devueltas: aDevolver,
                faltan: Number((entraron - aDevolver).toFixed(3)),
            });
        }
        if (aDevolver <= 0) continue;

        await manager.query(
            `UPDATE products SET stock = stock - $1 WHERE id = $2`, [aDevolver, it.product_id]);
        await registerMovement(
            it.product_id, -aDevolver, "anulacion", nc.id, null,
            `NC ${nc.folio} anula DTE ${orig.doc_type}-${orig.folio}`, manager);

        detalle.productos++;
        detalle.unidades += aDevolver;
    }

    if (esPedido) {
        // Lo que trajo esta factura vuelve a estar por llegar en el pedido.
        for (const it of items) {
            await manager.query(
                `UPDATE purchase_order_items
                    SET quantity_received = GREATEST(0, quantity_received - $3)
                  WHERE id = (SELECT id FROM purchase_order_items
                               WHERE purchase_order_id = $1 AND product_id = $2
                               ORDER BY quantity_received DESC LIMIT 1)`,
                [orig.purchase_order_id, it.product_id, Number(it.quantity_received)]);
        }
        const [doc] = await manager.query(`SELECT total_amount FROM dte_documents WHERE id = $1`, [orig.id]);
        // Sin movimientos propios, la factura sólo había valorizado un pedido
        // recibido a mano: vuelve a recibido, esperando su factura.
        const vuelveA = items.length === 0 ? "recibido" : "ordenado";
        await manager.query(
            `UPDATE purchase_orders
                SET status = CASE WHEN status = 'valorizado' THEN $4::varchar ELSE status END,
                    is_valued = CASE WHEN status = 'valorizado' THEN false ELSE is_valued END,
                    actual_cost = GREATEST(0, COALESCE(actual_cost, 0) - $2),
                    notes = concat_ws(' · ', notes, $3::text)
              WHERE id = $1`,
            [orig.purchase_order_id, Number(doc?.total_amount) || 0,
             `NC ${nc.folio} anuló DTE ${orig.doc_type}-${orig.folio}`, vuelveA]);
        return detalle;
    }

    // La orden queda cancelada, no borrada: el proveedor facturó y después
    // anuló, y eso tiene que poder verse.
    await manager.query(
        `UPDATE purchase_orders SET status = 'cancelado' WHERE id = $1`, [orig.purchase_order_id]);

    return detalle;
};

/**
 * Aplica las anulaciones por nota de crédito (CodRef = 1).
 *
 * El enlace viene explícito en el XML de la NC, así que no hace falta
 * intervención humana para saber qué documento anula.
 *
 * @returns {Promise<object>} { anuladas, revertidas, productos, unidades, noAlcanzo }
 */
export const anularPorNotasCredito = async (manager) => {
    const resumen = { anuladas: 0, revertidas: 0, productos: 0, unidades: 0, noAlcanzo: [] };

    // DISTINCT ON: un documento se anula una sola vez. Hoy no hay ninguno con
    // dos notas de crédito CodRef=1 encima, pero si lo hubiera el bucle
    // revertiría el mismo stock dos veces — que es exactamente el tipo de
    // error que este arreglo existe para evitar. Se queda con la NC más
    // antigua, que es la que efectivamente lo anuló.
    const pares = await manager.query(
        `SELECT DISTINCT ON (orig.id)
                nc.id AS nc_id, nc.folio AS nc_folio,
                orig.id, orig.doc_type, orig.folio, orig.status, orig.purchase_order_id
           FROM dte_documents nc
           JOIN dte_documents orig
             ON orig.issuer_rut = nc.issuer_rut
            AND orig.doc_type   = nc.ref_doc_type
            AND orig.folio      = nc.ref_folio
          WHERE nc.doc_type = 61 AND nc.ref_code = 1
            AND orig.status <> 'anulado'
          ORDER BY orig.id, nc.issue_date, nc.folio`);

    for (const p of pares) {
        const orig = { id: p.id, doc_type: p.doc_type, folio: p.folio, purchase_order_id: p.purchase_order_id };
        const nc = { id: p.nc_id, folio: p.nc_folio };

        // Sólo una factura ya recibida tiene algo que devolver.
        if (p.status === "procesado") {
            const d = await revertirRecepcion(manager, orig, nc);
            resumen.revertidas++;
            resumen.productos += d.productos;
            resumen.unidades += d.unidades;
            resumen.noAlcanzo.push(...d.noAlcanzo);
        }

        await manager.query(
            `UPDATE dte_documents SET status = 'anulado' WHERE id = $1`, [orig.id]);
        resumen.anuladas++;
    }

    return resumen;
};
