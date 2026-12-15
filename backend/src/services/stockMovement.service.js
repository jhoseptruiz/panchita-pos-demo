import { AppDataSource } from "../config/dataSource.js";
import { StockMovement } from "../entities/stockMovement.entity.js";

const stockMovementRepository = AppDataSource.getRepository(StockMovement);

export const registerMovement = async (
    productId,
    quantityChange,
    reason,
    referenceId = null,
    employeeId = null,
    notes = null,
    transactionalEntityManager = null
) => {
    const manager = transactionalEntityManager || stockMovementRepository.manager;

    const movement = manager.create(StockMovement, {
        product: { id: productId },
        quantityChange: quantityChange,
        reason: reason,
        referenceId: referenceId,
        employee: employeeId ? { id: employeeId } : null,
        notes: notes
    });

    return await manager.save(StockMovement, movement);
};
