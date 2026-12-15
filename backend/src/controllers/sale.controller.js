import * as saleService from "../services/sale.service.js";
// import { logAction } from "../services/log.service.js"; // Las ventas se obtienen directo de la tabla sales

export const processSale = async (req, res, next) => {
    const { items, payment_method, sale_id } = req.body;
    
    try {
        // req.user.id viene del token JWT. sale_id lo genera la pantalla (B1).
        const { id, repetida } = await saleService.procesarVenta(items, payment_method, req.user.id, sale_id ?? null);

        if (repetida) return res.status(200).json({ id, repetida, message: "Esta venta ya estaba registrada: no se cobró de nuevo." });
        res.status(201).json({ id, message: "Venta procesada con éxito" });
    } catch (err) {
        next(err);
    }
};

export const ventasDelTurno = async (req, res, next) => {
    try {
        res.json(await saleService.ventasDelTurno());
    } catch (err) {
        next(err);
    }
};

export const anular = async (req, res, next) => {
    try {
        res.json(await saleService.anularVenta(req.params.id, req.body || {}, req.user?.id ?? null));
    } catch (err) {
        next(err);
    }
};

export const getLastSale = async (req, res, next) => {
    try {
        const saleDetails = await saleService.fetchLastSale();
        res.json(saleDetails);
    } catch (err) {
        next(err);
    }
};