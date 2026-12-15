// Conciliación entre lo ingerido y lo que el SII dice que existe.
//
// Por qué hace falta: la descarga del portal se hace por rangos de fecha de
// emisión y puede dejar huecos (un documento que se registró después de que
// bajamos ese rango no aparece). Medido: 8 facturas emitidas en agosto estaban
// en el RCV y no en la descarga manual, un ~7% del mes.
//
// Tres cosas que hay que tener presentes o la conciliación miente:
//
//  1. El período tributario NO es el mes de emisión. De los 141 documentos del
//     período agosto, 22 se emitieron en julio. Para cubrir la emisión de un
//     mes hay que mirar mes-1, mes y mes+1.
//  2. El RCV NO incluye guías de despacho (tipo 52). Una guía que sólo está en
//     local no es un error: es lo normal. Son ~27 al mes.
//  3. Un documento con varios "otros impuestos" sale como varias filas
//     (150 filas para 135 documentos en agosto). Ya viene deduplicado del
//     conector, pero si alguien consulta el RCV por otra vía tiene que saberlo.
import { AppDataSource } from "../config/dataSource.js";
import { consultarRCV, autenticar, cerrarSesion } from "./sii.service.js";

// Tipos que el RCV sí reporta. El 52 queda fuera a propósito: no está.
export const TIPOS_EN_RCV = [33, 34, 56, 61];

const normalizarRut = (r) => String(r || "").replace(/\./g, "").trim().toUpperCase();
const monto = (v) => Number(String(v ?? "").trim()) || 0;

/**
 * Guarda lo que el RCV dice de cada documento en rcv_compras (migration_v19).
 *
 * El portal entrega los XML de forma intermitente (la noche del 27/10 faltaban
 * 41), pero el RCV trae los montos de todos: con esto Negocio cuenta la plata
 * de lo que todavía no llega en detalle. costo = total − IVA recuperable: neto +
 * exento + otros impuestos, lo mismo que se cuenta de un XML. Una base sin la
 * tabla (sin la v19 de Consultas) se salta: la conciliación sigue igual.
 *
 * @returns {Promise<number>} cuántas filas se guardaron
 */
export const guardarRcv = async (docs, manager = AppDataSource) => {
    const filas = docs.filter((d) => d.emision).map((d) => ({
        rut: d.rut, doc_type: d.tipo, folio: d.folio, emision: d.emision, periodo: d.periodo,
        proveedor: d.proveedor ?? null, neto: d.neto ?? 0, exento: d.exento ?? 0,
        iva_recuperable: d.ivaRecuperable ?? 0, total: d.monto ?? 0,
    }));
    if (!filas.length) return 0;
    try {
        await manager.query(
            `INSERT INTO rcv_compras (rut, doc_type, folio, emision, periodo, proveedor,
                                      neto, exento, iva_recuperable, total, costo, visto_at)
             SELECT rut, doc_type, folio, emision, periodo, proveedor,
                    neto, exento, iva_recuperable, total, total - iva_recuperable, now()
               FROM jsonb_to_recordset($1::jsonb) AS x(rut text, doc_type int, folio bigint, emision date,
                    periodo text, proveedor text, neto numeric, exento numeric, iva_recuperable numeric, total numeric)
             ON CONFLICT (rut, doc_type, folio) DO UPDATE
                SET emision = EXCLUDED.emision, periodo = EXCLUDED.periodo, proveedor = EXCLUDED.proveedor,
                    neto = EXCLUDED.neto, exento = EXCLUDED.exento, iva_recuperable = EXCLUDED.iva_recuperable,
                    total = EXCLUDED.total, costo = EXCLUDED.costo, visto_at = now()`,
            [JSON.stringify(filas)]);
    } catch (e) {
        if (e.code === "42P01") return 0;   // la base todavía no tiene rcv_compras
        throw e;
    }
    return filas.length;
};

/** Los tres períodos tributarios que cubren la emisión de un mes. */
export const periodosQueCubren = (mes) => {
    const [a, m] = mes.split("-").map(Number);
    const salida = [];
    for (const delta of [-1, 0, 1]) {
        const d = new Date(Date.UTC(a, m - 1 + delta, 1));
        salida.push(`${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
    }
    return salida;
};

/**
 * Compara lo que el SII reporta contra lo que tenemos ingerido.
 *
 * @param {string} mesEmision  'AAAA-MM'
 * @param {object} opciones
 *   consultar  inyectable para poder probar sin tocar el SII
 *   guardar    guardar las filas en rcv_compras (por defecto, sólo las del SII de verdad)
 *   sesion     una sesión ya abierta (la corrida diaria usa una sola para
 *              todo); si viene, la cierra quien la abrió
 * @returns {Promise<{faltantes, coinciden, soloLocal, guiasLocales, periodos}>}
 */
export const conciliarMes = async (mesEmision, { consultar = consultarRCV, sesion: dada = null,
                                                 guardar = consultar === consultarRCV } = {}) => {
    const periodos = periodosQueCubren(mesEmision);

    // --- lo que el SII dice que existe
    // Una sola sesión para las 12 consultas: abrir una por consulta hace que
    // el SII corte por exceso de sesiones.
    const propia = consultar === consultarRCV && !dada;
    const sesion = dada ?? (propia ? await autenticar() : null);
    try {

    const enSii = new Map();
    for (const periodo of periodos) {
        for (const tipo of TIPOS_EN_RCV) {
            for (const fila of await consultar(periodo, tipo, sesion)) {
                const rut = normalizarRut(fila["RUT Proveedor"]);
                const folio = String(fila.Folio || "").trim();
                if (!rut || !folio) continue;
                // Fecha Docto viene DD/MM/AAAA
                const [d, m, a] = String(fila["Fecha Docto"] || "").split("/");
                const emision = a && m && d ? `${a}-${m}-${d}` : null;
                enSii.set(`${rut}|${tipo}|${Number(folio)}`, {
                    rut, tipo, folio: Number(folio), periodo,
                    emision,
                    proveedor: fila["Razon Social"],
                    monto: monto(fila["Monto Total"]),
                    neto: monto(fila["Monto Neto"]),
                    exento: monto(fila["Monto Exento"]),
                    ivaRecuperable: monto(fila["Monto IVA Recuperable"]),
                });
            }
        }
    }

    // Los montos de todo lo que el SII reporta, para Negocio. Sólo si vino del
    // SII de verdad: los verificadores pasan filas falsas.
    const guardados = guardar ? await guardarRcv([...enSii.values()]) : 0;

    // --- lo que tenemos, por mes de EMISIÓN (que es como se descarga)
    const locales = await AppDataSource.query(
        `SELECT issuer_rut, doc_type, folio, issue_date, status
           FROM dte_documents
          WHERE to_char(issue_date, 'YYYY-MM') = $1`, [mesEmision]);

    const enLocal = new Map();
    const guiasLocales = [];
    for (const d of locales) {
        if (Number(d.doc_type) === 52) { guiasLocales.push(d); continue; }
        enLocal.set(`${normalizarRut(d.issuer_rut)}|${Number(d.doc_type)}|${Number(d.folio)}`, d);
    }

    // --- comparar, mirando sólo lo emitido en el mes pedido
    const faltantes = [];
    const coinciden = [];
    for (const [clave, doc] of enSii) {
        if (doc.emision && !doc.emision.startsWith(mesEmision)) continue;  // de otro mes
        (enLocal.has(clave) ? coinciden : faltantes).push(doc);
    }

    const soloLocal = [];
    for (const [clave, doc] of enLocal) {
        if (!enSii.has(clave)) soloLocal.push(doc);
    }

    return {
        mesEmision, periodos,
        enSii: enSii.size,
        guardados,
        faltantes,      // están en el SII y NO los tenemos → hay que bajarlos
        coinciden,
        soloLocal,      // los tenemos y el SII no los reporta en estos períodos
        guiasLocales,   // no son un error: el RCV no las incluye
    };
    } finally {
        // Sin esto las sesiones se acumulan hasta que el SII bloquea la cuenta.
        if (propia) await cerrarSesion(sesion);
    }
};

/** Rangos de fechas a redescargar para tapar los huecos encontrados. */
export const rangosParaRecuperar = (faltantes) => {
    const dias = [...new Set(faltantes.map((f) => f.emision).filter(Boolean))].sort();
    const rangos = [];
    for (const dia of dias) {
        const ultimo = rangos[rangos.length - 1];
        const siguiente = ultimo
            ? new Date(Date.parse(`${ultimo.hasta}T00:00:00Z`) + 86400000).toISOString().slice(0, 10)
            : null;
        if (ultimo && dia === siguiente) ultimo.hasta = dia;
        else rangos.push({ desde: dia, hasta: dia });
    }
    return rangos;
};
