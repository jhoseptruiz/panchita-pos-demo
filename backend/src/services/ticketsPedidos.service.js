// El ticket de producción de los pedidos que la dueña toma en el teléfono
// (Pedidos, en Consultas). Consultas no habla con la impresora: el pedido
// avisa a la caja (NOTIFY pedidos, migration_v23) y la caja lo imprime en la
// térmica con el mismo printProductionTicket de los pedidos tomados acá.
// ticket_impreso_at evita imprimirlo dos veces.
import { AppDataSource } from "../config/dataSource.js";
import { printProductionTicket } from "./print.service.js";

/** Un pedido de más de un día sin ticket ya no se imprime: alguien lo vio en el teléfono. */
const HASTA = "1 day";

let trabajando = false;

export const imprimirTicketsPendientes = async () => {
    if (trabajando) return;
    trabajando = true;
    try {
        const pendientes = await AppDataSource.query(
            `SELECT id FROM customer_orders
              WHERE origen = 'consultas' AND ticket_impreso_at IS NULL AND status <> 'cancelado'
                AND order_date > now() - interval '${HASTA}'
              ORDER BY order_date`);
        for (const { id } of pendientes) {
            // Tomarlo primero: dos vueltas a la vez no lo imprimen dos veces.
            const tomado = await AppDataSource.query(
                `UPDATE customer_orders SET ticket_impreso_at = now() WHERE id = $1 AND ticket_impreso_at IS NULL RETURNING id`, [id]);
            const fila = Array.isArray(tomado[0]) ? tomado[0][0] : tomado[0];
            if (!fila) continue;
            const [pedido] = await AppDataSource.query(
                `SELECT id, customer_name, customer_phone, delivery_date, total_amount, down_payment, notes, motive
                   FROM customer_orders WHERE id = $1`, [id]);
            pedido.items = await AppDataSource.query(
                `SELECT description, quantity::float AS quantity FROM customer_order_items
                  WHERE order_id = $1 ORDER BY group_id NULLS LAST, role`, [id]);
            try {
                await printProductionTicket(pedido);
            } catch (err) {
                // Sin impresora (apagada, sin papel): se suelta para intentar en la próxima vuelta.
                await AppDataSource.query(`UPDATE customer_orders SET ticket_impreso_at = NULL WHERE id = $1`, [id]);
                console.error(`Ticket del pedido ${id}: ${err.message}`);
                break;
            }
        }
    } catch (err) {
        // Sin la v23 no hay pedidos del teléfono: nada que imprimir.
        if (err.code !== "42703" && err.code !== "42P01") console.error(`Tickets de pedidos: ${err.message}`);
    } finally {
        trabajando = false;
    }
};
