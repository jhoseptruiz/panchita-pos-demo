import * as sessionService from "../services/cashSession.service.js";
import * as printService from "../services/print.service.js";
import { logAction } from "../services/log.service.js";

const esAdmin = (req) => req.user?.role === 'admin';

// K5. Cuánta plata hay en la caja lo ve sólo el admin: si la cajera ve el
// esperado, el cuadre deja de ser un control (sabe cuánto sobra). Se filtra
// acá, no sólo en la pantalla.
const sesionParaRol = (session, req) => {
    if (!session || esAdmin(req)) return session;
    const { currentBalance, turnover, closingCashCount, difference, closingSummary, ...visible } = session;
    return visible;
};

export const getActive = async (req, res, next) => {
    try {
        const session = await sessionService.getActiveSession();
        res.json(sesionParaRol(session, req) || null);
    } catch (err) { next(err); }
};

export const openSession = async (req, res, next) => {
    try {
        const { employeeId, startAmount } = req.body;
        if (!employeeId || startAmount === undefined) return res.status(400).json({ message: "Datos incompletos" });
        const newSession = await sessionService.openSession(req.body);
        res.status(201).json(newSession);
    } catch (err) { next(err); }
};

export const registerMovement = async (req, res, next) => {
    try {
        const { type, amount, reason, adminRut, adminPassword, adminBarcode } = req.body;
        if (!type || amount === undefined) {
            return res.status(400).json({ message: "Faltan datos obligatorios para el movimiento (type, amount)." });
        }
        const updatedSession = await sessionService.registerMovement(req.body);
        res.status(200).json(updatedSession);
    } catch (err) { next(err); }
};

export const closeSession = async (req, res, next) => {
    try {
        const closedSession = await sessionService.closeSession(req.params.id, req.body);
        // K4. Lo ciego es el conteo: mientras cuenta, la cajera no ve el
        // esperado (CloseSessionModal), así no puede teclear hasta que cuadre.
        // Con lo contado ya guardado, ve el mismo resumen que el admin
        // (decidido por el usuario el 25/10).
        res.json({
            closedSession,
            summary: closedSession.closingSummary || {}
        });
    } catch (err) { next(err); }
};

export const getHistory = async (req, res, next) => {
    try {
        const { page, limit } = req.query;
        const history = await sessionService.getSessionHistory(page, limit);
        res.json(history);
    } catch (err) { next(err); }
};

export const openDrawer = async (req, res, next) => {
    try {
        // Ejecutar el comando físico usando el servicio CUPS configurado
        await printService.openDrawer();
        // K8. Cada apertura queda anotada, con quién y para qué: abrir la gaveta
        // sin venta es la forma más simple de sacar plata. Hoy no quedaba nada.
        const motivo = ['venta', 'cierre', 'movimiento'].includes(req.body?.motivo) ? req.body.motivo : 'sin venta';
        await logAction(req.user?.id ?? null, req.user?.name ?? 'Desconocido', 'DRAWER_OPEN', `Gaveta abierta (${motivo})`);
        res.json({ success: true, message: "Gaveta física abierta" });
    } catch (err) { next(err); }
};