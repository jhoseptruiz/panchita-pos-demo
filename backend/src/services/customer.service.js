import { AppDataSource } from "../config/dataSource.js";
import { Customer } from "../entities/customer.entity.js";
import { Like } from "typeorm";
import { normalizeRut } from "../utils/rut.util.js";

const customerRepository = AppDataSource.getRepository(Customer);

export const createCustomer = async (data) => {
    if (data.rut) {
        data.rut = normalizeRut(data.rut);
    }
    const newCustomer = customerRepository.create(data);
    return await customerRepository.save(newCustomer);
};

export const findAllCustomers = async (search) => {
    if (search) {
        const cleanSearch = search.trim();
        const normalizedSearch = normalizeRut(cleanSearch) || cleanSearch;
        return await customerRepository.find({
            where: [
                { firstName: Like(`%${cleanSearch}%`) },
                { lastName: Like(`%${cleanSearch}%`) },
                { rut: Like(`%${normalizedSearch}%`) }
            ],
            order: { firstName: "ASC" }
        });
    }
    return await customerRepository.find({ order: { firstName: "ASC" } });
};

export const findCustomerById = async (id) => {
    return await customerRepository.findOneBy({ id });
};

export const updateCustomer = async (id, data) => {
    const customer = await customerRepository.findOneBy({ id });
    if (!customer) throw new Error("Cliente no encontrado");
    
    if (data.rut) {
        data.rut = normalizeRut(data.rut);
    }

    customerRepository.merge(customer, data);
    return await customerRepository.save(customer);
};

export const deleteCustomer = async (id) => {
    const result = await customerRepository.delete(id);
    return result.affected > 0;
};