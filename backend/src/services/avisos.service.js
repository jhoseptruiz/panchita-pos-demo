// El aviso de arriba de la caja: lo que alguien tiene que mirar, sin ir a buscarlo.
//
// Va en la pantalla principal, donde estaba el efectivo antes de K5 (decidido
// por el usuario el 19/10). Tres partes:
//
//   S4   Para todos: cuántas facturas esperan recepción. También cuántos días
//        van sin facturas nuevas, con la fecha de la última factura en la base
//        y no con la corrida; la caja no lo muestra (el 20/10 el usuario sacó
//        el aviso rojo de "avisar a quien mantiene el sistema"), pero queda en
//        la respuesta para quien lo quiera mirar.
//   Pr   Para todos: las etiquetas de góndola que quedaron con el precio viejo
//        porque el precio siguió al costo.
//   Rev  Sólo el admin: lo que no se decide solo. La dueña no entra al
//        sistema, así que el admin es quien administra la caja.
import { AppDataSource } from "../config/dataSource.js";
import { getSetting } from "./config.service.js";
import { resumenBandeja } from "./dteQuery.service.js";
import { pendientesBajoCosto } from "./aprendizaje.service.js";
import { incidenciasPorRevisar } from "./incidencias.service.js";
import { getQuickSaleProductId } from "./product.service.js";
import { esCodigoAprendible } from "../utils/gtin.util.js";

/** Desde cuántos días sin una factura nueva se avisa (S4). */
export const DIAS_SIN_FACTURAS = 3;
/** Una diferencia de caja sobre esto le aparece al admin (K4). */
export const UMBRAL_DIFERENCIA = 2000;
/** Sin fecha de corte, cuánto hacia atrás se miran los cierres de caja. */
const DIAS_HACIA_ATRAS = 14;

export const TIPOS_REVISION = ["diferencia", "sin_contar", "bajo_costo", "faltante", "incidencia"];

/** Desde cuántos días sin una descarga del SII que termine bien se le avisa al admin. */
export const DIAS_SIN_DESCARGA = 2;

/**
 * La descarga automática del SII, si dejó de terminar bien. La tarea de Windows
 * puede dejar de correr (un reinicio, WSL que no levanta) sin que nada falle a
 * la vista: las facturas simplemente dejan de llegar. Sólo después de que corrió
 * bien alguna vez, así no aparece mientras no esté configurada. Va en "Por
 * revisar" del admin, no en la franja de todos (el aviso rojo se sacó el 20/10).
 */
const descargaParada = async () => {
    const [s] = await AppDataSource.query(`SELECT value FROM settings WHERE key = 'sii_ultima_corrida'`);
    const ultima = s?.value ? new Date(s.value) : null;
    if (!ultima || Number.isNaN(ultima.getTime())) return null;
    const dias = Math.floor((Date.now() - ultima.getTime()) / 86_400_000);
    return dias >= DIAS_SIN_DESCARGA ? { desde: ultima.toISOString(), dias } : null;
};

/**
 * Desde cuándo mirar. Lo de antes de instalar no es trabajo pendiente: en la
 * marcha blanca hay 717 cierres con el esperado a la vista, y listarlos
 * taparía los nuevos.
 */
const desde = () => {
    const corte = getSetting("dte_fecha_corte");
    if (corte) return new Date(`${String(corte).slice(0, 10)}T00:00:00`);
    return new Date(Date.now() - DIAS_HACIA_ATRAS * 86_400_000);
};

const noRevisado = (tipo, columna) =>
    `NOT EXISTS (SELECT 1 FROM revisiones r WHERE r.tipo = '${tipo}' AND r.ref_id = ${columna})`;

/** S4: facturas por recibir y hace cuánto no entra una nueva. */
const facturas = async () => {
    const { por_recibir } = await resumenBandeja();
    const [u] = await AppDataSource.query(
        `SELECT MAX(issue_date)::date AS ultima, (current_date - MAX(issue_date)::date)::int AS dias
           FROM dte_documents`);
    return {
        porRecibir: por_recibir,
        ultimaFactura: u?.ultima ?? null,
        diasSinFacturas: u?.dias ?? null,
        sinFacturas: u?.dias !== null && u?.dias !== undefined && u.dias >= DIAS_SIN_FACTURAS,
    };
};

/** Pr: una fila por producto, con el último precio. Sólo los que están a la venta. */
export const etiquetasPorCambiar = () => AppDataSource.query(
    `SELECT DISTINCT ON (c.product_id)
            c.product_id, p.name, p.code, c.precio_anterior::float, p.selling_price::float AS precio_nuevo,
            c.created_at
       FROM cambios_precio c
       JOIN products p ON p.id = c.product_id
      WHERE c.etiquetado_at IS NULL AND p.is_active
      ORDER BY c.product_id, c.created_at ASC`);

/** La etiqueta ya está puesta: marcar_etiqueta (migration_v21), la misma que usa Consultas. */
export const marcarEtiqueta = async (productId, employeeId) => {
    await AppDataSource.query(`SELECT marcar_etiqueta($1, $2)`, [productId, employeeId]);
};

/** Rev: lo que el admin tiene que mirar, en cuatro listas. */
export const porRevisar = async () => {
    const d = desde();
    const nombre = `COALESCE(NULLIF(trim(concat_ws(' ', e.first_name, e.last_name)), ''), 'Sin nombre')`;
    const diferencias = await AppDataSource.query(
        `SELECT cs.id, ${nombre} AS cajera, cs.end_time, cs.difference::float AS diferencia
           FROM cash_sessions cs JOIN employees e ON e.id = cs.employee_id
          WHERE NOT cs.is_active AND cs.end_time >= $1
            AND cs.difference IS NOT NULL AND abs(cs.difference) > $2
            AND ${noRevisado("diferencia", "cs.id")}
          ORDER BY cs.end_time DESC`, [d, UMBRAL_DIFERENCIA]);
    const sinContar = await AppDataSource.query(
        `SELECT cs.id, ${nombre} AS cajera, cs.start_time, cs.end_time
           FROM cash_sessions cs JOIN employees e ON e.id = cs.employee_id
          WHERE NOT cs.is_active AND cs.end_time >= $1
            AND cs.difference IS NULL AND (cs.closing_summary->>'isForceClosed')::boolean
            AND ${noRevisado("sin_contar", "cs.id")}
          ORDER BY cs.end_time DESC`, [d]);
    const bajoCosto = await pendientesBajoCosto();
    const revisados = new Set((await AppDataSource.query(
        `SELECT ref_id::text AS id FROM revisiones WHERE tipo = 'bajo_costo'`)).map((r) => r.id));
    const faltantes = await AppDataSource.query(
        `SELECT l.id, d.issuer_name AS proveedor, d.doc_type, d.folio, d.issue_date,
                COALESCE(p.name, l.name) AS producto,
                (l.quantity - l.quantity_received)::float AS falto, l.unit_cost_final::float AS costo
           FROM dte_document_lines l
           JOIN dte_documents d ON d.id = l.dte_document_id
           LEFT JOIN products p ON p.id = l.product_id
          WHERE d.status = 'procesado' AND l.quantity_received IS NOT NULL
            AND l.quantity_received < l.quantity
            AND ${noRevisado("faltante", "l.id")}
          ORDER BY d.issue_date DESC, d.folio, l.line_no`);
    return {
        diferencias, sinContar,
        bajoCosto: bajoCosto.filter((p) => !revisados.has(p.id)),
        faltantes,
        // Lo que la automatización de facturas no decidió sola (incidencias.service.js).
        incidencias: await incidenciasPorRevisar(),
        descargaParada: await descargaParada(),
    };
};

export const marcarRevisado = async (tipo, refId, employeeId) => {
    if (!TIPOS_REVISION.includes(tipo)) throw new Error(`Tipo de revisión desconocido: ${tipo}`);
    await AppDataSource.query(
        `INSERT INTO revisiones (tipo, ref_id, revisado_por) VALUES ($1, $2, $3)
         ON CONFLICT (tipo, ref_id) DO NOTHING`, [tipo, refId, employeeId]);
};

/**
 * Lo que se vende y no está (bien) en el catálogo, para las cajeras: ellas
 * reciben, ponen precios y mantienen el inventario.
 *
 *   sueltos   códigos escaneados que se cobraron como Venta Rápida en los
 *             últimos 60 días: se pueden agregar ya, sin esperar las 3 ventas
 *             del aprendizaje (aprendizaje.service.js).
 *   nacidos   lo que el aprendizaje creó solo ("Producto 7802…", en "Otros"):
 *             falta ponerle nombre y categoría.
 */
export const porAgregarAlCatalogo = async () => {
    const ventaRapida = await getQuickSaleProductId();
    const sueltos = (await AppDataSource.query(
        `SELECT si.scanned_code AS code, COUNT(DISTINCT si.sale_id)::int AS ventas,
                (array_agg(si.price_at_sale::float ORDER BY s.sale_date DESC))[1] AS precio,
                (array_agg(si.product_name_cache ORDER BY s.sale_date DESC)
                    FILTER (WHERE si.product_name_cache NOT IN ('Venta Rápida', 'Producto Genérico')))[1] AS nombre,
                MAX(s.sale_date) AS ultima
           FROM sale_items si JOIN sales s ON s.id = si.sale_id
          WHERE si.product_id = $1 AND si.scanned_code IS NOT NULL
            AND s.sale_date > now() - interval '60 days'
            AND NOT EXISTS (SELECT 1 FROM products p WHERE p.code = si.scanned_code)
          GROUP BY si.scanned_code
          ORDER BY ventas DESC, ultima DESC
          LIMIT 100`, [ventaRapida])).filter((s) => esCodigoAprendible(s.code)).slice(0, 50);
    const nacidos = await AppDataSource.query(
        `SELECT id, name, code, selling_price::float AS precio, created_at
           FROM products
          WHERE origen = 'caja' AND is_active
            AND (name ~ '^Producto [0-9]+$' OR category IS NULL OR category = 'Otros')
          ORDER BY created_at DESC
          LIMIT 50`);
    return { sueltos, nacidos };
};

/** Lo que muestra el aviso, en números. El detalle se pide al abrirlo. */
export const resumenAvisos = async ({ admin = false } = {}) => {
    const f = await facturas();
    const etiquetas = (await etiquetasPorCambiar()).length;
    let revisar = null;
    if (admin) {
        const r = await porRevisar();
        revisar = r.diferencias.length + r.sinContar.length + r.bajoCosto.length + r.faltantes.length +
                  r.incidencias.length + (r.descargaParada ? 1 : 0);
    }
    const catalogo = await porAgregarAlCatalogo();
    return { ...f, diasParaAvisar: DIAS_SIN_FACTURAS, etiquetas, revisar,
             porCatalogo: catalogo.sueltos.length + catalogo.nacidos.length };
};
