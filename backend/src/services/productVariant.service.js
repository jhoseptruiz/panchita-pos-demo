import { AppDataSource } from "../config/dataSource.js";
import { ProductVariant } from "../entities/productVariant.entity.js";

const variantRepository = AppDataSource.getRepository(ProductVariant);

export const getVariantsByProductId = async (productId) => {
    return await variantRepository.find({
        where: { product: { id: productId }, isActive: true },
        order: { displayOrder: "ASC" }
    });
};

export const createVariant = async (data) => {
    const newVariant = variantRepository.create({
        product: { id: data.productId },
        variantName: data.variantName,
        price: data.price,
        displayOrder: data.displayOrder || 0
    });
    return await variantRepository.save(newVariant);
};

export const updateVariant = async (id, data) => {
    const variant = await variantRepository.findOneBy({ id });
    if (!variant) throw new Error("Variante no encontrada");

    variantRepository.merge(variant, data);
    return await variantRepository.save(variant);
};

export const deactivateVariant = async (id) => {
    const variant = await variantRepository.findOneBy({ id });
    if (!variant) throw new Error("Variante no encontrada");

    variant.isActive = false;
    return await variantRepository.save(variant);
};
