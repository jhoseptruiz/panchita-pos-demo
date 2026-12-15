import { AppDataSource } from "../config/dataSource.js";
import { Employee } from "../entities/employee.entity.js";
import bcrypt from "bcryptjs";
import { normalizeRut } from "../utils/rut.util.js";

const employeeRepository = AppDataSource.getRepository(Employee);

export const createEmployee = async (data) => {
    const { firstName, lastName, rut, role, password, phone, address, baseSalary, hireDate, paymentFrequency } = data;

    // Normalizar RUT antes de guardar
    const normalizedRut = normalizeRut(rut);

    // Hash de contraseña
    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);

    // Generar código de barras automático
    const barcode = `U${String(Date.now()).slice(-8)}${Math.floor(Math.random() * 900 + 100)}`;

    const newEmployee = employeeRepository.create({
        firstName,
        lastName: lastName || '',
        rut: normalizedRut,
        role,
        passwordHash: hashedPassword,
        barcode,
        isActive: true,
        phone: phone || null,
        address: address || null,
        baseSalary: baseSalary || 0,
        hireDate: hireDate || null,
        paymentFrequency: paymentFrequency || 'diario'
    });

    return await employeeRepository.save(newEmployee);
};

// La lista se pide desde la pantalla de login, sin sesión, para reimprimir el
// código de quien lo olvidó. Por eso no trae el código de barras: con él basta
// para iniciar sesión (auth.service.js), y la lista mostraba el de los admins.
// Tampoco teléfono, dirección ni sueldo. La reimpresión busca el código en el
// servidor por id (print.controller.js).
// El RUT va enmascarado (•••678-9): alcanza para reconocer a quién reimprimir y
// no regala, sin sesión, el dato con que se entra por RUT y contraseña.
const enmascararRut = (rut) => {
    const [cuerpo = '', dv = ''] = String(rut || '').replace(/\./g, '').split('-');
    return cuerpo ? `•••${cuerpo.slice(-3)}${dv ? `-${dv}` : ''}` : '';
};

export const findAllEmployees = async () => {
    const empleados = await employeeRepository.find({
        select: ["id", "firstName", "lastName", "rut", "role", "isActive"],
        order: { firstName: "ASC", lastName: "ASC" }
    });
    return empleados.map((e) => ({ ...e, rut: enmascararRut(e.rut) }));
};

export const findEmployeeById = async (id) => {
    return await employeeRepository.findOneBy({ id });
};

export const updateEmployee = async (id, data) => {
    const employee = await employeeRepository.findOne({ 
        where: { id },
        select: ["id", "firstName", "lastName", "rut", "role", "isActive", "barcode", "passwordHash", "phone", "address", "baseSalary", "hireDate", "paymentFrequency"] 
    });
    
    if (!employee) throw new Error('Empleado no encontrado');

    const { password, ...updateFields } = data;

    if (updateFields.rut) {
        updateFields.rut = normalizeRut(updateFields.rut);
    }

    if (password && password.trim() !== '') {
        const salt = await bcrypt.genSalt(10);
        updateFields.passwordHash = await bcrypt.hash(password, salt);
    }

    employeeRepository.merge(employee, updateFields);
    return await employeeRepository.save(employee);
};

export const findByRut = async (rut) => {
    const normalizedRut = normalizeRut(rut);
    return await employeeRepository.findOne({ where: { rut: normalizedRut } });
};