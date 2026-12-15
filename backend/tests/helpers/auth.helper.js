import jwt from "jsonwebtoken";
import dotenv from "dotenv";
import { AppDataSource } from "../../src/config/dataSource.js";
import { Employee } from "../../src/entities/employee.entity.js";

dotenv.config();

export const generateTestToken = async () => {
    // Buscar un usuario real activo (preferiblemente admin)
    const employeeRepo = AppDataSource.getRepository(Employee);
    const user = await employeeRepo.findOne({
        where: { isActive: true },
        order: { role: "ASC" } // 'admin' suele ser 'admin' o string, orden alfabético
    });

    if (!user) {
        // Fallback si no hay DB
        return jwt.sign(
            { id: 'test-id', role: 'admin', name: 'Test User' },
            process.env.JWT_SECRET || 'secret',
            { expiresIn: '1h' }
        );
    }

    return jwt.sign(
        { id: user.id, role: user.role, name: user.firstName },
        process.env.JWT_SECRET || 'secret',
        { expiresIn: '1h' }
    );
};
