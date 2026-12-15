import * as variantService from "../services/productVariant.service.js";

export const getProductVariants = async (req, res, next) => {
    try {
        const { productId } = req.params;
        const variants = await variantService.getVariantsByProductId(productId);
        res.json(variants);
    } catch (error) {
        next(error);
    }
};

export const createVariant = async (req, res, next) => {
    try {
        const variant = await variantService.createVariant(req.body);
        res.status(201).json(variant);
    } catch (error) {
        next(error);
    }
};

export const updateVariant = async (req, res, next) => {
    try {
        const { id } = req.params;
        const updated = await variantService.updateVariant(id, req.body);
        res.json(updated);
    } catch (error) {
        next(error);
    }
};

export const deactivateVariant = async (req, res, next) => {
    try {
        const { id } = req.params;
        const result = await variantService.deactivateVariant(id);
        res.json(result);
    } catch (error) {
        next(error);
    }
};
