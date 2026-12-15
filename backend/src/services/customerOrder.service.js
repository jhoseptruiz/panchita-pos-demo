import { AppDataSource } from "../config/dataSource.js";
import { CustomerOrder } from "../entities/customerOrder.entity.js";
import { CustomerOrderItem } from "../entities/customerOrderItem.entity.js";
import { Between, Like } from "typeorm";
import { logAction } from "./log.service.js";
import { validateAdminCredentials } from "./auth.service.js";
import { registerMovement as movimientoDeCaja } from "./cashSession.service.js";

const orderRepository = AppDataSource.getRepository(CustomerOrder);
const errorDePedido = (mensaje) => Object.assign(new Error(mensaje), { statusCode: 400 });

// Las líneas de un pedido: al menos una, con cantidad mayor que cero y precio no
// negativo. Antes una cantidad negativa llegaba a la base y respondía 500.
const validarItems = (items) => {
    if (!Array.isArray(items) || items.length === 0) throw errorDePedido('El pedido no tiene productos.');
    for (const item of items) {
        const cantidad = Number(item?.quantity);
        const precio = Number(item?.unit_price);
        if (!Number.isFinite(cantidad) || cantidad <= 0) {
            throw errorDePedido(`La cantidad de «${item?.description ?? 'un producto'}» tiene que ser mayor que cero.`);
        }
        if (!Number.isFinite(precio) || precio < 0) {
            throw errorDePedido(`El precio de «${item?.description ?? 'un producto'}» no es válido.`);
        }
    }
};

/**
 * Plata en efectivo de un pedido (abono o saldo): entra al turno abierto y queda
 * en el registro como PEDIDO_EFECTIVO, que el cierre suma aparte (cashSession).
 * Antes subía el saldo de la caja sin aparecer en el resumen, y sin caja
 * abierta se aceptaba igual y quedaba fuera de todo cuadre.
 */
const efectivoDePedido = async (manager, { monto, empleado, detalle }) => {
    const r = await manager.query(
        `UPDATE cash_sessions SET current_balance = current_balance + $1 WHERE is_active = true`, [monto]);
    if (r[1] === 0) throw errorDePedido('Abra la caja para recibir el pago en efectivo del pedido.');
    await logAction(empleado?.id ?? null, empleado?.name ?? 'Caja', 'PEDIDO_EFECTIVO',
        `Monto: $${Math.round(monto)} · ${detalle}`, manager);
};

export const createOrder = async (data, employeeId, employeeName = null) => {
    const { 
        customer_name, customer_phone, delivery_date, 
        items, down_payment, down_payment_method, notes, motive 
    } = data;
    validarItems(items);
    const abonoEnEfectivo = Number(down_payment) > 0 && down_payment_method === 'efectivo' ? Number(down_payment) : 0;

    const queryRunner = AppDataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
        // 1. Calcular total
        const totalAmount = items.reduce((sum, item) => sum + (item.unit_price * item.quantity), 0);
        
        // 2. Actualizar Caja si hay abono en efectivo
        if (down_payment > 0 && down_payment_method === 'efectivo') {
            await efectivoDePedido(queryRunner.manager, {
                monto: Number(down_payment), empleado: { id: employeeId, name: employeeName },
                detalle: `Abono del pedido de ${customer_name}.`,
            });
        }

        // 3. Crear Cabecera
        const newOrder = queryRunner.manager.create(CustomerOrder, {
            customerName: customer_name,
            customerPhone: customer_phone,
            deliveryDate: delivery_date,
            totalAmount,
            downPayment: down_payment || 0,
            downPaymentMethod: down_payment_method,
            abonoEfectivo: abonoEnEfectivo,
            notes,
            motive,
            status: 'pendiente',
            employee: { id: employeeId }
        });
        
        const savedOrder = await queryRunner.manager.save(CustomerOrder, newOrder);

        // 4. Guardar Items
        for (const item of items) {
            const newItem = queryRunner.manager.create(CustomerOrderItem, {
                order: { id: savedOrder.id },
                description: item.description,
                quantity: item.quantity,
                unitPrice: item.unit_price,
                groupId: item.group_id || null,
                productVariant: item.product_variant_id ? { id: item.product_variant_id } : null,
                role: item.role || null,
                productNameSnapshot: item.product_name_snapshot || null,
                variantNameSnapshot: item.variant_name_snapshot || null,
                categoryBehaviorSnapshot: item.category_behavior_snapshot || null
            });
            await queryRunner.manager.save(CustomerOrderItem, newItem);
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

/**
 * Corrige un pedido desde la caja: datos del cliente, entrega, líneas y un abono
 * nuevo. Pide la autorización de un administrador (adminRut + adminPassword o
 * adminBarcode en el cuerpo), igual que eliminar: cambia lo que se cobra y lo que
 * entra a la caja. Las líneas se reemplazan, el total se recalcula y el abono
 * nuevo se suma al que había. Lo que entra en efectivo va a la caja y se lleva
 * aparte en abono_efectivo (v26): el abono puede quedar mezclado (parte con
 * tarjeta, parte en efectivo) y al eliminar se devuelve sólo lo que fue efectivo.
 * Un pedido entregado o cancelado ya no se corrige. Devuelve { order, admin }.
 */
export const updateOrder = async (id, data, employeeId, employeeName = null) => {
    const { customer_name, customer_phone, delivery_date, items, down_payment_method, notes, motive } = data;
    const abonoNuevo = Math.max(0, Number(data.newDownPaymentAmount) || 0);
    let admin;
    try {
        admin = await validateAdminCredentials(data);
    } catch (err) {
        throw Object.assign(err, { statusCode: 403 });
    }
    validarItems(items);

    return AppDataSource.transaction(async (manager) => {
        const [pedido] = await manager.query(
            `SELECT id, status, down_payment, abono_efectivo FROM customer_orders WHERE id = $1 FOR UPDATE`, [id]);
        if (!pedido) throw Object.assign(new Error('Pedido no encontrado'), { statusCode: 404 });
        if (['completado', 'cancelado'].includes(pedido.status)) {
            throw Object.assign(new Error('Ese pedido ya está entregado o cancelado: no se corrige.'), { statusCode: 400 });
        }
        const totalAmount = items.reduce((sum, item) => sum + (Number(item.unit_price) * Number(item.quantity)), 0);
        const downPayment = Number(pedido.down_payment || 0) + abonoNuevo;
        const enEfectivo = abonoNuevo > 0 && down_payment_method === 'efectivo' ? abonoNuevo : 0;
        const abonoEfectivo = Number(pedido.abono_efectivo || 0) + enEfectivo;
        if (downPayment > totalAmount) throw Object.assign(new Error('Lo abonado no puede ser más que el total del pedido.'), { statusCode: 400 });
        if (enEfectivo > 0) {
            await efectivoDePedido(manager, {
                monto: enEfectivo, empleado: { id: employeeId, name: employeeName },
                detalle: `Abono del pedido de ${customer_name}.`,
            });
        }
        await manager.update(CustomerOrder, { id }, {
            customerName: customer_name, customerPhone: customer_phone, deliveryDate: delivery_date,
            totalAmount, downPayment, abonoEfectivo, notes, motive,
            // El medio queda como el del último abono: si un pedido de Consultas
            // ('duena') recibe un abono en la caja, Consultas ya no lo cancela solo.
            ...(abonoNuevo > 0 && down_payment_method ? { downPaymentMethod: down_payment_method } : {}),
        });
        await manager.query(`DELETE FROM customer_order_items WHERE order_id = $1`, [id]);
        for (const item of items) {
            await manager.save(CustomerOrderItem, manager.create(CustomerOrderItem, {
                order: { id },
                description: item.description,
                quantity: item.quantity,
                unitPrice: item.unit_price,
                groupId: item.group_id || null,
                productVariant: item.product_variant_id ? { id: item.product_variant_id } : null,
                role: item.role || null,
                productNameSnapshot: item.product_name_snapshot || null,
                variantNameSnapshot: item.variant_name_snapshot || null,
                categoryBehaviorSnapshot: item.category_behavior_snapshot || null,
            }));
        }
        const order = await manager.findOne(CustomerOrder, { where: { id } });
        return { order, admin };
    });
};

export const findAllOrders = async (filters) => {
    const { startDate, endDate, status, search } = filters;
    if (filters.page) return pedidosPorPartes(filters);
    
    // Construir query dinámica
    const where = {};

    if (status && status !== 'todos') {
        where.status = status;
    }

    if (startDate && endDate) {
        where.deliveryDate = Between(startDate, endDate);
    }

    if (search) {
        where.customerName = Like(`%${search}%`);
    }

    return await orderRepository.find({
        where,
        order: { deliveryDate: "ASC" },
        relations: ["items", "employee"]
    });
};

/**
 * C6. La lista de la caja, por partes. Pendientes: todos los no entregados ni
 * cancelados, del más próximo al más lejano (son pocos, y uno atrasado importa).
 * Entregados: los del rango (por defecto, los últimos 30 días), del más reciente
 * hacia atrás. Devuelve { items, total, hayMas }.
 */
const pedidosPorPartes = async ({ vista, desde, hasta, page, limit }) => {
    const porPagina = Math.min(100, Math.max(1, parseInt(limit) || 50));
    const pagina = Math.max(1, parseInt(page) || 1);
    const q = orderRepository.createQueryBuilder("o")
        .leftJoinAndSelect("o.items", "items")
        .leftJoinAndSelect("o.employee", "employee");
    if (vista === "entregados") {
        q.where("o.status = 'completado'")
            .andWhere("o.deliveryDate >= :desde", { desde: desde ? new Date(`${desde}T00:00:00`) : new Date(Date.now() - 30 * 86400000) })
            .andWhere("o.deliveryDate <= :hasta", { hasta: hasta ? new Date(`${hasta}T23:59:59.999`) : new Date() })
            .orderBy("o.deliveryDate", "DESC");
    } else {
        q.where("o.status NOT IN ('completado', 'cancelado')").orderBy("o.deliveryDate", "ASC");
    }
    q.addOrderBy("o.id", "ASC").skip((pagina - 1) * porPagina).take(porPagina);
    const [items, total] = await q.getManyAndCount();
    return { items, total, hayMas: pagina * porPagina < total };
};

export const findOrderById = async (id) => {
    return await orderRepository.findOne({
        where: { id },
        relations: ["items", "employee"]
    });
};

export const updateOrderStatus = async (id, status) => {
    const order = await orderRepository.findOneBy({ id });
    if (!order) throw new Error("Pedido no encontrado");
    
    order.status = status;
    return await orderRepository.save(order);
};

export const completeOrder = async (id, completionData, empleado = null) => {
    const { final_payment_method } = completionData;
    
    const queryRunner = AppDataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
        const order = await queryRunner.manager.findOne(CustomerOrder, { where: { id } });
        if (!order) throw Object.assign(new Error("Pedido no encontrado"), { statusCode: 404 });
        // Completarlo dos veces sumaba el saldo dos veces a la caja.
        if (order.status === 'completado') throw errorDePedido('El pedido ya está completado.');
        if (order.status === 'cancelado') throw errorDePedido('El pedido está cancelado.');

        // Calcular saldo restante
        const remainingBalance = parseFloat(order.totalAmount) - parseFloat(order.downPayment);

        // Actualizar caja si el pago final es en efectivo y hay saldo
        if (remainingBalance > 0 && final_payment_method === 'efectivo') {
            await efectivoDePedido(queryRunner.manager, {
                monto: remainingBalance, empleado, detalle: `Saldo del pedido de ${order.customerName}.`,
            });
        }

        order.status = 'completado';
        order.finalPaymentMethod = final_payment_method;
        
        await queryRunner.manager.save(CustomerOrder, order);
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
 * Elimina un pedido, con autorización de administrador. Si no se entregó, lo que
 * del abono entró en efectivo (abono_efectivo) se devuelve de la caja como un
 * retiro registrado: antes se borraba y el esperado de la caja seguía contándolo.
 * Lo abonado con tarjeta o transferencia no sale de la caja.
 */
export const deleteOrder = async (id, { adminRut, adminPassword, adminBarcode } = {}) => {
    await validateAdminCredentials({ adminRut, adminPassword, adminBarcode });
    const order = await orderRepository.findOne({ where: { id } });
    if (!order) return false;
    const abono = Number(order.abonoEfectivo) || 0;
    if (abono > 0 && order.status !== 'completado') {
        await movimientoDeCaja({
            type: 'REMOVE', amount: abono, adminRut, adminPassword, adminBarcode,
            reason: `Devolución del abono del pedido de ${order.customerName}`,
        });
    }
    const result = await orderRepository.delete(id);
    return result.affected > 0;
};