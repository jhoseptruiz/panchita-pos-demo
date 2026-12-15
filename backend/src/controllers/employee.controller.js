import * as employeeService from '../services/employee.service.js';
import * as authService from '../services/auth.service.js';

export const getAllEmployees = async (req, res, next) => {
    try {
        const employees = await employeeService.findAllEmployees();
        res.json(employees);
    } catch (err) {
        next(err);
    }
};

export const createEmployee = async (req, res, next) => {
    const { firstName, rut, role, password, adminRut, adminPassword, adminBarcode } = req.body;
    
    // Validaciones básicas
    if (!firstName || !rut || !role || !password) { 
        return res.status(400).json({ message: 'Faltan datos obligatorios (Nombre, RUT, Rol, Password).' });
    }

    try {
        // 1. Verificar que quien solicita es Admin (Doble factor de seguridad)
        await authService.validateAdminCredentials({ adminRut, adminPassword, adminBarcode });
        
        // 2. Crear empleado
        const newEmployee = await employeeService.createEmployee(req.body);
        
        // TODO: Agregar logAction aquí
        
        res.status(201).json(newEmployee);
    } catch (err) {
        if (err.code === '23505') { // Unique constraint error
            return res.status(409).json({ message: 'El RUT o código de barras ya existe.' });
        }
        if (err.message.includes('Credenciales de administrador')) {
            return res.status(401).json({ message: err.message });
        }
        next(err);
    }
};

export const updateEmployee = async (req, res, next) => {
    try {
        const updatedEmployee = await employeeService.updateEmployee(req.params.id, req.body);
        res.json(updatedEmployee);
    } catch (err) {
        if (err.code === '23505') {
            return res.status(409).json({ message: 'El RUT o código de barras ya pertenece a otro usuario.' });
        }
        if (err.message === 'Empleado no encontrado') {
            return res.status(404).json({ message: err.message });
        }
        next(err);
    }
};

export const verifyAdmin = async (req, res, next) => {
    try {
        await authService.validateAdminCredentials(req.body);
        res.status(200).json({ message: 'Administrador verificado correctamente.' });
    } catch (error) {
        res.status(401).json({ message: 'Credenciales inválidas o no es administrador.' });
    }
};