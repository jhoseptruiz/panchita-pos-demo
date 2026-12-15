import { AppDataSource } from "../config/dataSource.js";
import { CashSession } from "../entities/cashSession.entity.js";
import { Employee } from "../entities/employee.entity.js";
import { validateAdminCredentials } from "./auth.service.js";
import { logAction } from "./log.service.js";

const sessionRepository = AppDataSource.getRepository(CashSession);

export const getActiveSession = async () => {
    const session = await sessionRepository.findOne({
        where: { isActive: true },
        relations: ["employee"],
        order: { startTime: "DESC" }
    });

    if (session) {
        // Calcular turnover (Total Vendido) sumando las ventas desde que se abrió la caja
        const { sum } = await AppDataSource.getRepository("Sale")
            .createQueryBuilder("sale")
            .select("SUM(sale.total_amount)", "sum")
            .where("sale.sale_date >= :startTime", { startTime: session.startTime })
            // Opcional: Si la caja es personal, filtrar por empleado: 
            // .andWhere("sale.employee_id = :empId", { empId: session.employee.id })
            .getRawOne();

        session.turnover = parseFloat(sum || 0);
    }

    return session;
};

export const openSession = async (data) => {
    const { employeeId, startAmount } = data;
    const existingSession = await getActiveSession();
    if (existingSession) throw new Error("Ya existe una caja abierta.");

    const newSession = sessionRepository.create({
        startAmount: startAmount,
        currentBalance: startAmount,
        isActive: true,
        employee: { id: employeeId }
    });
    const savedSession = await sessionRepository.save(newSession);

    // Registrar apertura de caja en el log
    const employee = await AppDataSource.getRepository(Employee).findOneBy({ id: employeeId });
    const employeeName = employee ? `${employee.firstName} ${employee.lastName || ''}`.trim() : 'Desconocido';
    await logAction(employeeId, employeeName, 'CASHBOX_OPEN', `Caja abierta con monto inicial: $${Math.round(startAmount).toLocaleString('es-CL')}`);

    return savedSession;
};

// Helper para calcular resumen (exportado para verificar-caja.mjs)
export const generateSessionSummary = async (session) => {
    const saleRepo = AppDataSource.getRepository("Sale");
    const actionLogRepo = AppDataSource.getRepository("ActionLog");

    // 1. Totales por Método de Pago
    const paymentStats = await saleRepo.createQueryBuilder("sale")
        .select("sale.payment_method", "method")
        .addSelect("SUM(sale.total_amount)", "total")
        .where("sale.sale_date >= :startTime", { startTime: session.startTime })
        .groupBy("sale.payment_method")
        .getRawMany();

    const summary = {
        totalSales: 0,
        totalCashSales: 0,
        totalCardSales: 0,
        totalTransferSales: 0,
        otherSales: 0,
        totalProveedorASales: 0,
        totalProveedorBSales: 0,
        totalCigarroSales: 0,
        totalCashIn: 0,
        totalCashOut: 0,
        // Abonos y saldos de pedidos de clientes en efectivo: suben el esperado
        // de la caja y antes no aparecían en el resumen.
        totalOrderCash: 0
    };

    paymentStats.forEach(stat => {
        const amount = parseFloat(stat.total || 0);
        summary.totalSales += amount;
        switch (stat.method) {
            case 'efectivo': summary.totalCashSales += amount; break;
            case 'tarjeta': summary.totalCardSales += amount; break;
            case 'transferencia': summary.totalTransferSales += amount; break;
            default: summary.otherSales += amount;
        }
    });

    // 2. Totales por Movimientos de Caja (Ingresos / Retiros)
    const movementStats = await actionLogRepo.createQueryBuilder("log")
        .select("log.action_type", "type")
        .addSelect("SUM(CAST(SUBSTRING(log.details FROM 'Monto: \\$([0-9.]+)') AS NUMERIC))", "total")
        .where("log.created_at >= :startTime", { startTime: session.startTime })
        .andWhere("log.action_type IN ('CASH_ADD', 'CASH_REMOVE', 'PEDIDO_EFECTIVO')")
        .groupBy("log.action_type")
        .getRawMany();

    movementStats.forEach(stat => {
        const amount = parseFloat(stat.total || 0);
        if (stat.type === 'CASH_ADD') summary.totalCashIn += amount;
        if (stat.type === 'CASH_REMOVE') summary.totalCashOut += amount;
        if (stat.type === 'PEDIDO_EFECTIVO') summary.totalOrderCash += amount;
    });

    // 3. Totales por Categoría (Requiere JOIN con SaleItem y Product)
    const categoryStats = await AppDataSource.getRepository("SaleItem")
        .createQueryBuilder("item")
        .leftJoin("item.sale", "sale")
        .leftJoin("item.product", "product")
        .select("product.category", "category")
        .addSelect("SUM(item.quantity * item.price_at_sale)", "total") // Cálculo directo
        .where("sale.sale_date >= :startTime", { startTime: session.startTime })
        .groupBy("product.category")
        .getRawMany();

    categoryStats.forEach(stat => {
        const amount = parseFloat(stat.total || 0);
        if (stat.category === 'Proveedor A') summary.totalProveedorASales += amount;
        if (stat.category === 'Proveedor B') summary.totalProveedorBSales += amount;
        if (stat.category === 'Cigarros') summary.totalCigarroSales += amount;
    });

    return summary;
};

export const closeSession = async (id, closeData) => {
    const session = await sessionRepository.findOne({ where: { id }, relations: ['employee'] });
    if (!session) throw new Error("Sesión no encontrada");
    if (!session.isActive) throw new Error("La sesión ya está cerrada");

    const { closingCashCount } = closeData; // closingSummary se ignora, lo calculamos aquí

    // Calcular resumen real desde la base de datos
    const computedSummary = await generateSessionSummary(session);

    const difference = parseFloat(closingCashCount) - parseFloat(session.currentBalance);

    session.isActive = false;
    session.endTime = new Date();
    session.closingCashCount = closingCashCount;
    session.difference = difference;
    session.closingSummary = computedSummary; // Guardamos el resumen calculado

    const closedSession = await sessionRepository.save(session);

    // Registrar cierre de caja en el log
    const employeeName = session.employee ? `${session.employee.firstName} ${session.employee.lastName || ''}`.trim() : 'Desconocido';
    const employeeId = session.employee ? session.employee.id : null;
    // Sin la diferencia: el registro de actividad lo ve la cajera, y el cierre
    // es ciego (K4). La diferencia queda en la sesión, para el admin.
    await logAction(employeeId, employeeName, 'CASHBOX_CLOSE', `Caja cerrada. Contado: $${Math.round(closingCashCount).toLocaleString('es-CL')}`);

    return closedSession;
};

export const forceCloseActiveSession = async () => {
    const session = await getActiveSession();
    if (!session) return null;

    const computedSummary = await generateSessionSummary(session);
    computedSummary.isForceClosed = true;

    // K6. Nadie contó: el turno queda "sin contar", no cuadrado. Antes se
    // anotaba contado = esperado y diferencia 0, así que irse sin cerrar dejaba
    // el turno perfecto. La apertura siguiente tampoco sirve de conteo: al
    // cerrar se retira la plata y se deja un fondo.
    session.isActive = false;
    session.endTime = new Date();
    session.closingCashCount = null;
    session.difference = null;
    session.closingSummary = computedSummary;

    const closedSession = await sessionRepository.save(session);

    // Registrar cierre forzado en el log
    const employeeName = session.employee ? `${session.employee.firstName} ${session.employee.lastName || ''}`.trim() : 'Sistema';
    const employeeId = session.employee ? session.employee.id : null;
    await logAction(employeeId, employeeName, 'CASHBOX_CLOSE', 'Cierre forzado de caja, sin contar.');

    return closedSession;
};

export const registerMovement = async (data) => {
    const { type, amount, reason, adminRut, adminPassword, adminBarcode } = data;

    // 1. Validar credenciales de administrador
    const admin = await validateAdminCredentials({ adminRut, adminPassword, adminBarcode });

    // 2. Obtener sesión activa
    const session = await getActiveSession();
    if (!session) throw new Error("No hay una sesión de caja activa.");

    const movementAmount = parseFloat(amount);
    if (isNaN(movementAmount) || movementAmount <= 0) throw new Error("El monto debe ser mayor a 0.");

    // 3. Modificar el balance
    if (type === 'ADD') {
        session.currentBalance = parseFloat(session.currentBalance) + movementAmount;
    } else if (type === 'REMOVE') {
        if (parseFloat(session.currentBalance) < movementAmount) {
            throw new Error("No hay suficiente saldo en la caja para este retiro.");
        }
        session.currentBalance = parseFloat(session.currentBalance) - movementAmount;
    } else {
        throw new Error("Tipo de movimiento inválido.");
    }

    await sessionRepository.save(session);

    // 4. Registrar en el ActionLog
    const actionLogRepository = AppDataSource.getRepository("ActionLog");
    const log = actionLogRepository.create({
        employeeName: `${admin.firstName} ${admin.lastName}`.trim(),
        actionType: `CASH_${type}`,
        details: `Monto: $${movementAmount}. Motivo: ${reason || 'Sin motivo especificado'}`
    });
    await actionLogRepository.save(log);

    return session;
};

export const getSessionHistory = async (page = 1, limit = 10) => {
    const skip = (page - 1) * limit;
    const [sessions, total] = await sessionRepository.findAndCount({
        where: { isActive: false },
        relations: ["employee"],
        order: { endTime: "DESC" },
        take: limit,
        skip: skip
    });
    return { data: sessions, pagination: { total, page: parseInt(page), totalPages: Math.ceil(total / limit) } };
};