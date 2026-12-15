import * as q from "../services/dteQuery.service.js";
import { quickReceiveFromDte } from "../services/quickReceive.service.js";
import { logAction } from "../services/log.service.js";

export const listar = async (req, res, next) => {
    try {
        res.json(await q.listarDocumentos(req.query));
    } catch (err) { next(err); }
};

export const resumen = async (req, res, next) => {
    try {
        res.json(await q.resumenBandeja());
    } catch (err) { next(err); }
};

export const excepciones = async (req, res, next) => {
    try {
        res.json(await q.colaDeExcepciones({ limite: req.query.limite }));
    } catch (err) { next(err); }
};

export const detalle = async (req, res, next) => {
    try {
        const doc = await q.obtenerDocumento(req.params.id);
        if (!doc) return res.status(404).json({ message: "Documento no encontrado" });
        res.json(doc);
    } catch (err) { next(err); }
};

export const recibir = async (req, res, next) => {
    try {
        const r = await quickReceiveFromDte(req.params.id, {
            userId: req.user?.id ?? null,
            overrides: req.body?.overrides || {},
            crearFaltantes: req.body?.crearFaltantes !== false,
        });
        await logAction(req.user?.id, req.user?.name, "DTE_RECEIVE",
            `Recibió un DTE: ${r.lineas} líneas, ${r.productosCreados} productos creados, ` +
            `${r.costosActualizados} costos actualizados`);
        res.json(r);
    } catch (err) {
        if (/ya fue recibido|ya entró|anulado|no encontrado|servicio|no tiene líneas|gasto|instalación/i.test(err.message)) {
            return res.status(409).json({ message: err.message });
        }
        next(err);
    }
};

export const ignorar = async (req, res, next) => {
    try {
        res.json(await q.ignorarDocumento(req.params.id, req.body?.motivo));
    } catch (err) {
        if (/no está pendiente/i.test(err.message)) return res.status(409).json({ message: err.message });
        next(err);
    }
};
