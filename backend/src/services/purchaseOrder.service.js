import { AppDataSource } from "../config/dataSource.js";
import { PurchaseOrder } from "../entities/purchaseOrder.entity.js";
import { PurchaseOrderItem } from "../entities/purchaseOrderItem.entity.js";
import { Product } from "../entities/product.entity.js";
import { In } from "typeorm";
import { calculateSellingPrice } from "./price.service.js";
import { registerMovement } from "./stockMovement.service.js";
import { TOLERANCIA } from "./pedidoFactura.service.js";
import { resumenBandeja, pedidosDeFacturasPorRecibir } from "./dteQuery.service.js";
// El de caja, no el de stock (stockMovement.service.js, importado arriba con este mismo nombre).
import { registerMovement as movimientoDeCaja } from "./cashSession.service.js";
import { validateAdminCredentials } from "./auth.service.js";

/** D7. pedidoId → las facturas por recibir que lo cubren. */
const facturasPorRecibirPorPedido = async () => {
    const porPedido = new Map();
    for (const [docId, p] of await pedidosDeFacturasPorRecibir()) {
        if (!porPedido.has(p.id)) porPedido.set(p.id, []);
        porPedido.get(p.id).push({ id: docId, folio: p.folio });
    }
    return porPedido;
};

const orderRepository = AppDataSource.getRepository(PurchaseOrder);
const itemRepository = AppDataSource.getRepository(PurchaseOrderItem);

export const createOrder = async (data, userId) => {
    const { supplierId, expectedDeliveryDate, notes, items, amountPaid } = data;

    const queryRunner = AppDataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
        // 1. Calcular costo total estimado
        // No se puede ordenar sin costo estimado: el total de la orden es el
        // número con el que se le compra al proveedor.
        const sinCosto = items.filter(i => i.costPrice === null || i.costPrice === undefined || i.costPrice === '' || !Number.isFinite(parseFloat(i.costPrice)));
        if (sinCosto.length > 0) {
            throw new Error(`No se puede crear la orden: ${sinCosto.length} producto(s) sin costo. Indica un costo estimado para cada línea.`);
        }
        const totalCost = items.reduce((sum, item) => sum + (parseFloat(item.costPrice) * parseFloat(item.quantity)), 0);

        // 2. Crear Cabecera
        const newOrder = queryRunner.manager.create(PurchaseOrder, {
            supplier: supplierId ? { id: supplierId } : null,
            createdBy: { id: userId },
            orderDate: new Date(),
            expectedDeliveryDate: expectedDeliveryDate,
            status: 'ordenado',
            totalCost: totalCost,
            amountPaid: amountPaid || 0,
            notes: notes
        });

        const savedOrder = await queryRunner.manager.save(PurchaseOrder, newOrder);

        // 3. Crear Items
        for (const item of items) {
            const newItem = queryRunner.manager.create(PurchaseOrderItem, {
                purchaseOrder: { id: savedOrder.id },
                product: { id: item.productId },
                quantityOrdered: item.quantity,
                costPriceAtPurchase: item.costPrice
            });
            await queryRunner.manager.save(PurchaseOrderItem, newItem);
        }

        await queryRunner.commitTransaction();
        return savedOrder;

    } catch (err) {
        await queryRunner.rollbackTransaction();
        throw err;
    } finally {
        await queryRunner.release();
    }
};

export const getAllOrders = async (filters) => {
    const { status, startDate, endDate } = filters;

    const query = orderRepository.createQueryBuilder("po")
        .leftJoinAndSelect("po.supplier", "supplier")
        .leftJoinAndSelect("po.createdBy", "employee")
        .orderBy("po.orderDate", "DESC");

    if (status && status !== 'todos') {
        query.andWhere("po.status = :status", { status });
    }

    // El historial filtra por fecha del pedido: la pantalla los pedía y nadie los aplicaba.
    if (startDate) query.andWhere("po.orderDate >= :startDate", { startDate });
    if (endDate) query.andWhere("po.orderDate <= :endDate", { endDate });

    const orders = await query.getMany();

    // D6. Cuánto de cada pedido ya llegó y con cuántas facturas, para que la
    // lista muestre la vida del pedido sin abrirlo.
    const avance = new Map((orders.length ? await AppDataSource.query(
        `SELECT po.id,
                COUNT(poi.id) FILTER (WHERE poi.quantity_ordered > 0)::int AS lineas,
                COUNT(poi.id) FILTER (WHERE poi.quantity_ordered > 0
                                        AND poi.quantity_received >= poi.quantity_ordered * (1 - $2::numeric))::int AS completas,
                COUNT(poi.id) FILTER (WHERE poi.quantity_received > 0)::int AS con_algo,
                (SELECT COUNT(*) FROM dte_documents d WHERE d.purchase_order_id = po.id)::int AS facturas
           FROM purchase_orders po
           LEFT JOIN purchase_order_items poi ON poi.purchase_order_id = po.id
          WHERE po.id = ANY($1::uuid[])
          GROUP BY po.id`, [orders.map(o => o.id), TOLERANCIA]) : []).map(a => [a.id, a]));

    // D7. El pedido al que ya le llegó la factura se recibe en "Por recibir".
    const porRecibir = orders.length ? await facturasPorRecibirPorPedido() : new Map();

    // Agregar campos planos para el frontend
    return orders.map(order => ({
        ...order,
        supplierName: order.supplier?.name || null,
        createdByName: order.createdBy ? `${order.createdBy.firstName} ${order.createdBy.lastName}` : null,
        avance: avance.get(order.id) || null,
        facturasPorRecibir: porRecibir.get(order.id) || []
    }));
};

/**
 * D6. Cuántos pedidos hay en cada etapa de su vida, para la barra de etapas:
 * pedido → llegó la factura (por recibir) → recibido sin factura (por
 * valorizar) → por pagar.
 */
export const resumenCiclo = async () => {
    const [r] = await AppDataSource.query(
        `SELECT COUNT(*) FILTER (WHERE status = 'ordenado' AND source = 'manual')::int AS pedidos,
                COUNT(*) FILTER (WHERE status = 'recibido')::int AS por_valorizar,
                COUNT(*) FILTER (WHERE status IN ('valorizado','pagado_parcial'))::int AS por_pagar
           FROM purchase_orders`);
    const { por_recibir } = await resumenBandeja();
    // D7. El pedido con su factura por recibir ya no espera: se cuenta en "Por recibir".
    const conFactura = [...(await facturasPorRecibirPorPedido()).keys()];
    const [{ n }] = conFactura.length ? await AppDataSource.query(
        `SELECT COUNT(*)::int n FROM purchase_orders
          WHERE id = ANY($1::uuid[]) AND status = 'ordenado' AND source = 'manual'`, [conFactura]) : [{ n: 0 }];
    return { ...r, pedidos: r.pedidos - n, por_recibir };
};

export const getOrderById = async (id) => {
    const order = await orderRepository.findOne({
        where: { id },
        relations: ["supplier", "items", "items.product", "createdBy"]
    });

    if (!order) throw new Error("Orden de compra no encontrada");

    // D4. Las facturas que fueron cubriendo este pedido (muchas → uno).
    const facturas = await AppDataSource.query(
        `SELECT id, doc_type, folio, issue_date, total_amount, status
           FROM dte_documents WHERE purchase_order_id = $1
          ORDER BY issue_date, folio`, [id]);

    // Agregar campos planos para el frontend
    return {
        ...order,
        facturas,
        supplierName: order.supplier?.name || null,
        createdByName: order.createdBy ? `${order.createdBy.firstName} ${order.createdBy.lastName}` : null,
        items: order.items.map(item => ({
            ...item,
            productName: item.product?.name || 'Sin nombre'
        }))
    };
};

/**
 * Recibe mercadería de una orden existente y actualiza el stock.
 * @param {string} orderId - ID de la orden
 * @param {Array} receivedItems - Lista de objetos { itemId, quantityReceivedNow }
 */
export const receiveItems = async (orderId, receivedItems) => {
    const queryRunner = AppDataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
        const order = await queryRunner.manager.findOne(PurchaseOrder, {
            where: { id: orderId },
            relations: ["items", "items.product"]
        });

        if (!order) throw new Error("Orden no encontrada");

        let allReceived = true;
        let anyReceived = false;

        // Mapa para acceso rápido a los items actuales de la orden
        const orderItemsMap = new Map(order.items.map(i => [i.id, i]));

        for (const recItem of receivedItems) {
            const itemEntity = orderItemsMap.get(recItem.itemId);

            if (!itemEntity) continue; // O lanzar error si el item no pertenece a la orden

            const newTotalReceived = parseFloat(recItem.quantityReceivedNow);
            if (newTotalReceived < 0) continue; // No permitir cantidades negativas

            // Calcular el DELTA de stock (diferencia entre lo que ya tenía recibido y lo nuevo)
            const previousReceived = parseFloat(itemEntity.quantityReceived) || 0;
            const stockDelta = newTotalReceived - previousReceived;

            // Si no hay cambio, skip
            if (stockDelta === 0) continue;

            // Validar que no recibamos más de lo ordenado (opcional)
            /* if (newTotalReceived > parseFloat(itemEntity.quantityOrdered)) {
               throw new Error(`No puedes recibir más de lo ordenado para el item ${itemEntity.id}`);
            } */

            // 1. Actualizar item de la orden con la cantidad TOTAL recibida
            itemEntity.quantityReceived = newTotalReceived;
            await queryRunner.manager.save(PurchaseOrderItem, itemEntity);

            // 2. Actualizar STOCK del Producto usando el DELTA
            // Si stockDelta es positivo, sumamos. Si es negativo, restamos.
            await queryRunner.manager.query(
                `UPDATE products SET 
                    stock = stock + $1
                    /* cost_price NO SE ACTUALIZA AQUÍ */ 
                 WHERE id = $2`,
                [stockDelta, itemEntity.product.id]
            );

            // Registrar movimiento de stock (si es recepción, stockDelta > 0)
            await registerMovement(
                itemEntity.product.id,
                stockDelta,
                'compra',
                order.id,
                null, // No tenemos userId aquí en receiveItems actualmente, podríamos pasarlo en el futuro
                null,
                queryRunner.manager
            );

            if (newTotalReceived > 0) {
                anyReceived = true;
            }
        }

        // Re-evaluar estado de la orden completa
        for (const item of order.items) {
            if (parseFloat(item.quantityReceived) < parseFloat(item.quantityOrdered)) {
                allReceived = false;
                break;
            }
        }

        // Actualizar estado - ahora simplificado
        if (anyReceived) {
            order.status = 'recibido'; // Siempre 'recibido', sin importar si es parcial o completo
        }

        await queryRunner.manager.save(PurchaseOrder, order);
        await queryRunner.commitTransaction();

        return order;

    } catch (err) {
        await queryRunner.rollbackTransaction();
        throw err;
    } finally {
        await queryRunner.release();
    }
};

/**
 * Segunda Etapa: Valorización de la orden
 * Actualiza los costos de los productos y cierra la orden.
 */
export const finalizeOrderCosts = async (orderId, costUpdates, invoiceMatchesReceived = true) => {
    const queryRunner = AppDataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
        const order = await queryRunner.manager.findOne(PurchaseOrder, {
            where: { id: orderId },
            relations: ["items", "items.product"]
        });

        if (!order) throw new Error("Orden no encontrada");
        // La orden debe estar en estado 'recibido' para poder valorizar

        let totalActualCost = 0;
        const updatesMap = new Map(costUpdates.map(u => [u.itemId, parseFloat(u.finalCost)]));

        for (const item of order.items) {
            const newCost = updatesMap.get(item.id);

            // Si el usuario envió un costo nuevo, lo usamos. Si no, mantenemos el que tenía.
            const finalCost = (newCost !== undefined && !isNaN(newCost)) ? newCost : parseFloat(item.costPriceAtPurchase);

            // 1. Actualizar item de la orden con el costo real final
            item.costPriceAtPurchase = finalCost;
            await queryRunner.manager.save(PurchaseOrderItem, item);

            // 2. Actualizar el Costo Maestro del Producto y el Precio de Venta
            // Obtenemos el producto actual para saber a qué categoría pertenece
            const currentProduct = await queryRunner.manager.findOne(Product, { where: { id: item.product.id } });

            // Guarda de nulos: si el producto no tenía costo, esta es la primera
            // vez que se le pone uno real y siempre hay que actualizarlo.
            // (Sin la guarda, NaN !== x era siempre true y "cambiaba" cada vez.)
            const costoActual = currentProduct?.costPrice ?? null;
            const debeActualizar = currentProduct && (costoActual === null || finalCost !== costoActual);

            if (debeActualizar) {
                // Calcular el nuevo precio de venta usando la lógica central de la app
                const newSellingPrice = calculateSellingPrice(finalCost, currentProduct.category);

                // Actualizar costo y precio de venta simultáneamente
                await queryRunner.manager.update(Product, { id: item.product.id }, {
                    costPrice: finalCost,
                    // El costo vino de una compra real: es el único origen confiable.
                    costSource: 'factura',
                    ...(newSellingPrice !== null ? { sellingPrice: newSellingPrice } : {})
                });
            }

            // Sumar al total real de la orden
            // Si la factura refleja lo recibido, usamos quantityReceived. Si asumen lo pedido, quantityOrdered.
            const qtyForCost = invoiceMatchesReceived ? parseFloat(item.quantityReceived || 0) : parseFloat(item.quantityOrdered || 0);
            totalActualCost += (qtyForCost * finalCost);
        }

        order.totalCost = totalActualCost; // Actualizamos el costo total de la orden con la realidad
        order.status = 'valorizado'; // Orden valorizada, lista para pago
        order.isValued = true;

        await queryRunner.manager.save(PurchaseOrder, order);
        await queryRunner.commitTransaction();

        return order;

    } catch (err) {
        await queryRunner.rollbackTransaction();
        throw err;
    } finally {
        await queryRunner.release();
    }
};
/**
 * Tercera Etapa: Registro de Pagos
 * Registra pagos parciales o completos de una orden valorizada.
 */
/**
 * Registra un pago al proveedor (D7).
 *
 * Se paga contra el costo real —el de las facturas— y no contra el estimado
 * del pedido: con el estimado, pagar la factura de BAT ($76.798 contra $18.968
 * estimados) se rechazaba por "exceder el total". Y queda en amount_paid, que
 * es lo que muestran la pantalla y el saldo de "Por pagar": antes iba a
 * total_paid y el saldo no bajaba nunca.
 *
 * Con efectivo de la caja, en el mismo paso sale de la caja como "Pago a
 * proveedor" (movimiento de caja, con la autorización de admin de siempre): el
 * cuadre del turno calza sin anotarlo dos veces.
 */
export const registerPayment = async (orderId, paymentData) => {
    const { amount, paymentMethod, paymentDate, notes, adminRut, adminPassword, adminBarcode } = paymentData;
    // Pagarle a un proveedor lo autoriza un administrador, con cualquier medio de pago.
    await validateAdminCredentials({ adminRut, adminPassword, adminBarcode });

    const order = await orderRepository.findOne({ where: { id: orderId }, relations: ['supplier'] });
    if (!order) throw new Error("Orden no encontrada");
    if (order.status !== 'valorizado' && order.status !== 'pagado_parcial') {
        throw new Error("La orden tiene que estar por pagar para registrar un pago");
    }
    const monto = Math.round(parseFloat(amount));
    if (!(monto > 0)) throw new Error("El monto debe ser mayor a 0");

    const total = Number(order.actualCost) > 0 ? Number(order.actualCost) : Number(order.totalCost);
    const pagado = Number(order.amountPaid) || 0;
    const saldo = total - pagado;
    // $1 de holgura: las facturas traen decimales y el efectivo no.
    if (monto > saldo + 1) {
        throw new Error(`El monto supera el saldo pendiente ($${Math.round(saldo).toLocaleString('es-CL')})`);
    }

    if (paymentMethod === 'efectivo_caja') {
        await movimientoDeCaja({
            type: 'REMOVE', amount: monto, adminRut, adminPassword, adminBarcode,
            reason: `Pago a proveedor: ${order.supplier?.name || 'sin nombre'} (pedido ${String(order.id).slice(0, 8)})`,
        });
    }

    const nuevoPagado = pagado + monto;
    const medio = { efectivo_caja: 'en efectivo de la caja', transferencia: 'por transferencia', cheque: 'con cheque' }[paymentMethod]
        || 'por otro medio';
    order.amountPaid = nuevoPagado;
    order.totalPaid = nuevoPagado;
    order.paymentDate = paymentDate || new Date();
    order.paymentMethod = paymentMethod || 'otro';
    order.paymentNotes = [order.paymentNotes,
        `$${monto.toLocaleString('es-CL')} ${medio} el ${new Date().toLocaleDateString('es-CL')}${notes ? ` (${notes})` : ''}`]
        .filter(Boolean).join(' · ');
    order.status = nuevoPagado >= total - 1 ? 'pagado' : 'pagado_parcial';

    await orderRepository.save(order);
    return order;
};

/**
 * D7. Cierra un pedido que no va a terminar de llegar. Lo que llegó con su
 * factura queda por pagar, y lo que falta se anota para reclamarlo y deja de
 * contar como "en camino". Antes la única salida era cancelar, y cancelar
 * sacaba de "Por pagar" la factura de lo que sí llegó. Sin nada recibido ni
 * facturado, es una cancelación.
 */
export const cerrarConLoQueLlego = async (orderId, { adminRut, adminPassword, adminBarcode } = {}) => {
    await validateAdminCredentials({ adminRut, adminPassword, adminBarcode });
    const [o] = await AppDataSource.query(`SELECT id, status FROM purchase_orders WHERE id = $1`, [orderId]);
    if (!o) throw new Error('Orden no encontrada');
    if (o.status !== 'ordenado') throw new Error('Solo se puede cerrar un pedido que todavía espera mercadería');
    const items = await AppDataSource.query(
        `SELECT trim(p.name) AS nombre, poi.quantity_ordered::float AS pedido, poi.quantity_received::float AS llego
           FROM purchase_order_items poi JOIN products p ON p.id = poi.product_id
          WHERE poi.purchase_order_id = $1`, [orderId]);
    const [{ n: facturas }] = await AppDataSource.query(
        `SELECT COUNT(*)::int n FROM dte_documents WHERE purchase_order_id = $1`, [orderId]);
    if (!facturas && !items.some(i => i.llego > 0)) return cancelOrder(orderId, null, 'ya_autorizado');

    const cantidad = (n) => Number.isInteger(n) ? n : Math.round(n * 100) / 100;
    const faltan = items.filter(i => i.llego < i.pedido * (1 - TOLERANCIA))
        .map(i => `${i.nombre} (${cantidad(i.pedido - i.llego)})`);
    // Con factura ya tiene su costo real: por pagar. Sin ella, espera valorizarse.
    const estado = facturas > 0 ? 'valorizado' : 'recibido';
    await AppDataSource.transaction(async (manager) => {
        await manager.query(
            `UPDATE purchase_orders
                SET status = $2::varchar, is_valued = ($2::varchar = 'valorizado'),
                    notes = concat_ws(' · ', notes, $3::text)
              WHERE id = $1`,
            [orderId, estado, faltan.length ? `Cerrado con faltante: ${faltan.join(', ')}` : 'Cerrado']);
        // "En camino" se cuenta por cantidad, no por estado (pendiente.service.js):
        // cerrar es decir que lo que falta ya no se espera, y eso queda en la
        // cantidad. Lo pedido de verdad queda en la nota de arriba. Lo que no
        // llegó nada sale del pedido: la cantidad pedida no puede ser 0.
        await manager.query(
            `DELETE FROM purchase_order_items WHERE purchase_order_id = $1 AND quantity_received <= 0`, [orderId]);
        await manager.query(
            `UPDATE purchase_order_items SET quantity_ordered = quantity_received
              WHERE purchase_order_id = $1 AND quantity_received < quantity_ordered`, [orderId]);
    });
    return getOrderById(orderId);
};

export const cancelOrder = async (orderId, refundType, credenciales = null) => {
    // Desde la pantalla, con autorización de administrador. cerrarConLoQueLlego
    // la llama ya autorizada, con 'ya_autorizado'.
    if (credenciales !== 'ya_autorizado') await validateAdminCredentials(credenciales || {});
    const order = await orderRepository.findOne({
        where: { id: orderId },
        relations: ['items', 'items.product']
    });

    if (!order) throw new Error('Orden no encontrada');
    if (order.status === 'cancelado') throw new Error('La orden ya está cancelada');
    if (order.status === 'pagado') throw new Error('No se puede cancelar una orden ya pagada');

    const queryRunner = AppDataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
        // Si ya se recibió mercadería, revertir stock
        if (order.status !== 'ordenado') {
            for (const item of order.items) {
                const received = parseFloat(item.quantityReceived) || 0;
                if (received > 0 && item.product) {
                    item.product.stock = parseFloat(item.product.stock) - received;
                    await queryRunner.manager.save(Product, item.product);
                }
            }
        }

        order.status = 'cancelado';
        // refundType: 'devuelto' = dinero devuelto, limpiar amountPaid
        // refundType: 'credito' = queda como crédito, mantener amountPaid como referencia
        order.notes = (order.notes || '') +
            `\n[CANCELADO] ${refundType === 'devuelto' ? 'Abono devuelto' : refundType === 'credito' ? 'Abono queda como crédito' : 'Sin abono'}`;

        if (refundType === 'devuelto') {
            order.amountPaid = 0;
        }

        await queryRunner.manager.save(PurchaseOrder, order);
        await queryRunner.commitTransaction();
        return order;
    } catch (err) {
        await queryRunner.rollbackTransaction();
        throw err;
    } finally {
        await queryRunner.release();
    }
};
