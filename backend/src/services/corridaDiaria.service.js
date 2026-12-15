// S2 · La corrida diaria del SII: lo que mantiene vivo el módulo de compras.
//
// Una vez al día, en horario hábil, la llama el Programador de tareas de
// Windows (S3, scripts/corrida-sii.sh). Hace tres cosas con UNA sola sesión:
//
//   1. Baja los días nuevos, desde unos días antes de la última factura que
//      hay en la base (un documento puede registrarse días después de emitido).
//   2. Concilia los últimos 3 meses contra el RCV: el portal entrega de forma
//      intermitente (~7% de agosto estaba en el RCV y no en la descarga).
//   3. Vuelve a pedir lo que el RCV dice que existe y no tenemos.
//
// Nunca dos a la vez: un candado de Postgres para la corrida entera, que se
// suelta solo si el proceso muere. La sesión del SII la cuida sii.service.js
// (S1): se anota, se cierra con SIGTERM y la próxima cierra la que quedó.
import { AppDataSource } from "../config/dataSource.js";
import { siiHabilitado, autenticar, cerrarSesion, descargarRecibidos } from "./sii.service.js";
import { parseDteXml } from "./dte.service.js";
import { ingestDocuments, enlazarGuiasConsolidadas } from "./dteIngest.service.js";
import { conciliarMes, rangosParaRecuperar } from "./dteReconcile.service.js";
import { registrarIncidencia } from "./incidencias.service.js";

/** Candado de la corrida entera. Distinto del de la sesión (CANDADO_SII). */
export const CANDADO_CORRIDA = 24_102_027;
/** Cuántos días antes de la última factura se vuelve a bajar. */
export const DIAS_DE_SOLAPE = 5;
/** Cuántos meses hacia atrás se concilian contra el RCV, contando el actual. */
export const MESES_A_CONCILIAR = 3;

const iso = (d) => d.toISOString().slice(0, 10);

/** Los meses a conciliar, del más viejo al actual: ['2026-08', '2026-09', '2026-10']. */
export const mesesAConciliar = (hoy = new Date(), n = MESES_A_CONCILIAR) => {
    const salida = [];
    for (let i = n - 1; i >= 0; i--) {
        const d = new Date(Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth() - i, 1));
        salida.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
    }
    return salida;
};

/** Desde dónde bajar: unos días antes de la última factura, o un mes atrás si no hay ninguna. */
export const desdeDondeBajar = (ultima, hoy = new Date()) => {
    const base = ultima ? new Date(`${String(ultima).slice(0, 10)}T00:00:00Z`) : new Date(hoy.getTime() - 30 * 86_400_000);
    return iso(new Date(base.getTime() - DIAS_DE_SOLAPE * 86_400_000));
};

/**
 * Baja un rango con la sesión dada y devuelve los documentos parseados, sin
 * repetir. Un archivo o un documento que no se puede leer se salta y se
 * devuelve aparte: si tiraba, la corrida no ingería nada, ni ese día ni los
 * siguientes, porque el solape vuelve a bajar el mismo archivo.
 */
const bajar = async (desde, hasta, sesion) => {
    const docs = new Map();
    const malos = [];
    const tramos = await descargarRecibidos(desde, hasta, { sesion });
    for (const t of tramos) {
        for (const x of t.xmls) {
            let leidos = [];
            try { leidos = parseDteXml(x, malos); } catch (e) { malos.push({ folio: null, error: e.message }); }
            for (const d of leidos) docs.set(`${d.issuerRut}|${d.docType}|${Number(d.folio)}`, d);
        }
    }
    return { docs: [...docs.values()], incompletos: tramos.filter((t) => t.incompleto).length, malos };
};

const DEPENDENCIAS = {
    habilitado: siiHabilitado, autenticar, cerrarSesion, bajar,
    conciliar: (mes, sesion) => conciliarMes(mes, { sesion }),
    ingerir: (docs, fuente) => ingestDocuments(docs, { sourceFile: fuente }),
    enlazarGuias: () => enlazarGuiasConsolidadas(45),
    // Que terminó bien: si deja de pasar, el admin lo ve (avisos.service.js, descargaParada).
    anotarFin: () => AppDataSource.query(
        `INSERT INTO settings (key, value, description)
         VALUES ('sii_ultima_corrida', $1, 'Última descarga del SII que terminó bien')
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [new Date().toISOString()]),
    // Lo que el SII entregó y no se pudo leer: lo demás entró igual.
    anotarIlegibles: (malos, hoy) => registrarIncidencia(AppDataSource, {
        tipo: "corrida_error", clave: `ilegibles|${iso(hoy)}`,
        detalle: `La descarga del SII del ${iso(hoy)} trajo ${malos.length} documento(s) que no se pudieron leer ` +
                 `(${malos.slice(0, 3).map((m) => m.folio ? `folio ${m.folio}` : m.error).join("; ")}). ` +
                 `Las demás facturas entraron; si se repite con el mismo documento, avisar a quien mantiene el sistema.`,
        datos: { malos: malos.slice(0, 20) },
    }),
    // Que falló: una incidencia por día, aunque se intente varias veces.
    anotarFalla: (e, hoy) => registrarIncidencia(AppDataSource, {
        tipo: "corrida_error", clave: iso(hoy),
        detalle: `La descarga de facturas del SII del ${iso(hoy)} falló: ${String(e.message || e).replace(/\s+/g, " ")}. ` +
                 `Se vuelve a intentar en la próxima corrida; si se repite, revisar la clave del SII o la conexión de la torre.`,
        datos: { codigo: e.code || null },
    }),
};

/**
 * La corrida. Devuelve un resumen; nunca deja la sesión ni el candado tomados.
 *
 * @param {object} opciones
 *   hoy    la fecha de hoy (para probar)
 *   log    dónde escribir cada paso
 *   deps   reemplazos de las dependencias (para probar sin el SII)
 * @returns {Promise<{estado: 'ok'|'apagado'|'ocupado'|'error', ...}>}
 */
export const correrDiaria = async ({ hoy = new Date(), log = console.log, deps = {} } = {}) => {
    const d = { ...DEPENDENCIAS, ...deps };
    const r = { estado: "ok", nuevos: 0, recuperados: 0, faltanAun: 0, incompletos: 0, meses: [] };

    if (!d.habilitado()) {
        log("apagado: SII_HABILITADO no es true. No se baja nada.");
        return { ...r, estado: "apagado" };
    }

    const qr = AppDataSource.createQueryRunner();
    await qr.connect();
    let sesion = null;
    try {
        const [{ ok }] = await qr.query("SELECT pg_try_advisory_lock($1) AS ok", [CANDADO_CORRIDA]);
        if (!ok) {
            log("ya hay una corrida en curso: ésta no hace nada.");
            return { ...r, estado: "ocupado" };
        }

        // Si el SII no deja entrar (sesiones de más, sin red), termina acá.
        sesion = await d.autenticar();

        // 1. Días nuevos
        const [{ ultima }] = await qr.query(`SELECT to_char(MAX(issue_date), 'YYYY-MM-DD') AS ultima FROM dte_documents`);
        const desde = desdeDondeBajar(ultima, hoy);
        const hasta = iso(hoy);
        const nuevos = await d.bajar(desde, hasta, sesion);
        if (nuevos.malos?.length) {
            log(`${nuevos.malos.length} archivo(s) o documento(s) del SII no se pudieron leer: ` +
                nuevos.malos.map((m) => `${m.folio ?? "?"} (${m.error})`).join("; "));
            await d.anotarIlegibles(nuevos.malos, hoy);
        }
        const ing = nuevos.docs.length ? await d.ingerir(nuevos.docs, `corrida-${hasta}`) : { insertados: 0 };
        r.nuevos = ing.insertados;
        r.incompletos += nuevos.incompletos;
        if (ing.fallidos?.length) {
            log(`${ing.fallidos.length} documento(s) no se pudieron guardar y quedan en "Por revisar": ` +
                ing.fallidos.map((f) => `${f.tipo}-${f.folio} (${f.motivo})`).join("; "));
        }
        log(`días ${desde}..${hasta}: ${nuevos.docs.length} bajados, ${ing.insertados} nuevos` +
            (nuevos.incompletos ? `, ${nuevos.incompletos} tramo(s) incompleto(s)` : ""));

        // 2. Conciliación contra el RCV
        const faltantes = [];
        for (const mes of mesesAConciliar(hoy)) {
            const c = await d.conciliar(mes, sesion);
            faltantes.push(...c.faltantes);
            r.meses.push({ mes, enSii: c.enSii, faltan: c.faltantes.length });
            log(`RCV ${mes}: ${c.enSii} en el SII, faltan ${c.faltantes.length}`);
        }

        // 3. Recuperar lo que falta
        if (faltantes.length) {
            const docs = [];
            for (const rango of rangosParaRecuperar(faltantes)) {
                const b = await d.bajar(rango.desde, rango.hasta, sesion);
                docs.push(...b.docs);
                r.incompletos += b.incompletos;
            }
            const rec = docs.length ? await d.ingerir(docs, `recuperado-${hasta}`) : { insertados: 0 };
            r.recuperados = rec.insertados;
            r.faltanAun = Math.max(0, faltantes.length - rec.insertados);
            log(`recuperados ${rec.insertados} de ${faltantes.length}` +
                (r.faltanAun ? ` (el portal no sirve ${r.faltanAun} hoy; se vuelven a pedir mañana)` : ""));
        }

        const guias = await d.enlazarGuias();
        if (guias) log(`${guias} guía(s) enlazada(s) con su factura`);
        await d.anotarFin(hoy);
        return r;
    } catch (e) {
        log(`ERROR ${e.code || ""} ${e.message}`.replace(/\s+/g, " "));
        try { await d.anotarFalla(e, hoy); } catch { /* anotar no puede tapar el error original */ }
        return { ...r, estado: "error", error: e.message, codigo: e.code || null };
    } finally {
        if (sesion) await d.cerrarSesion(sesion);   // sin esto la cuenta se bloquea
        try { await qr.query("SELECT pg_advisory_unlock($1)", [CANDADO_CORRIDA]); } catch { /* se suelta al cortar */ }
        await qr.release();
    }
};
