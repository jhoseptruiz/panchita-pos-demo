import { AppDataSource } from "../config/dataSource.js";
import { Sale } from "../entities/sale.entity.js";
import { ActionLog } from "../entities/actionLog.entity.js";
import { CashSession } from "../entities/cashSession.entity.js";
import { Between, LessThanOrEqual, MoreThanOrEqual, Like, Brackets } from "typeorm";

const saleRepository = AppDataSource.getRepository(Sale);
const logRepository = AppDataSource.getRepository(ActionLog);
const sessionRepository = AppDataSource.getRepository(CashSession);

/**
 * Helper interno para formatear ventas al estilo "Actividad"
 */
const formatSaleAsActivity = (sale) => ({
    id: sale.id,
    type: 'SALE',
    totalAmount: parseFloat(sale.totalAmount),
    paymentMethod: sale.paymentMethod,
    createdAt: sale.saleDate,
    employeeName: sale.employee ? `${sale.employee.firstName} ${sale.employee.lastName || ''}`.trim() : 'Usuario Eliminado',
    // Mapeamos items para que el frontend reciba la estructura plana que espera (ahora en camelCase)
    items: sale.items.map(item => ({
        quantity: parseFloat(item.quantity),
        priceAtSale: parseFloat(item.priceAtSale),
        productName: item.productNameCache || item.product.name,
        subtotal: parseFloat(item.quantity) * parseFloat(item.priceAtSale)
    }))
});

/**
 * Helper interno para formatear logs al estilo "Actividad"
 */
const formatLogAsActivity = (log) => ({
    id: log.id,
    type: 'LOG',
    employeeName: log.employeeName || 'Sistema',
    actionType: log.actionType,
    details: log.details,
    createdAt: log.createdAt
});

export const fetchCurrentActivity = async (filterActionType) => {
    // 1. Buscar la sesión de caja activa para saber desde cuándo buscar
    const activeSession = await sessionRepository.findOne({
        where: { isActive: true },
        relations: ["employee"],
        order: { startTime: "DESC" }
    });

    if (!activeSession) return []; // No hay turno abierto, no hay actividad "actual"

    const startTime = activeSession.startTime;
    let activities = [];

    // 1.b Agregar el evento de Apertura de Caja del turno activo
    if (!filterActionType || filterActionType === 'ALL' || filterActionType === 'CASHBOX_OPEN') {
        const empName = activeSession.employee ? `${activeSession.employee.firstName} ${activeSession.employee.lastName || ''}`.trim() : 'Cajero';
        activities.push({
            id: activeSession.id + '-open',
            type: 'LOG',
            actionType: 'CASHBOX_OPEN',
            employeeName: empName,
            details: `Apertura de caja con fondo inicial: $${Math.round(parseFloat(activeSession.startAmount || 0)).toLocaleString('es-CL')}`,
            createdAt: activeSession.startTime
        });
    }

    // 2. Buscar Ventas (Si el filtro lo permite)
    if (!filterActionType || filterActionType === 'ALL' || filterActionType === 'SALE_PROCESSED') {
        const sales = await saleRepository.find({
            where: { saleDate: MoreThanOrEqual(startTime) },
            relations: ["employee", "items", "items.product"],
            order: { saleDate: "DESC" }
        });
        activities.push(...sales.map(formatSaleAsActivity));
    }

    // 3. Buscar Logs (Si el filtro lo permite, excluyendo CASHBOX_OPEN y CASHBOX_CLOSE ya agregados desde la sesión)
    if (!filterActionType || (filterActionType !== 'SALE_PROCESSED')) {
        const logQuery = logRepository.createQueryBuilder("log")
            .where("log.createdAt >= :startTime", { startTime })
            .andWhere("log.actionType NOT IN ('CASHBOX_OPEN', 'CASHBOX_CLOSE')");

        if (filterActionType && filterActionType !== 'ALL') {
            logQuery.andWhere("log.actionType = :filterActionType", { filterActionType });
        }

        const logs = await logQuery.getMany();
        activities.push(...logs.map(formatLogAsActivity));
    }

    // 4. Ordenar combinado por fecha descendente
    return activities.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
};

/**
 * El histórico de actividad. C5: con `limite` va por partes, de la más
 * reciente hacia atrás: cada página trae las `limite` actividades anteriores a
 * `antes` (la fecha de la última que se mostró), mezclando ventas, aperturas y
 * cierres, y registros. Devuelve { items, hayMas, siguiente }. Sin `limite`,
 * todo el rango de una vez, como antes.
 */
export const fetchHistoricalActivity = async (filters) => {
    const { startDate, endDate, searchTerm } = filters;
    const limite = filters.limite ? Math.min(200, Math.max(1, parseInt(filters.limite) || 100)) : null;
    const antes = filters.antes ? new Date(filters.antes) : null;
    const cortar = (q, alias, columna) => {
        if (antes) q.andWhere(`${alias}.${columna} < :antes`, { antes });
        if (limite) q.orderBy(`${alias}.${columna}`, "DESC").take(limite + 1);
        return q;
    };

    // Convertir fechas a objetos Date válidos (Inicio del día / Fin del día)
    const start = new Date(startDate);
    start.setHours(0, 0, 0, 0);
    const end = new Date(endDate);
    end.setHours(23, 59, 59, 999);

    // --- Consulta de Ventas ---
    const saleQuery = saleRepository.createQueryBuilder("sale")
        .leftJoinAndSelect("sale.employee", "employee")
        .leftJoinAndSelect("sale.items", "items")
        .leftJoinAndSelect("items.product", "product")
        .where("sale.saleDate BETWEEN :start AND :end", { start, end });

    if (searchTerm) {
        saleQuery.andWhere(new Brackets(qb => {
            qb.where("sale.id::text ILIKE :search", { search: `%${searchTerm}%` })
                .orWhere("employee.firstName ILIKE :search", { search: `%${searchTerm}%` })
                .orWhere("employee.lastName ILIKE :search", { search: `%${searchTerm}%` });
        }));
    }
    const sales = await cortar(saleQuery, "sale", "saleDate").getMany();

    // --- Consulta de Sesiones de Caja (Aperturas y Cierres) ---
    const sessionQuery = sessionRepository.createQueryBuilder("session")
        .leftJoinAndSelect("session.employee", "employee")
        .where("(session.startTime BETWEEN :start AND :end OR session.endTime BETWEEN :start AND :end)", { start, end });

    if (searchTerm) {
        sessionQuery.andWhere(new Brackets(qb => {
            qb.where("employee.firstName ILIKE :search", { search: `%${searchTerm}%` })
                .orWhere("employee.lastName ILIKE :search", { search: `%${searchTerm}%` });
        }));
    }
    const sessions = await sessionQuery.getMany();

    const sessionActivities = [];
    for (const session of sessions) {
        const empName = session.employee ? `${session.employee.firstName} ${session.employee.lastName || ''}`.trim() : 'Cajero';

        // Apertura
        if (session.startTime && new Date(session.startTime) >= start && new Date(session.startTime) <= end) {
            sessionActivities.push({
                id: session.id + '-open',
                type: 'LOG',
                actionType: 'CASHBOX_OPEN',
                employeeName: empName,
                details: `Apertura de caja con fondo inicial: $${Math.round(parseFloat(session.startAmount || 0)).toLocaleString('es-CL')}`,
                createdAt: session.startTime
            });
        }

        // Cierre (si está cerrada)
        if (session.endTime && new Date(session.endTime) >= start && new Date(session.endTime) <= end) {
            sessionActivities.push({
                id: session.id + '-close',
                type: 'LOG',
                actionType: 'CASHBOX_CLOSE',
                employeeName: empName,
                details: `Cierre de caja. Sistema: $${Math.round(parseFloat(session.currentBalance || 0)).toLocaleString('es-CL')}. Contado: $${Math.round(parseFloat(session.closingCashCount || 0)).toLocaleString('es-CL')}. Diferencia: $${Math.round(parseFloat(session.difference || 0)).toLocaleString('es-CL')}`,
                createdAt: session.endTime
            });
        }
    }

    // --- Consulta de Logs (excluyendo CASHBOX_OPEN / CASHBOX_CLOSE para no duplicar eventos) ---
    const logQuery = logRepository.createQueryBuilder("log")
        .where("log.createdAt BETWEEN :start AND :end", { start, end })
        .andWhere("log.actionType NOT IN ('CASHBOX_OPEN', 'CASHBOX_CLOSE')");

    if (searchTerm) {
        logQuery.andWhere(new Brackets(qb => {
            qb.where("log.details ILIKE :search", { search: `%${searchTerm}%` })
                .orWhere("log.employeeName ILIKE :search", { search: `%${searchTerm}%` })
                .orWhere("log.actionType ILIKE :search", { search: `%${searchTerm}%` });
        }));
    }
    const logs = await cortar(logQuery, "log", "createdAt").getMany();

    // --- Combinar y Retornar ---
    const combined = [
        ...sales.map(formatSaleAsActivity),
        ...sessionActivities,
        ...logs.map(formatLogAsActivity)
    ];

    const ordenadas = combined
        .filter((a) => !antes || new Date(a.createdAt) < antes)
        .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    if (!limite) return ordenadas;
    const items = ordenadas.slice(0, limite);
    return {
        items,
        hayMas: ordenadas.length > limite,
        siguiente: items.length ? new Date(items[items.length - 1].createdAt).toISOString() : null,
    };
};

export const fetchClosingSummaries = async (filters) => {
    const { startDate, endDate, searchTerm } = filters;

    const query = sessionRepository.createQueryBuilder("session")
        .leftJoinAndSelect("session.employee", "employee")
        .where("session.isActive = :isActive", { isActive: false });

    if (startDate && endDate) {
        query.andWhere("session.endTime BETWEEN :start AND :end", {
            start: new Date(startDate),
            end: new Date(endDate)
        });
    }

    if (searchTerm) {
        query.andWhere(new Brackets(qb => {
            qb.where("employee.firstName ILIKE :search", { search: `%${searchTerm}%` })
                .orWhere("employee.lastName ILIKE :search", { search: `%${searchTerm}%` });
        }));
    }

    query.orderBy("session.endTime", "DESC");

    const sessions = await query.getMany();

    // Formatear respuesta plana para la tabla del frontend
    return sessions.map(s => ({
        id: s.id,
        startTime: s.startTime,
        endTime: s.endTime,
        startAmount: parseFloat(s.startAmount || 0),
        closingCashCount: parseFloat(s.closingCashCount || 0),
        difference: parseFloat(s.difference || 0),
        systemBalance: parseFloat(s.currentBalance || 0),
        closingSummary: s.closingSummary,
        employeeName: s.employee ? `${s.employee.firstName} ${s.employee.lastName || ''}`.trim() : 'Cajero'
    }));
};