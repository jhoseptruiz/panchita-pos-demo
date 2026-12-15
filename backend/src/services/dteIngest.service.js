// Persistencia de los DTE parseados.
//
// La ingesta es deliberadamente inocua respecto del catálogo: registra lo que
// llegó y propone qué hacer, pero NO crea productos ni mueve stock. Eso ocurre
// recién al recibir (quick-receive), que es un acto con responsable.
//
// Idempotencia: la unicidad (RUT emisor, tipo, folio) hace que reingerir el
// mismo XML no duplique nada. Hace falta de verdad — las descargas del portal
// se solapan entre sí.
import { AppDataSource } from "../config/dataSource.js";
import { getSetting } from "./config.service.js";
import { construirContexto, proponerVinculo, decidir } from "./dteMatching.service.js";
import { anularPorNotasCredito } from "./anulacion.service.js";
import { clasificarLinea, lineaVaAExcepciones } from "../utils/dteLinea.util.js";
import { costoUnitarioDeLinea, factorDescuentoGlobal } from "../utils/dteImpuesto.util.js";
import { codigosAmbiguosDelLote, repartirVinculosPorNombre } from "./codigosProveedor.service.js";
import { registrarIncidencia } from "./incidencias.service.js";
import { nombreTipo } from "../utils/dteTipo.util.js";
import { aislado } from "../utils/transaccion.util.js";

/** Cuenta filas de un UPDATE/INSERT ... RETURNING, que TypeORM devuelve como [filas, n]. */
const contarFilas = (r) => {
    if (!Array.isArray(r)) return 0;
    if (r.length === 2 && Array.isArray(r[0]) && typeof r[1] === "number") return r[0].length;
    return r.length;
};

/** Proveedores por RUT normalizado. Crea el que no exista. */
const resolverProveedores = async (manager, documentos) => {
    const filas = await manager.query(`SELECT id, rut, name FROM suppliers WHERE rut IS NOT NULL`);
    const porRut = new Map(filas.map((f) => [String(f.rut).replace(/\./g, "").toUpperCase(), f.id]));

    const faltantes = new Map();
    for (const d of documentos) {
        // Un RUT malformado no crea proveedor: su documento lo rechaza motivoInvalido.
        if (d.issuerRut && String(d.issuerRut).length <= 12 && !porRut.has(d.issuerRut)) faltantes.set(d.issuerRut, d.issuerName);
    }
    for (const [rut, nombre] of faltantes) {
        const [nuevo] = await manager.query(
            `INSERT INTO suppliers (name, rut) VALUES ($1, $2) RETURNING id`,
            [String(nombre || `Proveedor ${rut}`).slice(0, 255), rut]
        );
        porRut.set(rut, nuevo.id);
    }
    return { porRut, creados: faltantes.size };
};

/**
 * H. Lo emitido antes de la fecha de corte (la instalación) es histórico: sirve
 * para costos e indicadores, nunca entra a stock. Sin corte, las ~3.400 facturas
 * del corpus aparecían en Recepción "por recibir", y recibir una sumaba stock de
 * hace meses. Corre en cada ingesta: una factura vieja que llega después de
 * instalar (la conciliación recupera hasta 3 meses atrás) también queda histórica.
 */
export const marcarHistoricos = async (manager = AppDataSource) => {
    const [corte] = await manager.query(`SELECT value FROM settings WHERE key = 'dte_fecha_corte'`);
    if (!corte?.value) return 0;
    const r = await manager.query(
        `UPDATE dte_documents SET status = 'historico'
          WHERE status = 'pendiente' AND issue_date < $1::date RETURNING id`, [corte.value]);
    return contarFilas(r);
};

/**
 * Lo mínimo para guardar un documento. Lo que no se prevé acá (un número que no
 * cabe en su columna, una estructura nueva del SII) lo ataja el punto de
 * guardado de cada documento: ése falla solo y los demás entran.
 */
/** Una fecha AAAA-MM-DD que existe (no "2026-02-30"). */
const fechaValida = (f) => /^\d{4}-\d{2}-\d{2}$/.test(String(f ?? "")) &&
    !Number.isNaN(Date.parse(`${f}T00:00:00Z`)) && new Date(`${f}T00:00:00Z`).toISOString().startsWith(f);

const motivoInvalido = (d) => {
    if (!/^\d{1,18}$/.test(String(d.folio ?? ""))) return `el folio "${d.folio}" no es un número`;
    const tipo = Number(d.docType);
    if (!Number.isInteger(tipo) || tipo <= 0 || tipo > 32767) return `el tipo de documento "${d.docType}" no existe`;
    if (!fechaValida(d.issueDate)) return `la fecha "${d.issueDate}" no es válida`;
    if (!d.issuerRut || String(d.issuerRut).length > 12) return `el RUT del emisor "${d.issuerRut}" no es válido`;
    if (!Array.isArray(d.lines)) return "no trae detalle";
    return null;
};

/** Un texto que cabe en su columna (los límites de migration_v10/v11). */
const texto = (v, largo) => (v === null || v === undefined ? null : String(v).slice(0, largo));
/** Un número de verdad, o null. */
const numero = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

/**
 * Ingiere documentos ya parseados.
 * @param {Array} documentos  salida de parseDteXml
 * @returns {Promise<object>} resumen
 */
// G4. guardarXml viene prendido: cada factura guarda su XML original (raw_xml,
// unos 10 MB para todo el historial). Lo que no trae rawXml (el corpus
// exportado, los verificadores) queda sin él, como antes.
export const ingestDocuments = async (documentos, { sourceFile = null, guardarXml = true } = {}) => {
    const resumen = {
        recibidos: documentos.length,
        insertados: 0,
        yaExistian: 0,
        lineas: 0,
        proveedoresCreados: 0,
        porAccion: { vinculado: 0, excepcion: 0, crear: 0 },
        // Lo que vino en las facturas y no es un producto, por clase.
        porClase: {},
        anulaciones: 0,
    };
    if (documentos.length === 0) return resumen;

    await AppDataSource.transaction(async (manager) => {
        const { porRut, creados } = await resolverProveedores(manager, documentos);
        resumen.proveedoresCreados = creados;

        // Códigos que no identifican un producto, contando lo que trae este
        // lote (codigosProveedor.service.js). Para esos, el vínculo se busca
        // por nombre, igual que como lo aprende quickReceive; y si alguno tenía
        // un vínculo por código, se reparte por nombre antes de aparear.
        const ambiguos = await codigosAmbiguosDelLote(manager, documentos.flatMap((d) => (d.lines || [])
            .filter((l) => l.supplierCode && clasificarLinea(l.name, d.issuerRut) === "producto")
            .map((l) => ({ rut: d.issuerRut, cod: String(l.supplierCode), name: l.name }))));
        resumen.vinculosRepartidos = await repartirVinculosPorNombre(manager, ambiguos);

        const productos = await manager.query(
            `SELECT id, name, code, category_id, selling_price, supplier_id
               FROM products WHERE is_active AND cost_source IS DISTINCT FROM 'na'`);
        const vinculos = await manager.query(
            `SELECT supplier_id, supplier_code, product_id, pack_factor FROM supplier_product_codes`);

        // Lo que ya se recibió con cada nombre que trae el lote sin código de
        // barras: si el proveedor cambia el código y no el nombre, sigue siendo
        // ese producto (dteMatching.service.js, capa 1c).
        const sinEan = documentos.flatMap((d) => (d.lines || [])
            .filter((l) => l.supplierCode && !l.ean13 && l.name)
            .map((l) => [d.issuerRut, String(l.name)]));
        const recibidosPorNombre = sinEan.length ? await manager.query(
            `WITH lote AS (SELECT DISTINCT r AS rut, n AS nombre FROM unnest($1::text[], $2::text[]) AS t(r, n))
             SELECT lote.rut, lote.nombre, array_agg(DISTINCT l.product_id::text) AS productos,
                    (array_agg(l.pack_factor ORDER BY d.issue_date DESC))[1] AS pack
               FROM lote
               JOIN dte_documents d ON d.issuer_rut = lote.rut AND d.status = 'procesado'
               JOIN dte_document_lines l ON l.dte_document_id = d.id
                                        AND lower(trim(l.name)) = lower(trim(lote.nombre))
              WHERE l.product_id IS NOT NULL AND l.status IN ('vinculado', 'creado') AND l.line_class = 'producto'
              GROUP BY 1, 2`, [sinEan.map((x) => x[0]), sinEan.map((x) => x[1])]) : [];

        const cajetillas = (await manager.query(
            `SELECT id, code, is_active AS activo FROM products WHERE code ~ '^780[0-9]{5}$'`));

        const ctx = construirContexto({
            cajetillas,
            productos: productos.map((p) => ({
                ...p, sellingPrice: p.selling_price, supplierId: p.supplier_id, categoryId: p.category_id,
            })),
            vinculosConocidos: vinculos.map((v) => ({
                supplierId: v.supplier_id, supplierCode: v.supplier_code,
                productId: v.product_id, packFactor: v.pack_factor,
            })),
            recibidosPorNombre,
            taxRate: getSetting("tax_rate"),
        });

        // Recurrencia dentro del lote: alimenta la Capa 0 de la decisión.
        const recurrencia = new Map();
        for (const d of documentos) {
            for (const l of d.lines || []) {
                const k = `${d.issuerRut}|${l.supplierCode || l.name}`;
                recurrencia.set(k, (recurrencia.get(k) || 0) + 1);
            }
        }

        // Un documento, con sus líneas. Devuelve lo que sumó, o null si ya estaba.
        const guardar = async (d) => {
            const supplierId = porRut.get(d.issuerRut) || null;
            const suma = { lineas: 0, porAccion: { vinculado: 0, excepcion: 0, crear: 0 }, porClase: {} };

            const [fila] = await manager.query(
                `INSERT INTO dte_documents (
                     doc_type, folio, issuer_rut, issuer_name, supplier_id, issue_date,
                     exempt_amount, net_amount, tax_amount, other_tax_amount, total_amount,
                     kind, status, ref_doc_type, ref_folio, ref_code, source_file, raw_xml)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'pendiente',$13,$14,$15,$16,$17)
                 ON CONFLICT (issuer_rut, doc_type, folio) DO NOTHING
                 RETURNING id`,
                [d.docType, d.folio, d.issuerRut, texto(d.issuerName, 255), supplierId, d.issueDate,
                 numero(d.exemptAmount), numero(d.netAmount), numero(d.taxAmount), numero(d.otherTaxAmount),
                 numero(d.totalAmount), texto(d.kind, 12) || "mercaderia",
                 numero(d.refDocType), /^\d{1,18}$/.test(String(d.refFolio ?? "")) ? d.refFolio : null,
                 numero(d.refCode), texto(sourceFile, 255), guardarXml ? d.rawXml ?? null : null]
            );

            if (!fila) {
                // Ya estaba: si había llegado sin su XML (antes de G4), se le completa.
                if (guardarXml && d.rawXml) {
                    await manager.query(
                        `UPDATE dte_documents SET raw_xml = $4
                          WHERE issuer_rut = $1 AND doc_type = $2 AND folio = $3 AND raw_xml IS NULL`,
                        [d.issuerRut, d.docType, d.folio, d.rawXml]);
                }
                return null;
            }

            // Un descuento de cabecera rebaja el costo de cada línea (dteImpuesto.util.js).
            const factor = factorDescuentoGlobal(d);

            for (const [i, l] of d.lines.entries()) {
                // El costo se recalcula de los montos: el corpus trae el de antes,
                // con el IVA de margen o anticipado sumado (dteImpuesto.util.js).
                l.unitCostFinal = costoUnitarioDeLinea(l) ?? l.unitCostFinal;
                if (l.unitCostFinal != null && factor !== 1) l.unitCostFinal *= factor;

                // Qué es la línea se decide antes que a qué producto se parece.
                // Un flete no tiene con qué aparearse, y el apareo por nombre
                // le encontraría uno igual: "FLETE DE MERCADERIAS" contra el
                // producto "Flete de Mercaderias" que una recepción anterior
                // creó, cerrando el círculo sobre su propia basura.
                const clase = clasificarLinea(l.name, d.issuerRut);
                const esProducto = clase === "producto";

                const k = `${d.issuerRut}|${l.supplierCode || l.name}`;
                const sinCodigo = l.supplierCode && ambiguos.has(`${d.issuerRut}|${l.supplierCode}`);
                const prop = esProducto
                    ? proponerVinculo(sinCodigo ? { ...l, supplierCode: null } : l, supplierId, ctx, { rut: d.issuerRut })
                    : { method: null };
                const accion = esProducto ? decidir(prop, recurrencia.get(k) || 1) : null;
                if (esProducto) suma.porAccion[accion]++;
                else suma.porClase[clase] = (suma.porClase[clase] || 0) + 1;

                // Una línea que no es producto no tiene estado de apareo. La
                // excepción es `sin_nombre`: ahí sí llegó mercadería y alguien
                // tiene que decir cuál, así que va a la cola de excepciones.
                const estado = esProducto
                    ? (accion === "vinculado" ? "vinculado" : accion === "excepcion" ? "excepcion" : "pendiente")
                    : (lineaVaAExcepciones(clase) ? "excepcion" : "pendiente");

                const pack = prop.packFactor || 1;
                await manager.query(
                    `INSERT INTO dte_document_lines (
                         dte_document_id, line_no, supplier_code, code_type, ean13, name,
                         description, quantity, unit, unit_price, discount_amount, line_amount,
                         other_tax_code, other_tax_rate, other_tax_amount, suggested_price,
                         pack_factor, unit_cost_final, product_id, match_method, status, line_class)
                     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)
                     ON CONFLICT (dte_document_id, line_no) DO NOTHING`,
                    [fila.id, Number.isInteger(Number(l.lineNo)) && Number(l.lineNo) > 0 && Number(l.lineNo) < 32768 ? Number(l.lineNo) : i + 1,
                     texto(l.supplierCode, 100), texto(l.codeType, 20), /^\d{13}$/.test(String(l.ean13 ?? "")) ? l.ean13 : null,
                     texto(l.name, 255) ?? "", l.description ?? null, numero(l.quantity) ?? 0, texto(l.unit, 20),
                     numero(l.unitPrice) ?? 0, numero(l.discountAmount), numero(l.lineAmount),
                     numero(l.otherTaxCode), numero(l.otherTaxRate), numero(l.otherTaxAmount), numero(l.suggestedPrice),
                     pack, numero(l.unitCostFinal) != null ? l.unitCostFinal / pack : null,
                     esProducto && accion !== "crear" ? prop.productId : null,
                     prop.method,
                     estado, clase]
                );
                suma.lineas++;
            }
            return suma;
        };

        const fallidos = [];
        const nuevos = [];
        for (const d of documentos) {
            const motivo = motivoInvalido(d);
            const r = motivo ? { ok: false, error: new Error(motivo) } : await aislado(manager, () => guardar(d));
            if (!r.ok) { fallidos.push({ d, motivo: r.error.message }); continue; }
            if (!r.valor) { resumen.yaExistian++; continue; }
            nuevos.push(d);
            resumen.insertados++;
            resumen.lineas += r.valor.lineas;
            for (const [a, n] of Object.entries(r.valor.porAccion)) resumen.porAccion[a] += n;
            for (const [c, n] of Object.entries(r.valor.porClase)) resumen.porClase[c] = (resumen.porClase[c] || 0) + n;
        }
        // Sólo se le avisa al admin de lo que es de después de instalar (H): lo
        // de antes es histórico. Al instalar, el corpus entra antes de fijar el
        // corte, así que importarlo no deja dos años de avisos viejos.
        const [corte] = await manager.query(`SELECT value FROM settings WHERE key = 'dte_fecha_corte'`);
        const deAhora = (d) => !!corte?.value &&
            (!fechaValida(d.issueDate) || d.issueDate >= String(corte.value).slice(0, 10));

        // Un documento que no se pudo guardar no detiene a los demás: queda a la
        // vista del admin y se vuelve a intentar en la próxima descarga.
        resumen.fallidos = fallidos.map(({ d, motivo }) => ({ rut: d.issuerRut, tipo: d.docType, folio: d.folio, motivo }));
        for (const { d, motivo } of fallidos.filter(({ d }) => deAhora(d))) {
            await registrarIncidencia(manager, {
                tipo: "documento_error",
                clave: `${d.issuerRut}|${d.docType}|${d.folio}`,
                detalle: `No se pudo guardar ${nombreTipo(d.docType).toLowerCase()} ${d.folio ?? "sin folio"} de ` +
                         `${d.issuerName || d.issuerRut || "un emisor sin RUT"} (${d.issueDate ?? "sin fecha"}): ${motivo}. ` +
                         `Las demás entraron; ésta se vuelve a intentar en la próxima descarga.`,
                datos: { rut: d.issuerRut, tipo: d.docType, folio: d.folio, fecha: d.issueDate, motivo },
            });
        }

        // Notas de crédito: CodRef = 1 anula el documento referenciado. El enlace
        // viene explícito en el XML, así que la reversa no necesita intervención.
        // Sin esto, la NC de BAT de $348.835 dejaba una compra fantasma.
        //
        // Si la factura ya estaba recibida, marcarla anulada no alcanza: hay que
        // devolver el stock que metió. Eso vive en anulacion.service.js.
        // Una nota de crédito que no anula la factura entera es una devolución o
        // una corrección de precio, y no dice cuál: no se aplica sola, pero
        // tampoco pasa en silencio (~2 al mes: CCU, Coca-Cola, Soprole).
        for (const d of nuevos.filter((x) => Number(x.docType) === 61 && Number(x.refCode) !== 1 && deAhora(x))) {
            const lineas = (d.lines || []).filter((l) => Number(l.quantity) > 0).slice(0, 4)
                .map((l) => `${Number(l.quantity).toLocaleString("es-CL")} × ${String(l.name).trim()}`).join(", ");
            await registrarIncidencia(manager, {
                tipo: "nota_credito", clave: `${d.issuerRut}|61|${d.folio}`,
                detalle: `Nota de crédito ${d.folio} de ${d.issuerName || d.issuerRut} por ` +
                         `$${Math.round(Number(d.totalAmount) || 0).toLocaleString("es-CL")}` +
                         (d.refFolio ? ` sobre la ${nombreTipo(d.refDocType).toLowerCase()} ${d.refFolio}` : "") +
                         (lineas ? `: ${lineas}` : "") +
                         `. Si fue una devolución, el stock de esos productos no se descontó solo.`,
                datos: { rut: d.issuerRut, folio: d.folio, ref: d.refFolio, total: d.totalAmount },
            });
        }

        const anulacion = await aislado(manager, () => anularPorNotasCredito(manager));
        if (anulacion.ok) {
            resumen.anulaciones = anulacion.valor.anuladas;
            resumen.anulacion = anulacion.valor;
        } else {
            await registrarIncidencia(manager, {
                tipo: "corrida_error", clave: `notas-credito|${new Date().toISOString().slice(0, 10)}`,
                detalle: `No se pudieron aplicar las notas de crédito de hoy: ${anulacion.error.message}. Se vuelve a intentar en la próxima descarga.`,
            });
        }

        const historicos = await aislado(manager, () => marcarHistoricos(manager));
        resumen.historicos = historicos.ok ? historicos.valor : 0;
    });

    return resumen;
};

/** Dos montos son el mismo si difieren en menos de esto (los proveedores redondean). */
const MISMO_MONTO = 0.01;
/** La factura del mes contra la suma de sus guías: alguna se devuelve o se corrige. */
const MISMA_SUMA = 0.05;
const parecidos = (a, b, tol) => Math.abs(Number(a) - Number(b)) <= Math.max(10, tol * Math.abs(Number(b)));

/**
 * Guías de despacho consolidadas por una factura del mismo proveedor.
 *
 * Sin esto se cuenta el stock dos veces: Pezo entrega pan casi a diario con
 * guía y factura una vez al mes. Pero enlazar no es gratis: la factura que
 * consolida sólo valoriza (quickReceive), así que una factura enlazada por
 * error no suma su mercadería. Antes bastaba la ventana de fechas, y con eso
 * una factura de BAT por $370.807 quedaba "consolidando" una guía de $35.950, y
 * tres de Don Jere, que factura casi todo aparte, guías de otros montos. Ahora
 * se enlaza sólo con evidencia, en este orden:
 *
 *   1. la factura cita la guía (Referencia tipo 52 con su folio);
 *   2. una sola guía con el mismo total (Porvenir, ASF: guía y factura el mismo día);
 *   3. todas las guías sueltas desde la factura anterior suman el total (Pezo:
 *      17 de 24 meses calzan al peso, y el resto con menos de un 5%).
 *
 * Si nada calza, no se enlaza: la factura entra con su mercadería, que es el
 * error barato (la guía ya recibida se ve, una factura sin stock no).
 */
export const enlazarGuiasConsolidadas = async (diasVentana = 45) => {
    let enlazadas = 0;
    const enlazar = async (facturaId, guias) => {
        const r = await AppDataSource.query(
            `UPDATE dte_documents SET consolidated_by_id = $1
              WHERE id = ANY($2::uuid[]) AND consolidated_by_id IS NULL RETURNING id`, [facturaId, guias]);
        enlazadas += contarFilas(r);
    };

    // 1. La factura cita la guía.
    const citadas = await AppDataSource.query(
        `SELECT f.id AS factura, array_agg(g.id) AS guias
           FROM dte_documents f
           JOIN dte_documents g ON g.issuer_rut = f.issuer_rut AND g.doc_type = 52
                               AND g.folio = f.ref_folio AND g.consolidated_by_id IS NULL
          WHERE f.doc_type IN (33, 34) AND f.ref_doc_type = 52
          GROUP BY f.id`);
    for (const c of citadas) await enlazar(c.factura, c.guias);

    // 2 y 3. Facturas que todavía no consolidan nada, de proveedores con guías sueltas.
    const facturas = await AppDataSource.query(
        `SELECT f.id, f.issuer_rut, f.issue_date, f.total_amount,
                (SELECT MAX(a.issue_date) FROM dte_documents a
                  WHERE a.issuer_rut = f.issuer_rut AND a.doc_type IN (33, 34)
                    AND a.issue_date < f.issue_date) AS anterior
           FROM dte_documents f
          WHERE f.doc_type IN (33, 34) AND f.status <> 'anulado'
            AND NOT EXISTS (SELECT 1 FROM dte_documents c WHERE c.consolidated_by_id = f.id)
            AND EXISTS (SELECT 1 FROM dte_documents g
                         WHERE g.doc_type = 52 AND g.consolidated_by_id IS NULL AND g.status <> 'anulado'
                           AND g.issuer_rut = f.issuer_rut
                           AND g.issue_date BETWEEN f.issue_date - ($1 || ' days')::interval AND f.issue_date)
          ORDER BY f.issue_date, f.folio`, [diasVentana]);
    for (const f of facturas) {
        const guias = await AppDataSource.query(
            `SELECT id, issue_date, total_amount FROM dte_documents
              WHERE doc_type = 52 AND consolidated_by_id IS NULL AND status <> 'anulado'
                AND issuer_rut = $1
                AND issue_date BETWEEN $2::date - ($3 || ' days')::interval AND $2::date`,
            [f.issuer_rut, f.issue_date, diasVentana]);
        const iguales = guias.filter((g) => parecidos(g.total_amount, f.total_amount, MISMO_MONTO));
        if (iguales.length === 1) { await enlazar(f.id, [iguales[0].id]); continue; }
        if (iguales.length > 1) continue;   // ¿cuál de las dos? No se adivina.

        const delPeriodo = guias.filter((g) => !f.anterior || new Date(g.issue_date) > new Date(f.anterior));
        const suma = delPeriodo.reduce((s, g) => s + Number(g.total_amount || 0), 0);
        if (delPeriodo.length >= 2 && parecidos(suma, f.total_amount, MISMA_SUMA)) {
            await enlazar(f.id, delPeriodo.map((g) => g.id));
        }
    }
    return enlazadas;
};
