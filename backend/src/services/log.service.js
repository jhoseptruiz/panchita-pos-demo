import { AppDataSource } from "../config/dataSource.js";
import { ActionLog } from "../entities/actionLog.entity.js";

const logRepository = AppDataSource.getRepository(ActionLog);

/**
 * Registra una acción en el sistema.
 * @param {string} employeeId - ID del usuario (puede ser null)
 * @param {string} employeeName - Nombre del usuario (snapshot)
 * @param {string} actionType - Código de la acción (ej. 'INVENTORY_OUT')
 * @param {string} details - Descripción detallada
 * @param {object} [transactionalManager] - Opcional: EntityManager de una transacción en curso
 */
export const logAction = async (employeeId, employeeName, actionType, details, transactionalManager = null) => {
    // Si nos pasan un manager transaccional, lo usamos; si no, usamos el repositorio normal
    const manager = transactionalManager || logRepository.manager;

    const newLog = manager.create(ActionLog, {
        employee: employeeId ? { id: employeeId } : null,
        employeeName: employeeName || 'Sistema',
        actionType: actionType,
        details: details
    });

    return await manager.save(ActionLog, newLog);
};