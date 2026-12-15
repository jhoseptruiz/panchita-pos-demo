import { logAction } from "../services/log.service.js";

/**
 * B3. Lo que hizo caer una pantalla de la caja: el ErrorBoundary lo manda y queda
 * en action_logs (Actividad, «Errores de pantalla») para verlo después. Corto,
 * porque lo escribe la pantalla.
 */
export const errorDePantalla = async (req, res, next) => {
    try {
        const pantalla = String(req.body?.pantalla ?? "").slice(0, 40) || "desconocida";
        const mensaje = String(req.body?.mensaje ?? "").slice(0, 400);
        await logAction(req.user?.id ?? null, req.user?.name ?? "Desconocido", "ERROR_PANTALLA", `${pantalla}: ${mensaje}`);
        res.status(204).end();
    } catch (err) {
        next(err);
    }
};
