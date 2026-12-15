import * as orderService from "../services/customerOrder.service.js";
import { logAction } from "../services/log.service.js";

export const create = async (req, res, next) => {
    try {
        // req.user viene del auth middleware
        const newOrder = await orderService.createOrder(req.body, req.user.id, req.user.name);

        // Registrar creación de pedido
        const totalFormatted = Math.round(parseFloat(newOrder.totalAmount)).toLocaleString('es-CL');
        await logAction(req.user.id, req.user.name, 'CUSTOMER_ORDER_CREATE', `Nuevo pedido para '${req.body.customer_name}'. Total: $${totalFormatted}`);

        res.status(201).json(newOrder);
    } catch (err) {
        next(err);
    }
};

export const update = async (req, res, next) => {
    try {
        // Pide credenciales de administrador en el cuerpo, como eliminar.
        const { order, admin } = await orderService.updateOrder(req.params.id, req.body, req.user.id, req.user.name);
        const autorizo = admin?.firstName ?? admin?.name ?? 'un administrador';
        await logAction(req.user.id, req.user.name, 'CUSTOMER_ORDER_UPDATE', `Pedido de '${req.body.customer_name}' corregido (autorizó ${autorizo}). Total: $${Math.round(Number(order.totalAmount)).toLocaleString('es-CL')}`);
        res.json(order);
    } catch (err) {
        next(err);
    }
};

export const getAll = async (req, res, next) => {
    try {
        const orders = await orderService.findAllOrders(req.query);
        res.json(orders);
    } catch (err) {
        next(err);
    }
};

export const getById = async (req, res, next) => {
    try {
        const order = await orderService.findOrderById(req.params.id);
        if (!order) return res.status(404).json({ message: "Pedido no encontrado" });
        res.json(order);
    } catch (err) {
        next(err);
    }
};

export const updateStatus = async (req, res, next) => {
    try {
        const { status } = req.body;
        const updatedOrder = await orderService.updateOrderStatus(req.params.id, status);

        // Registrar actualización de estado del pedido
        const statusLabels = { pendiente: 'Pendiente', en_preparacion: 'En preparación', listo_para_entrega: 'Listo para entrega', cancelado: 'Cancelado' };
        await logAction(req.user.id, req.user.name, 'CUSTOMER_ORDER_UPDATE', `Pedido #${req.params.id.substring(0,8)} cambió a estado: ${statusLabels[status] || status}`);

        res.json(updatedOrder);
    } catch (err) {
        next(err);
    }
};

export const complete = async (req, res, next) => {
    try {
        // La pantalla manda paymentMethod; el servicio, final_payment_method.
        const final_payment_method = req.body.final_payment_method ?? req.body.paymentMethod;
        const completedOrder = await orderService.completeOrder(req.params.id, { ...req.body, final_payment_method },
            { id: req.user.id, name: req.user.name });

        // Registrar pedido completado
        const remaining = parseFloat(completedOrder.totalAmount) - parseFloat(completedOrder.downPayment);
        await logAction(req.user.id, req.user.name, 'CUSTOMER_ORDER_COMPLETED', `Pedido #${req.params.id.substring(0,8)} completado. Saldo final: $${Math.round(remaining).toLocaleString('es-CL')} (${final_payment_method})`);

        res.json(completedOrder);
    } catch (err) {
        next(err);
    }
};

export const remove = async (req, res, next) => {
    try {
        const success = await orderService.deleteOrder(req.params.id, req.body || {});
        if (!success) return res.status(404).json({ message: "Pedido no encontrado" });
        res.json({ message: "Pedido eliminado correctamente" });
    } catch (err) {
        next(err);
    }
};