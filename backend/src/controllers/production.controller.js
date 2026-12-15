import * as productionService from '../services/production.service.js';

export const produceCustomerOrder = async (req, res, next) => {
    try {
        const result = await productionService.produceCustomerOrder(req.params.id, req.user.id);
        res.status(200).json({
            message: 'Pedido pasado a producción exitosamente',
            ...result
        });
    } catch (err) {
        next(err);
    }
};

export const produceDirectSaleItem = async (req, res, next) => {
    try {
        const { productId, variantId, quantity } = req.body;
        const result = await productionService.produceDirectSaleItem(productId, variantId, quantity, req.user.id);
        res.status(200).json({
            message: 'Producción para vitrina registrada',
            ...result
        });
    } catch (err) {
        next(err);
    }
};
