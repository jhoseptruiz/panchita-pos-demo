// Consultas para las pantallas del módulo de DTE.
import { AppDataSource } from "../config/dataSource.js";
import { TIPOS_QUE_ENTRAN_A_STOCK } from "../utils/dteTipo.util.js";
import { lineaEntraAStock } from "../utils/dteLinea.util.js";
import { nombreDeFactura } from "../utils/nombre.util.js";
import { pedidoQueCubre, TOLERANCIA, ESTADOS_ABIERTOS } from "./pedidoFactura.service.js";
import { juntarConPedido } from "./pedidoPropuesta.service.js";
import { codigosAmbiguosDelLote } from "./codigosProveedor.service.js";
import { claveDeVinculo } from "../utils/dteVinculo.util.js";

// Lista de tipos armada en código, no desde parámetros: no toca sanitizar.
const LISTA_TIPOS = TIPOS_QUE_ENTRAN_A_STOCK.join(",");
const SQL_ENTRAN_A_STOCK = `d.doc_type IN (${LISTA_TIPOS})`;
// B5. La factura de un proveedor de gasto (luz, obras, el almuerzo del
// personal) no es mercadería: no se ofrece para recibir ni cuenta como
// pendiente. Se calcula al consultar, así que reclasificar un proveedor se
// nota al tiro, también en lo que ya llegó.
const SQL_NO_ES_GASTO = `NOT EXISTS (SELECT 1 FROM suppliers sg WHERE sg.id = d.supplier_id AND sg.tipo_compra = 'gasto')`;
// G2. Tampoco la de un proveedor nuevo que la dueña todavía no clasifica: si
// fuera de gasto, la cajera la recibiría y crearía productos (v25).
const SQL_PROVEEDOR_CLASIFICADO = `NOT proveedor_por_clasificar(d.supplier_id)`;

// Una factura de puros gastos de línea (la carne del almuerzo, gastos-por-linea.json)
// no tiene nada que recibir. sin_nombre sí: llegó mercadería y hay que decir cuál.
const SQL_TRAE_MERCADERIA = `EXISTS (SELECT 1 FROM dte_document_lines lm
    WHERE lm.dte_document_id = d.id AND lm.line_class IN ('producto', 'sin_nombre'))`;

// Una guía cuya factura ya se recibió entró con ella (quickReceive no la deja recibir).
const SQL_GUIA_NO_ENTRO = `NOT (d.doc_type = 52 AND EXISTS (SELECT 1 FROM dte_documents fc
    WHERE fc.id = d.consolidated_by_id AND fc.status = 'procesado'))`;

/** Bandeja de documentos recibidos, con lo que la pantalla necesita mostrar. */
export const listarDocumentos = async ({ estado, tipo, soloCompras, desde, hasta, limite = 50, offset = 0 } = {}) => {
    const filtros = [];
    const params = [];
    const agregar = (sql, valor) => { params.push(valor); filtros.push(sql.replace("?", `$${params.length}`)); };

    if (estado) agregar("d.status = ?", estado);
    if (tipo) agregar("d.doc_type = ?", Number(tipo));
    // La bandeja de recepción pide esto: lo que no entra a stock no tiene por
    // qué ofrecer un botón de recibir. Las notas de crédito se miran aparte.
    if (soloCompras === true || soloCompras === "1" || soloCompras === "true") {
        // Un servicio (luz, gas) de un proveedor sin tipo pasaba: la cajera veía un
        // botón de recibir que sólo podía fallar. resumenBandeja ya lo dejaba fuera.
        filtros.push(SQL_ENTRAN_A_STOCK, SQL_NO_ES_GASTO, SQL_PROVEEDOR_CLASIFICADO, "d.kind <> 'servicio'", SQL_TRAE_MERCADERIA, SQL_GUIA_NO_ENTRO);
    }
    if (desde) agregar("d.issue_date >= ?", desde);
    if (hasta) agregar("d.issue_date <= ?", hasta);
    const where = filtros.length ? `WHERE ${filtros.join(" AND ")}` : "";

    const filas = await AppDataSource.query(
        `SELECT d.id, d.doc_type, d.folio, d.issuer_name, d.issuer_rut, d.issue_date,
                d.total_amount, d.status, d.kind, d.purchase_order_id,
                d.consolidated_by_id,
                COUNT(l.id)::int                                        AS lineas,
                COUNT(l.product_id)::int                                AS lineas_vinculadas,
                COUNT(*) FILTER (WHERE l.status = 'excepcion')::int     AS lineas_en_duda,
                COALESCE(SUM(l.quantity * l.unit_cost_final), 0)::float AS costo_estimado
           FROM dte_documents d
           LEFT JOIN dte_document_lines l ON l.dte_document_id = d.id
           ${where}
          GROUP BY d.id
          ORDER BY d.issue_date DESC, d.folio DESC
          LIMIT ${Number(limite)} OFFSET ${Number(offset)}`, params);

    const [{ n }] = await AppDataSource.query(
        `SELECT COUNT(*)::int n FROM dte_documents d ${where}`, params);

    // D7. La factura por recibir dice qué pedido cubre, sin tener que abrirla.
    const pendientes = filas.filter((f) => f.status === "pendiente").map((f) => f.id);
    const pedidos = pendientes.length ? await pedidosDeFacturasPorRecibir(pendientes) : new Map();
    for (const f of filas) f.pedido = pedidos.get(f.id) ?? null;

    return { documentos: filas, total: n };
};

/**
 * D7. El pedido que cubriría cada factura por recibir, con la misma regla que
 * al recibirla (pedidoQueCubre). Sólo mira las facturas de proveedores con un
 * pedido abierto, que son pocas. Devuelve docId → { id, order_date, folio }.
 */
export const pedidosDeFacturasPorRecibir = async (ids = null) => {
    const docs = await AppDataSource.query(
        `SELECT d.id, d.folio, d.supplier_id, d.issue_date FROM dte_documents d
          WHERE d.status = 'pendiente' AND ${SQL_ENTRAN_A_STOCK} AND ${SQL_NO_ES_GASTO} AND ${SQL_PROVEEDOR_CLASIFICADO}
            AND ($1::uuid[] IS NULL OR d.id = ANY($1::uuid[]))
            AND EXISTS (SELECT 1 FROM purchase_orders po WHERE po.supplier_id = d.supplier_id
                          AND po.source = 'manual' AND po.status = ANY($2))`, [ids, ESTADOS_ABIERTOS]);
    if (!docs.length) return new Map();
    const lineas = await AppDataSource.query(
        `SELECT dte_document_id, product_id, match_method, ean13, line_class FROM dte_document_lines
          WHERE dte_document_id = ANY($1::uuid[])`, [docs.map((d) => d.id)]);
    const porDoc = new Map();
    for (const l of lineas) {
        if (!porDoc.has(l.dte_document_id)) porDoc.set(l.dte_document_id, []);
        porDoc.get(l.dte_document_id).push(l);
    }
    const resultado = new Map();
    for (const d of docs) {
        const p = await pedidoQueCubre(AppDataSource, d, porDoc.get(d.id) || []);
        if (p) resultado.set(d.id, { id: p.id, order_date: p.order_date, folio: d.folio });
    }
    return resultado;
};

/** Un documento con sus líneas y la propuesta de cada una. */
export const obtenerDocumento = async (id) => {
    const [doc] = await AppDataSource.query(
        `SELECT d.*, s.name AS supplier_name
           FROM dte_documents d
           LEFT JOIN suppliers s ON s.id = d.supplier_id
          WHERE d.id = $1`, [id]);
    if (!doc) return null;

    doc.lineas = await AppDataSource.query(
        `SELECT l.*, p.name AS producto_nombre, p.code AS producto_codigo,
                p.stock AS producto_stock, p.selling_price AS producto_precio,
                p.cost_price AS producto_costo, p.cost_source AS producto_costo_origen
           FROM dte_document_lines l
           LEFT JOIN products p ON p.id = l.product_id
          WHERE l.dte_document_id = $1
          ORDER BY l.line_no`, [id]);

    // Lo que se aprendió después de ingerirla (otra factura del mismo día ya
    // recibida): quickReceive lo va a reconocer, así que la pantalla también.
    const sinConfirmar = doc.lineas.filter((l) => lineaEntraAStock(l.line_class) &&
        !(l.product_id && (l.match_method === "codigo" || l.match_method === "ean")));
    if (sinConfirmar.length && doc.supplier_id && doc.status === "pendiente") {
        const ambiguos = await codigosAmbiguosDelLote(AppDataSource, doc.lineas
            .filter((l) => l.supplier_code && l.line_class === "producto")
            .map((l) => ({ rut: doc.issuer_rut, cod: l.supplier_code, name: l.name })));
        const claves = new Map(sinConfirmar.map((l) => [l.id, claveDeVinculo({
            supplierCode: l.supplier_code && !ambiguos.has(`${doc.issuer_rut}|${l.supplier_code}`) ? l.supplier_code : null,
            name: l.name })]));
        const aprendidos = new Map((await AppDataSource.query(
            `SELECT spc.supplier_code, p.id, p.name FROM supplier_product_codes spc
               JOIN products p ON p.id = spc.product_id
              WHERE spc.supplier_id = $1 AND spc.supplier_code = ANY($2::varchar[])`,
            [doc.supplier_id, [...new Set(claves.values())]])).map((f) => [f.supplier_code, f]));
        for (const l of sinConfirmar) l.aprendido = aprendidos.get(claves.get(l.id)) ?? null;
    }

    // A qué va cada línea al recibir, con las mismas reglas que quickReceive
    // (Rec1): la pantalla lo muestra en vez de adivinarlo.
    //   producto    vínculo aprendido o EAN: suma a ese producto.
    //   existente   el EAN ya es de un producto (pendiente o inactivo): se reutiliza.
    //   nuevo       nace pendiente, con el nombre limpio que se puede corregir (Rec3).
    //   nada        flete, ajuste, o una línea sin cantidad: no hay nada que contar.
    const eans = doc.lineas.filter((l) => l.ean13).map((l) => l.ean13);
    const porEan = new Map((eans.length ? await AppDataSource.query(
        `SELECT id, code, name, pendiente, origen FROM products WHERE code = ANY($1::varchar[])`, [eans]) : [])
        .map((p) => [p.code, p]));
    for (const l of doc.lineas) {
        const confirmado = (l.product_id && (l.match_method === "codigo" || l.match_method === "ean")) || !!l.aprendido;
        const existente = !confirmado && l.ean13 ? porEan.get(l.ean13) : null;
        l.va_a = !lineaEntraAStock(l.line_class) || !(Number(l.quantity) > 0) ? "nada"
            : confirmado ? "producto" : existente ? "existente" : "nuevo";
        l.destino_nombre = l.aprendido ? l.aprendido.name : confirmado ? l.producto_nombre
            : existente ? existente.name : nombreDeFactura(l) || l.name;
        // Sólo se renombra lo que nace de factura y sigue pendiente: el catálogo no se toca.
        l.se_puede_renombrar = l.va_a === "nuevo" || (l.va_a === "existente" && existente.pendiente && existente.origen === "dte");
    }

    // Las guías que esta factura consolida: su stock ya entró, acá sólo se valoriza.
    doc.guias_consolidadas = await AppDataSource.query(
        `SELECT id, folio, issue_date, status FROM dte_documents
          WHERE consolidated_by_id = $1 ORDER BY issue_date`, [id]);

    // D4. El pedido que cubre: si ya se recibió, el enganchado; si no, el que
    // engancharía al confirmar, con la misma regla que quickReceive.
    const pedidoId = doc.purchase_order_id ?? (doc.status === "pendiente"
        ? (await pedidoQueCubre(AppDataSource, doc, doc.lineas))?.id : null);
    doc.pedido = pedidoId ? await resumenPedido(pedidoId) : null;
    if (doc.pedido?.source !== "manual") doc.pedido = null;

    // D7. Pedido y factura lado a lado; lo que nacería nuevo, propuesto contra
    // lo que falta del pedido. Ya recibida, sólo la comparación.
    if (doc.pedido) {
        doc.pedido.items = await juntarConPedido(AppDataSource, doc, doc.pedido.id,
            { proponer: doc.status === "pendiente" });
    }

    // Sin un producto reconocido, pedidoQueCubre no puede saber qué pedido cubre
    // (la primera factura de un proveedor sin vínculos). Si ese proveedor tiene
    // un solo pedido abierto, se muestra como posible y se proponen sus
    // productos. No se une solo: si quien recibe confirma una línea, al recibir
    // la factura cubre ese pedido (quickReceive cuenta lo confirmado).
    if (!doc.pedido && doc.status === "pendiente" && doc.supplier_id) {
        const abiertos = await AppDataSource.query(
            `SELECT id FROM purchase_orders
              WHERE supplier_id = $1 AND source = 'manual' AND status = ANY($2)
                AND order_date::date <= $3::date + 1`, [doc.supplier_id, ESTADOS_ABIERTOS, doc.issue_date]);
        if (abiertos.length === 1) {
            doc.pedidoPosible = await resumenPedido(abiertos[0].id);
            doc.pedidoPosible.items = await juntarConPedido(AppDataSource, doc, abiertos[0].id);
        }
    }

    return doc;
};

/** Lo que muestra la pantalla de un pedido: cuánto se pidió y cuánto llegó. */
const resumenPedido = async (id) => {
    const [p] = await AppDataSource.query(
        `SELECT po.id, po.source, po.status, po.order_date, po.expected_delivery_date,
                COUNT(poi.id) FILTER (WHERE poi.quantity_ordered > 0)::int AS lineas,
                COUNT(poi.id) FILTER (WHERE poi.quantity_ordered > 0
                                        AND poi.quantity_received >= poi.quantity_ordered * (1 - $2::numeric))::int AS completas
           FROM purchase_orders po
           LEFT JOIN purchase_order_items poi ON poi.purchase_order_id = po.id
          WHERE po.id = $1
          GROUP BY po.id`, [id, TOLERANCIA]);
    return p ?? null;
};

/**
 * Cola del admin, ordenada por recurrencia.
 *
 * El orden importa: 122 SKU concentran la mitad de las líneas y 585 aparecen
 * una sola vez en diez meses. Mirar la cola por orden alfabético o por fecha
 * es gastar atención en lo que no mueve el negocio.
 */
export const colaDeExcepciones = async ({ limite = 100 } = {}) => {
    return AppDataSource.query(
        `SELECT l.supplier_code, l.name, l.ean13,
                d.issuer_name, d.supplier_id,
                COUNT(*)::int                        AS veces,
                MAX(d.issue_date)                    AS ultima_vez,
                AVG(l.unit_cost_final)::float        AS costo_promedio,
                MAX(l.product_id::text)              AS producto_sugerido,
                MAX(p.name)                          AS producto_sugerido_nombre
           FROM dte_document_lines l
           JOIN dte_documents d ON d.id = l.dte_document_id
           LEFT JOIN products p ON p.id = l.product_id
          WHERE l.status = 'excepcion'
            -- H. Lo histórico no se recibe: sus dudas no son trabajo pendiente.
            AND d.status <> 'historico' AND ${SQL_NO_ES_GASTO}
          GROUP BY l.supplier_code, l.name, l.ean13, d.issuer_name, d.supplier_id
          ORDER BY veces DESC, ultima_vez DESC
          LIMIT ${Number(limite)}`);
};

/** Resumen para la cabecera de la bandeja. */
export const resumenBandeja = async () => {
    // "Por recibir" contaba toda pendiente de mercadería, y una nota de crédito
    // es mercadería: el número prometía trabajo que no existe y ofrecía recibir
    // documentos que no son compras.
    const [r] = await AppDataSource.query(
        // Por recibir: v_facturas_por_recibir (migration_v22), la misma que usa
        // Recibir en Consultas, con este mismo criterio.
        `SELECT (SELECT COUNT(*) FROM v_facturas_por_recibir)::int AS por_recibir,
                COUNT(*) FILTER (WHERE status = 'pendiente' AND NOT ${SQL_NO_ES_GASTO})::int AS gastos,
                COUNT(*) FILTER (WHERE status = 'historico')::int                          AS historicos,
                COUNT(*) FILTER (WHERE status = 'procesado')::int                          AS recibidos,
                COUNT(*) FILTER (WHERE status = 'anulado')::int                            AS anulados,
                COUNT(*) FILTER (WHERE kind = 'servicio')::int                             AS servicios,
                COUNT(*) FILTER (WHERE doc_type = 61)::int                                 AS notas_credito,
                COUNT(*) FILTER (WHERE status = 'pendiente'
                                   AND NOT (doc_type IN (${LISTA_TIPOS})))::int AS no_son_compra,
                COUNT(*) FILTER (WHERE doc_type = 52 AND consolidated_by_id IS NULL)::int  AS guias_sueltas
           FROM dte_documents d`);
    const [e] = await AppDataSource.query(
        `SELECT COUNT(DISTINCT (l.supplier_code, l.name))::int AS en_duda
           FROM dte_document_lines l JOIN dte_documents d ON d.id = l.dte_document_id
          WHERE l.status = 'excepcion' AND d.status <> 'historico' AND ${SQL_NO_ES_GASTO}`);
    return { ...r, ...e };
};

/** Marcar un documento como ignorado (no entra a stock ni a gastos). */
export const ignorarDocumento = async (id, motivo = null) => {
    const r = await AppDataSource.query(
        `UPDATE dte_documents SET status = 'ignorado'
          WHERE id = $1 AND status IN ('pendiente','excepcion') RETURNING id`, [id]);
    const filas = Array.isArray(r) && r.length === 2 && Array.isArray(r[0]) ? r[0] : r;
    if (!filas.length) throw new Error("No se puede ignorar: el documento no está pendiente");
    return { id, motivo };
};
