import { AppDataSource } from "../config/dataSource.js";
import { Category } from "../entities/category.entity.js";
import { refreshConfig } from "./config.service.js";

const categoryRepository = AppDataSource.getRepository(Category);

export const findAllCategories = async () => {
    return await categoryRepository.find({ order: { name: "ASC" } });
};

export const createCategory = async (data) => {
    // Backward compatibility for old calls passing just string
    const name = typeof data === 'string' ? data : data.name;
    const behavior = data.behavior || 'standalone';
    const isActive = data.isActive !== false;

    const marginPct = data.marginPct ?? null;
    const priceMode = data.priceMode || 'auto';

    const newCategory = categoryRepository.create({ name, behavior, isActive, marginPct, priceMode });
    const guardada = await categoryRepository.save(newCategory);
    await refreshConfig();
    return guardada;
};

export const updateCategory = async (id, data) => {
    const category = await categoryRepository.findOneBy({ id });
    if (!category) throw new Error("Categoría no encontrada");

    categoryRepository.merge(category, data);
    const guardada = await categoryRepository.save(category);
    // El margen de la categoría se usa en cada cálculo de precio: sin refrescar
    // la caché, el cambio no se ve hasta reiniciar el backend.
    await refreshConfig();
    return guardada;
};

export const deleteCategory = async (id) => {
    // Instead of hard delete, you might want soft delete depending on business logic,
    // but preserving original behavior here. Note: could fail if there are foreign keys.
    const result = await categoryRepository.delete(id);
    await refreshConfig();
    return result.affected > 0;
};