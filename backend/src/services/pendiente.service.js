// Qué hay pedido y todavía no llegó.
//
// El motor de reposición miraba sólo el stock en góndola. Con eso, un pedido
// recién hecho es invisible:
//
//     Stock 2, ROP 8  →  "pedir 14"  →  se hace el pedido
//     Al día siguiente, stock sigue 2  →  "pedir 14" otra vez
//
// Se pide el doble la primera semana, la bodega se llena, y el módulo pierde la
// confianza de quien lo usa. Así murió el módulo de reposición anterior.
//
// SE CALCULA POR CANTIDAD, NO POR ESTADO. La versión vieja preguntaba por
// `status IN ('ordenado','recibido_parcial','pagado_parcial')`, y
// 'recibido_parcial' NO LO ESCRIBE NADIE: purchaseOrder.service.js pone siempre
// 'recibido' cuando entra algo, con un comentario que lo admite. Un pedido del
// que llegó la mitad quedaba como recibido y desaparecía de "en camino"
// llevándose la otra mitad. Restar `quantity_ordered - quantity_received` es
// inmune a que los estados se desincronicen, que es lo que siempre pasa.
import { AppDataSource } from "../config/dataSource.js";

// Un pedido cancelado ya no trae nada, y uno pagado está cerrado. El resto
// sigue vivo mientras le falte cantidad por recibir: un pedido que nunca llegó
// NO se cierra solo, porque cerrarlo escondería a un proveedor que no entregó.
const ESTADOS_MUERTOS = ["cancelado", "pagado"];

/**
 * Unidades pedidas y no recibidas, por producto.
 *
 * Las órdenes creadas por una recepción de DTE quedan fuera a propósito. El
 * pedido es una intención y la factura es un hecho: cuando la orden nace de una
 * factura, la mercadería YA llegó, así que nunca está "en camino". Importa de
 * verdad — una factura que sólo valoriza guías ya recibidas guarda
 * `quantity_received = 0` (el stock entró con las guías), y sin esta exclusión
 * cada una de esas órdenes inflaría el pendiente para siempre.
 *
 * @returns {Promise<Map<string, number>>} productId → unidades en camino
 */
export const obtenerPendientePorProducto = async (manager = AppDataSource) => {
    const filas = await manager.query(
        `SELECT poi.product_id,
                SUM(poi.quantity_ordered - poi.quantity_received)::float AS pendiente
           FROM purchase_order_items poi
           JOIN purchase_orders po ON po.id = poi.purchase_order_id
          WHERE po.status <> ALL($1)
            AND po.source = 'manual'
            AND poi.quantity_ordered > poi.quantity_received
          GROUP BY poi.product_id`,
        [ESTADOS_MUERTOS]);

    return new Map(filas.map((f) => [f.product_id, Number(f.pendiente)]));
};

/** Los productos que tienen algo en camino. */
export const productosEnCamino = async (manager = AppDataSource) =>
    [...(await obtenerPendientePorProducto(manager)).keys()];
