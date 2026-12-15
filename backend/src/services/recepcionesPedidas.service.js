// Las recepciones que una cajera confirmó en el teléfono (Recibir, en
// Consultas). Consultas sólo deja la decisión en recepciones_pedidas
// (migration_v22); quien recibe es la caja, con el mismo quickReceiveFromDte
// de su botón Recibir: pedidos, guías, costos, precios y productos nuevos
// siguen con las reglas de siempre, en un solo lugar.
//
// La caja escucha el aviso de la base (LISTEN recepciones) y aplica al tiro.
// Si no estaba escuchando (se reinició, se cortó la conexión), las encuentra
// al arrancar y en la revisión de cada minuto. Por la misma conexión escucha
// los pedidos tomados en el teléfono (LISTEN pedidos), para imprimir su ticket
// de producción (ticketsPedidos.service.js).
import { AppDataSource } from "../config/dataSource.js";
import { quickReceiveFromDte } from "./quickReceive.service.js";
import { logAction } from "./log.service.js";
import { imprimirTicketsPendientes } from "./ticketsPedidos.service.js";

const CADA_CUANTO = 60 * 1000;
/** Una que quedó «aplicando» más que esto es de una caja que se cayó a la mitad. */
const ABANDONADA = "5 minutes";

let trabajando = false;
let otraVuelta = false;

/**
 * Toma una pedida y la aplica. «Tomar» es un UPDATE condicional: aunque haya
 * dos cajas (o dos vueltas) a la vez, una sola la aplica.
 */
const aplicarUna = async () => {
    const [r] = await AppDataSource.query(
        `UPDATE recepciones_pedidas SET estado = 'aplicando', tomada_at = now()
          WHERE id = (SELECT id FROM recepciones_pedidas WHERE estado = 'pedida'
                       ORDER BY pedido_at LIMIT 1 FOR UPDATE SKIP LOCKED)
          RETURNING id, dte_document_id, overrides, pedido_por`);
    const fila = Array.isArray(r) ? r[0] : r;
    if (!fila) return false;

    try {
        const resumen = await quickReceiveFromDte(fila.dte_document_id, {
            userId: fila.pedido_por, overrides: fila.overrides || {}, crearFaltantes: true,
        });
        await AppDataSource.query(
            `UPDATE recepciones_pedidas SET estado = 'aplicada', aplicada_at = now(), resultado = $2 WHERE id = $1`,
            [fila.id, JSON.stringify(resumen)]);
        const [quien] = fila.pedido_por ? await AppDataSource.query(
            `SELECT trim(concat_ws(' ', first_name, last_name)) AS nombre FROM employees WHERE id = $1`, [fila.pedido_por]) : [];
        await logAction(fila.pedido_por, quien?.nombre ?? "Consultas", "DTE_RECEIVE",
            `Recibió un DTE desde el teléfono: ${resumen.lineas} líneas, ${resumen.productosCreados} productos creados, ` +
            `${resumen.costosActualizados} costos actualizados${resumen.faltantes ? `, ${resumen.faltantes} con faltante` : ""}`);
    } catch (err) {
        // Lo que quickReceive rechaza (ya recibida, anulada, un gasto) se le
        // muestra a la cajera tal cual; puede volver a pedirla si corresponde.
        await AppDataSource.query(
            `UPDATE recepciones_pedidas SET estado = 'fallo', aplicada_at = now(), error = $2 WHERE id = $1`,
            [fila.id, String(err.message || err).slice(0, 500)]);
        if (!/ya fue recibido|ya entró|anulado|servicio|gasto|instalación|no tiene líneas/i.test(err.message)) {
            console.error(`Recepción pedida ${fila.id}: ${err.stack || err.message}`);
        }
    }
    return true;
};

/** Aplica todas las pedidas, de a una. Si llega un aviso mientras trabaja, da otra vuelta. */
export const aplicarRecepcionesPedidas = async () => {
    if (trabajando) { otraVuelta = true; return; }
    trabajando = true;
    try {
        do {
            otraVuelta = false;
            // Las que una caja dejó a medias: si la factura quedó recibida, se
            // aplicaron; si no, vuelven a la cola (quickReceive es una sola
            // transacción, así que no hay recepciones a medias).
            await AppDataSource.query(
                `UPDATE recepciones_pedidas r
                    SET estado = CASE WHEN d.status = 'procesado' THEN 'aplicada' ELSE 'pedida' END,
                        aplicada_at = CASE WHEN d.status = 'procesado' THEN now() END
                   FROM dte_documents d
                  WHERE d.id = r.dte_document_id AND r.estado = 'aplicando'
                    AND r.tomada_at < now() - interval '${ABANDONADA}'`);
            while (await aplicarUna()) { /* la siguiente */ }
        } while (otraVuelta);
    } catch (err) {
        // Sin la v22 (base de antes de instalar Consultas v2) no hay cola: nada que hacer.
        if (err.code !== "42P01") console.error(`Recepciones pedidas: ${err.message}`);
    } finally {
        trabajando = false;
    }
};

let escucha = null;

/** Escucha los avisos de la base. Si la conexión se corta, la revisión de cada minuto la vuelve a abrir. */
const escuchar = async () => {
    if (escucha) return;
    try {
        const cliente = await AppDataSource.driver.master.connect();
        escucha = cliente;
        cliente.on("notification", (n) => {
            if (n.channel === "recepciones") aplicarRecepcionesPedidas();
            if (n.channel === "pedidos") imprimirTicketsPendientes();
        });
        cliente.on("error", () => {
            try { cliente.release(true); } catch { /* ya estaba cerrada */ }
            escucha = null;
        });
        await cliente.query("LISTEN recepciones");
        await cliente.query("LISTEN pedidos");
    } catch (err) {
        if (escucha) { try { escucha.release(true); } catch { /* ídem */ } }
        escucha = null;
        console.error(`Recepciones pedidas: no se pudo escuchar la base (${err.message}); se revisa cada minuto.`);
    }
};

/** Al arrancar la caja: escuchar, aplicar e imprimir lo que quedó pendiente, y revisar cada minuto. */
export const iniciarRecepcionesPedidas = () => {
    escuchar().then(() => { aplicarRecepcionesPedidas(); imprimirTicketsPendientes(); });
    setInterval(() => { escuchar(); aplicarRecepcionesPedidas(); imprimirTicketsPendientes(); }, CADA_CUANTO).unref();
};
