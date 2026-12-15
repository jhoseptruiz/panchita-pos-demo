import * as supplierService from "../services/supplier.service.js";

export const getSuppliers = async (req, res, next) => {
  try {
    const suppliers = await supplierService.findAll();
    res.json(suppliers); // Devuelve JSON limpio en camelCase
  } catch (error) {
    next(error);
  }
};

export const getSupplierById = async (req, res, next) => {
  try {
    const supplier = await supplierService.findById(req.params.id);
    if (!supplier) return res.status(404).json({ message: "Proveedor no encontrado" });
    res.json(supplier);
  } catch (error) {
    next(error);
  }
};

export const createSupplier = async (req, res, next) => {
  try {
    // Asumimos que el Frontend enviará: { "contactPerson": "...", "rut": "..." }
    const newSupplier = await supplierService.create(req.body);
    res.status(201).json(newSupplier);
  } catch (error) {
    if (error.code === '23505') {
      return res.status(409).json({ message: "El RUT o Email ya existe." });
    }
    next(error);
  }
};

export const updateSupplier = async (req, res, next) => {
  try {
    const updated = await supplierService.update(req.params.id, req.body);
    if (!updated) return res.status(404).json({ message: "Proveedor no encontrado" });
    res.json(updated);
  } catch (error) {
    if (error.code === '23505') {
      return res.status(409).json({ message: "El RUT o Email ya existe." });
    }
    next(error);
  }
};

export const deleteSupplier = async (req, res, next) => {
  try {
    const success = await supplierService.remove(req.params.id);
    if (!success) return res.status(404).json({ message: "Proveedor no encontrado" });
    res.json({ message: "Proveedor eliminado correctamente" });
  } catch (error) {
    // Manejo de error de llave foránea (si el proveedor tiene productos y no es SET NULL)
    if (error.code === '23503') {
        return res.status(400).json({ message: "No se puede eliminar el proveedor porque tiene productos asociados." });
    }
    next(error);
  }
};