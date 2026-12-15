import * as customerService from "../services/customer.service.js";

export const create = async (req, res, next) => {
    try {
        const newCustomer = await customerService.createCustomer(req.body);
        res.status(201).json(newCustomer);
    } catch (err) {
        if (err.code === '23505') {
            return res.status(409).json({ message: 'El RUT o Email ya existe.' });
        }
        next(err);
    }
};

export const getAll = async (req, res, next) => {
    try {
        const customers = await customerService.findAllCustomers(req.query.search);
        res.json(customers);
    } catch (err) {
        next(err);
    }
};

export const getById = async (req, res, next) => {
    try {
        const customer = await customerService.findCustomerById(req.params.id);
        if (!customer) return res.status(404).json({ message: "Cliente no encontrado" });
        res.json(customer);
    } catch (err) {
        next(err);
    }
};

export const update = async (req, res, next) => {
    try {
        const updated = await customerService.updateCustomer(req.params.id, req.body);
        res.json(updated);
    } catch (err) {
        if (err.code === '23505') return res.status(409).json({ message: 'El RUT o Email ya existe.' });
        next(err);
    }
};

export const remove = async (req, res, next) => {
    try {
        const success = await customerService.deleteCustomer(req.params.id);
        if (!success) return res.status(404).json({ message: "Cliente no encontrado" });
        res.json({ message: "Cliente eliminado correctamente" });
    } catch (err) {
        next(err);
    }
};