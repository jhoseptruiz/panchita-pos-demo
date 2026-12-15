import * as service from "../services/avisos.service.js";

export const resumen = async (req, res, next) => {
    try {
        res.json(await service.resumenAvisos({ admin: req.user?.role === "admin" }));
    } catch (err) {
        next(err);
    }
};

export const etiquetas = async (req, res, next) => {
    try {
        res.json(await service.etiquetasPorCambiar());
    } catch (err) {
        next(err);
    }
};

export const marcarEtiqueta = async (req, res, next) => {
    try {
        await service.marcarEtiqueta(req.params.productId, req.user?.id ?? null);
        res.json({ ok: true });
    } catch (err) {
        next(err);
    }
};

export const catalogo = async (req, res, next) => {
    try {
        res.json(await service.porAgregarAlCatalogo());
    } catch (err) {
        next(err);
    }
};

export const revisar = async (req, res, next) => {
    try {
        res.json(await service.porRevisar());
    } catch (err) {
        next(err);
    }
};

export const marcarRevisado = async (req, res, next) => {
    try {
        const { tipo, refId } = req.body || {};
        if (!tipo || !refId) return res.status(400).json({ message: "Faltan tipo y refId" });
        await service.marcarRevisado(tipo, refId, req.user?.id ?? null);
        res.json({ ok: true });
    } catch (err) {
        next(err);
    }
};
