import * as categoryService from "../services/category.service.js";

export const getAll = async (req, res, next) => {
    try {
        const categories = await categoryService.findAllCategories();
        res.json(categories);
    } catch (err) {
        next(err);
    }
};

export const create = async (req, res, next) => {
    try {
        const { name } = req.body;
        if (!name) return res.status(400).json({ message: "El nombre es requerido" });
        
        const newCategory = await categoryService.createCategory(req.body);
        res.status(201).json(newCategory);
    } catch (err) {
        if (err.code === '23505') return res.status(409).json({ message: "La categoría ya existe" });
        next(err);
    }
};

export const update = async (req, res, next) => {
    try {
        const updated = await categoryService.updateCategory(req.params.id, req.body);
        res.json(updated);
    } catch (err) {
        if (err.message === "Categoría no encontrada") return res.status(404).json({ message: err.message });
        if (err.code === '23505') return res.status(409).json({ message: "Ya existe una categoría con ese nombre" });
        next(err);
    }
};

export const remove = async (req, res, next) => {
    try {
        const success = await categoryService.deleteCategory(req.params.id);
        if (!success) return res.status(404).json({ message: "Categoría no encontrada" });
        res.json({ message: "Categoría eliminada" });
    } catch (err) {
        next(err);
    }
};