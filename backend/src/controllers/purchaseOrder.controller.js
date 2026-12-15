import * as service from "../services/purchaseOrder.service.js";
import { quickReceiveFromDte } from '../services/quickReceive.service.js';

export const create = async (req, res, next) => {
    try {
        // req.user viene del auth middleware
        const newOrder = await service.createOrder(req.body, req.user.id);
        res.status(201).json(newOrder);
    } catch (err) {
        next(err);
    }
};

export const getAll = async (req, res, next) => {
    try {
        const orders = await service.getAllOrders(req.query);
        res.json(orders);
    } catch (err) {
        next(err);
    }
};

export const ciclo = async (req, res, next) => {
    try {
        res.json(await service.resumenCiclo());
    } catch (err) {
        next(err);
    }
};

export const getById = async (req, res, next) => {
    try {
        const order = await service.getOrderById(req.params.id);
        res.json(order);
    } catch (err) {
        next(err);
    }
};

export const receive = async (req, res, next) => {
    try {
        // Body esperado: { items: [{ itemId: "uuid", quantityReceivedNow: 5 }, ...] }
        const { items } = req.body;
        if (!items || !Array.isArray(items)) {
            return res.status(400).json({ message: "Formato de items inválido" });
        }

        const updatedOrder = await service.receiveItems(req.params.id, items);
        res.json(updatedOrder);
    } catch (err) {
        next(err);
    }
};

export const finalizeCosts = async (req, res, next) => {
    try {
        // Body esperado: { costUpdates: [...], invoiceMatchesReceived: boolean }
        const { costUpdates, invoiceMatchesReceived } = req.body;
        if (!costUpdates || !Array.isArray(costUpdates)) {
            return res.status(400).json({ message: "Formato de actualizaciones de costo inválido" });
        }

        const completedOrder = await service.finalizeOrderCosts(req.params.id, costUpdates, invoiceMatchesReceived);
        res.json(completedOrder);
    } catch (err) {
        next(err);
    }
};
export const registerPayment = async (req, res, next) => {
    try {
        const { amount, paymentMethod, paymentDate, notes, adminRut, adminPassword, adminBarcode } = req.body;

        if (!amount || amount <= 0) {
            return res.status(400).json({ message: "Monto inválido" });
        }

        const updatedOrder = await service.registerPayment(req.params.id, {
            amount,
            paymentMethod,
            paymentDate,
            notes,
            // D7: el pago con efectivo de la caja pide la misma autorización que un retiro.
            adminRut,
            adminPassword,
            adminBarcode
        });

        res.json(updatedOrder);
    } catch (err) {
        next(err);
    }
};

export const cerrar = async (req, res, next) => {
    try {
        res.json(await service.cerrarConLoQueLlego(req.params.id, req.body || {}));
    } catch (err) {
        next(err);
    }
};

export const cancel = async (req, res, next) => {
    try {
        const { refundType, adminRut, adminPassword, adminBarcode } = req.body; // refundType: 'devuelto' | 'credito' | null
        const updatedOrder = await service.cancelOrder(req.params.id, refundType, { adminRut, adminPassword, adminBarcode });
        res.json(updatedOrder);
    } catch (err) {
        next(err);
    }
};

/**
 * Recepción rápida desde un DTE: recibe y valoriza en una sola transacción.
 * Reemplaza los tres toques del flujo formal, que en la práctica nadie completaba.
 */
export const quickReceive = async (req, res, next) => {
    try {
        const { dteDocumentId, overrides, crearFaltantes } = req.body || {};
        if (!dteDocumentId) {
            return res.status(400).json({ message: "Falta dteDocumentId" });
        }
        const resumen = await quickReceiveFromDte(dteDocumentId, {
            userId: req.user?.id ?? null,
            overrides: overrides || {},
            crearFaltantes: crearFaltantes !== false,
        });
        res.json(resumen);
    } catch (err) {
        if (/ya fue recibido|anulado|no encontrado|servicio|sin líneas|no tiene líneas/i.test(err.message)) {
            return res.status(409).json({ message: err.message });
        }
        next(err);
    }
};
