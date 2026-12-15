// Incidencias: lo que la automatización de facturas no decide sola (migration_v18).
//
// La regla es que la cadena no se detiene: un documento que no se puede leer,
// una línea que no se pudo recibir, un costo que no se parece al de siempre o
// una descarga del SII que falló dejan una incidencia y lo demás sigue. El
// admin las ve en "Por revisar" (avisos.service.js) y las marca como revisadas.
import { AppDataSource } from "../config/dataSource.js";
import { aislado, enTransaccion } from "../utils/transaccion.util.js";

export const TIPOS_INCIDENCIA = ["documento_error", "linea_error", "costo_raro", "corrida_error", "nota_credito"];

/**
 * Registra una incidencia, o le suma una vez si el mismo problema ya estaba
 * (mismo tipo y clave). Nunca tira: un aviso que falla no puede detener lo que
 * está avisando.
 */
export const registrarIncidencia = async (manager = AppDataSource, { tipo, clave, detalle, datos = null }) => {
    const guardar = () => manager.query(
        `INSERT INTO incidencias (tipo, clave, detalle, datos) VALUES ($1, $2, $3, $4)
         ON CONFLICT (tipo, clave) DO UPDATE
            SET detalle = EXCLUDED.detalle, datos = EXCLUDED.datos,
                veces = incidencias.veces + 1, ultimo_at = now()`,
        [tipo, String(clave).slice(0, 500), String(detalle).slice(0, 2000), datos ? JSON.stringify(datos) : null]);
    try {
        if (enTransaccion(manager)) {
            const r = await aislado(manager, guardar);
            if (!r.ok) throw r.error;
        } else {
            await guardar();
        }
    } catch (e) {
        console.error(`[incidencia ${tipo}] no se pudo registrar: ${e.message} · ${detalle}`);
    }
};

/** Las que el admin todavía no revisó. */
export const incidenciasPorRevisar = () => AppDataSource.query(
    `SELECT i.id, i.tipo, i.detalle, i.veces, i.creado_at, i.ultimo_at
       FROM incidencias i
      WHERE NOT EXISTS (SELECT 1 FROM revisiones r WHERE r.tipo = 'incidencia' AND r.ref_id = i.id)
      ORDER BY i.ultimo_at DESC
      LIMIT 100`);
