import { AppDataSource } from "../config/dataSource.js";
import { Employee } from "../entities/employee.entity.js";
import bcrypt from "bcryptjs";
import { normalizeRut } from "../utils/rut.util.js";

const employeeRepository = AppDataSource.getRepository(Employee);

export const authenticateUser = async ({ rut, password, barcode }) => {
    let employee = null;

    // 1. Login con Código de Barras
    if (barcode) {
        employee = await employeeRepository.findOne({
            where: { barcode: barcode.trim(), isActive: true },
            select: ["id", "firstName", "lastName", "role", "rut", "barcode"]
        });
    }
    // 2. Login con RUT y Contraseña
    else if (rut && password) {
        const normalizedRut = normalizeRut(rut);
        const potentialEmployee = await employeeRepository.findOne({
            where: { rut: normalizedRut, isActive: true },
            select: {
                id: true,
                firstName: true,
                lastName: true,
                rut: true,
                barcode: true,
                role: true,
                passwordHash: true
            }
        });

        if (potentialEmployee) {
            const isMatch = await bcrypt.compare(password, potentialEmployee.passwordHash);
            if (isMatch) {
                const { passwordHash, ...safeEmployee } = potentialEmployee;
                employee = safeEmployee;
            }
        }
    }

    return employee;
};

// Validar Admin para operaciones sensibles (como crear usuarios)
export const validateAdminCredentials = async ({ adminRut, adminPassword, adminBarcode }) => {
    const admin = await authenticateUser({
        rut: adminRut ? normalizeRut(adminRut) : undefined,
        password: adminPassword,
        barcode: adminBarcode
    });

    if (!admin || admin.role !== 'admin') {
        throw new Error('Credenciales de administrador no válidas o permisos insuficientes.');
    }
    return admin;
};