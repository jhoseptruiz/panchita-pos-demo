import { AppDataSource } from "../config/dataSource.js";
import { Supplier } from "../entities/supplier.entity.js";
import { normalizeRut } from "../utils/rut.util.js";

const supplierRepository = AppDataSource.getRepository(Supplier);

export const findAll = async () => {
  return await supplierRepository.find({
    order: { name: "ASC" },
  });
};

export const findById = async (id) => {
  return await supplierRepository.findOneBy({ id });
};

export const create = async (data) => {
  if (data.rut) {
    data.rut = normalizeRut(data.rut);
  }
  const newSupplier = supplierRepository.create(data);
  return await supplierRepository.save(newSupplier);
};

export const update = async (id, data) => {
  const supplier = await supplierRepository.findOneBy({ id });
  if (!supplier) return null;

  if (data.rut) {
    data.rut = normalizeRut(data.rut);
  }

  supplierRepository.merge(supplier, data);
  return await supplierRepository.save(supplier);
};

export const remove = async (id) => {
  const result = await supplierRepository.delete(id);
  return result.affected > 0;
};