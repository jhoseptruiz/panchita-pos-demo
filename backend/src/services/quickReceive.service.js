// Recepción rápida: recibir y valorizar una factura en UNA transacción.
//
// El flujo formal de compras (crear orden → recibir → valorizar) son tres
// toques en tres momentos distintos para un solo evento real: el proveedor
// llega con la mercadería y la factura juntas. Ese paso final —el que mete el
// costo real— quedaba pateado y no llegaba nunca: en toda la historia del
// sistema hay UNA orden registrada contra ~170 facturas al mes en el SII.
//
// Acá el humano confirma; no digita.
import { AppDataSource } from "../config/dataSource.js";
import { registerMovement } from "./stockMovement.service.js";
import { getSetting } from "./config.service.js";
import { recostearPorInsumo } from "./recipeCost.service.js";
import { entraAStock, motivoNoEntraAStock, nombreTipo } from "../utils/dteTipo.util.js";
import { aislado } from "../utils/transaccion.util.js";
import { registrarIncidencia } from "./incidencias.service.js";
import { lineaEntraAStock } from "../utils/dteLinea.util.js";
import { claveDeVinculo } from "../utils/dteVinculo.util.js";
import { nombreDeFactura } from "../utils/nombre.util.js";
import { codigosAmbiguosDelLote } from "./codigosProveedor.service.js";
import { pedidoQueCubre, sumarAlPedido, actualizarPedido, productosDelPedido } from "./pedidoFactura.service.js";

const contarFilas = (r) => {
    if (!Array.isArray(r)) return 0;
    if (r.length === 2 && Array.isArray(r[0]) && typeof r[1] === "number") return r[0].length;
    return r.length;
};

/** Pr: el precio se mueve sólo si el costo se movió más que esto desde que se fijó. */
export const UMBRAL_CAMBIO_COSTO = 0.05;

/** Pr: un alza de más que esto no se cree con una sola factura. */
export const ALZA_SOSPECHOSA = 0.5;

/** Pr: el precio nunca se mueve solo más allá de esto (el doble o la mitad). */
export const TOPE_AUTOMATICO = 2;

/**
 * Un costo así de distinto al de la factura anterior ya no es una variación:
 * es otra cosa (un pack que cambió, un código que el proveedor reusó, una
 * confirmación equivocada). La verdura de Don Jere llega a duplicarse de una
 * semana a otra; nada que sea el mismo producto en el mismo pack se mueve 2,5
 * veces.
 */
export const COSTO_FUERA_DE_LO_NORMAL = 2.5;

const plata = (v) => `$${Math.round(Number(v) || 0).toLocaleString("es-CL")}`;

/**
 * Por qué el costo de esta línea no se parece al del producto, o null si se
 * parece. Contra la factura anterior; si no hay, contra el precio de venta.
 */
export const costoFueraDeLoNormal = ({ costoUnitario, costoAnterior, precioActual, tasaIva = 19 }) => {
    if (!(costoUnitario > 0)) return null;
    if (costoAnterior > 0) {
        const veces = costoUnitario / costoAnterior;
        if (veces >= COSTO_FUERA_DE_LO_NORMAL)
            return `cuesta ${plata(costoUnitario)} por unidad, ${veces.toFixed(1).replace(".", ",")} veces lo de la factura anterior (${plata(costoAnterior)})`;
        if (veces <= 1 / COSTO_FUERA_DE_LO_NORMAL)
            return `cuesta ${plata(costoUnitario)} por unidad, un ${Math.round(veces * 100)}% de lo de la factura anterior (${plata(costoAnterior)})`;
        return null;
    }
    if (precioActual > 0) {
        if (costoUnitario > precioActual * 1.5)
            return `cuesta ${plata(costoUnitario)} por unidad y se vende a ${plata(precioActual)}`;
        if (costoUnitario * (1 + tasaIva / 100) < precioActual / 10)
            return `cuesta ${plata(costoUnitario)} por unidad y se vende a ${plata(precioActual)}, diez veces más`;
    }
    return null;
};

/**
 * El precio nuevo cuando cambia el costo (Pr), con el costo de referencia que
 * queda; o null si no cambia.
 *
 * En proporción al costo con que se fijó el precio, no con una fórmula: la
 * proporción respeta la unidad y el margen que eligieron las cajeras al
 * etiquetar. Recalcular costo × margen repetía el error de las gomitas: la
 * misma "pote x 30" sale a $392 la gomita en un proveedor y a $5.880 el pote
 * en otro, y ninguna regla las separa. Redondeado a $10 hacia arriba: con el
 * redondeo del efectivo, un precio de $1.237 no se puede cobrar justo.
 *
 * Las facturas cambian por más que el costo: el 11% de las veces el costo de un
 * mismo producto se mueve más de un 5% entre una factura y la siguiente, y no
 * siempre porque subió o bajó de verdad. CCU descuenta el Rockstar una semana
 * (-35%) y a la otra no (+89%); la verdura de Don Jere va y viene con la feria.
 * Por eso (diseño aprobado el 24/10):
 *
 *   alza    se sigue con esta factura, porque protege el margen. Salvo una de
 *           más del 50% —la produce igual un pack o un producto equivocado que
 *           una inflación—, que se cree recién cuando la anterior también la traía.
 *   baja    no con la primera factura más barata (una oferta, un descuento de
 *           una vez) sino cuando la anterior también lo fue, y entonces a mitad
 *           de camino: si la baja dura, sigue bajando de a poco; si era una
 *           oferta, el producto no queda vendiéndose a pérdida.
 *
 * @param costoAnterior  el de la factura anterior de este producto, si lo hay
 */
export const precioSegunCosto = ({ precio, costoRef, costoNuevo, costoAnterior = null }) => {
    if (!(precio > 0) || !(costoRef > 0) || !(costoNuevo > 0)) return null;
    const proporcion = costoNuevo / costoRef;
    if (Math.abs(proporcion - 1) <= UMBRAL_CAMBIO_COSTO) return null;
    // Que el costo se haya duplicado (o caído a la mitad) desde que se fijó el
    // precio lo decide una persona: con un pack equivocado, seguirlo dejaría
    // el producto a doce veces su precio.
    if (proporcion > TOPE_AUTOMATICO || proporcion < 1 / TOPE_AUTOMATICO) {
        return { revisar: `el costo es ${proporcion.toFixed(1).replace(".", ",")} veces el de cuando se fijó el precio` };
    }
    const anterior = costoAnterior > 0 ? costoAnterior / costoRef : null;

    let ref;
    if (proporcion > 1) {
        if (proporcion > 1 + ALZA_SOSPECHOSA && !(anterior > 1 + ALZA_SOSPECHOSA)) return null;
        ref = costoNuevo;
    } else {
        if (!(anterior !== null && anterior < 1 - UMBRAL_CAMBIO_COSTO)) return null;
        ref = (costoRef + Math.max(costoNuevo, costoAnterior)) / 2;
    }
    const nuevo = Math.ceil((precio * ref / costoRef) / 10) * 10;
    return nuevo === precio ? null : { precio: nuevo, costoRef: ref };
};

/**
 * El precio sugerido de la línea (PrcRef), si es un precio de venta. Fabrica
 * de Bandejas y Espol mandan en PrcRef el mismo precio unitario de la factura:
 * tomado como sugerido, el producto quedaba a la venta a su costo. Y uno a más
 * de un 50% del precio de hoy delata un producto o un pack equivocado (en las
 * facturas medidas, ninguno vinculado con certeza se aleja tanto).
 */
export const sugeridoQueSirve = ({ sugerido, costoUnitario, precioActual, tasaIva = 19 }) => {
    const s = Number(sugerido);
    if (!(s > 0)) return null;
    if (costoUnitario > 0 && s < costoUnitario * (1 + tasaIva / 100) * 1.02) return null;
    if (precioActual > 0 && (s / precioActual > 1 + ALZA_SOSPECHOSA || s / precioActual < 1 / (1 + ALZA_SOSPECHOSA))) return null;
    return s;
};

/**
 * Recibe un DTE completo: crea la orden (o cubre el pedido abierto a ese
 * proveedor, D4), entra el stock, fija el costo real y mueve el precio de
 * venta en proporción al costo.
 *
 * Lo que nace de factura nace PENDIENTE (V0): con nombre, costo y stock, pero
 * sin precio y fuera de la caja, hasta que la caja lo aprenda. Antes nacía
 * activo con costo × margen, y con el escáner se habría vendido a ese precio.
 *
 * @param {string} dteDocumentId
 * @param {object} opciones
 *   userId       quién confirma
 *   overrides    { [lineId]: { productId, quantityReceived, unitCost, name, code } }
 *                code: el código de barras que escaneó la cajera para un
 *                producto nuevo (Recibir en Consultas); manda sobre el EAN de
 *                la factura, que muchas veces no viene.
 *   crearFaltantes  si true, da de alta los productos que no existen
 */
export const quickReceiveFromDte = async (dteDocumentId, opciones = {}) => {
    const { userId = null, overrides = {}, crearFaltantes = true } = opciones;
    const resumen = {
        purchaseOrderId: null, lineas: 0, productosCreados: 0,
        stockMovido: 0, costosActualizados: 0, preciosActualizados: 0,
        vinculosAprendidos: 0, omitidasPorGuia: 0, marcadosPendientes: 0,
        elaboradosRecosteados: 0,
        // Líneas que venían en el DTE y no son mercadería (flete, ajuste) o
        // cuyo nombre no identifica nada. Ni producto ni stock.
        noProducto: {}, montoNoProducto: 0,
    };

    await AppDataSource.transaction(async (manager) => {
        const [doc] = await manager.query(
            `SELECT * FROM dte_documents WHERE id = $1 FOR UPDATE`, [dteDocumentId]);
        if (!doc) throw new Error("Documento no encontrado");
        if (doc.status === "procesado") throw new Error("Este documento ya fue recibido");
        if (doc.status === "anulado") throw new Error("Este documento fue anulado por una nota de crédito");
        if (doc.status === "historico") throw new Error("Es de antes de la instalación: sirve para costos, no entra a stock");
        if (doc.kind === "servicio") throw new Error("Es un servicio (luz, gas): va a gastos, no a stock");
        // El tipo manda por sobre todo lo demás: una nota de crédito pendiente
        // y de mercadería pasaba los tres filtros de arriba y sumaba stock.
        if (!entraAStock(doc.doc_type)) throw new Error(motivoNoEntraAStock(doc.doc_type));

        // Una guía cuya factura ya se recibió entró con esa factura: recibirla
        // ahora contaría la mercadería dos veces.
        if (doc.doc_type === 52 && doc.consolidated_by_id) {
            const [f] = await manager.query(
                `SELECT folio FROM dte_documents WHERE id = $1 AND status = 'procesado'`, [doc.consolidated_by_id]);
            if (f) throw new Error(`Esta guía ya entró con la factura ${f.folio}`);
        }

        // B1. Un proveedor de gasto (almuerzo del personal, obras, equipos) no
        // trae mercadería: va a gastos. Uno de insumos trae lo que usa la
        // producción, que no se vende en la caja.
        const [proveedor] = doc.supplier_id
            ? await manager.query(`SELECT tipo_compra FROM suppliers WHERE id = $1`, [doc.supplier_id])
            : [];
        if (proveedor?.tipo_compra === "gasto") throw new Error("Es un gasto del local: va a gastos, no a stock");
        // G2. Un proveedor nuevo sin clasificar: la dueña dice primero qué es (Consultas, Administrar).
        if (doc.supplier_id && !proveedor?.tipo_compra) {
            const [nuevo] = await manager.query(`SELECT proveedor_por_clasificar($1) AS si`, [doc.supplier_id]);
            if (nuevo?.si) throw new Error("Es un proveedor nuevo: la dueña tiene que decir qué es antes de recibirlo (Consultas, Administrar)");
        }
        const tipoProducto = proveedor?.tipo_compra === "insumo" ? "raw_material" : "reventa";

        const lineas = await manager.query(
            `SELECT * FROM dte_document_lines WHERE dte_document_id = $1 ORDER BY line_no`, [dteDocumentId]);
        if (lineas.length === 0) throw new Error("El documento no tiene líneas");

        // Si esta factura consolida guías ya recibidas, el stock YA entró con
        // ellas. Sumarlo de nuevo lo duplicaría: acá sólo se valoriza.
        const [{ n: guiasPrevias }] = await manager.query(
            `SELECT COUNT(*)::int n FROM dte_documents
              WHERE consolidated_by_id = $1 AND status = 'procesado'`, [dteDocumentId]);
        const soloValorizar = Number(guiasPrevias) > 0;

        // D4. Si hay un pedido abierto a este proveedor que la factura cubre,
        // lo que llega se suma a ese pedido en vez de abrir una orden nueva.
        // Si ese pedido ya se recibió a mano, el stock de lo pedido ya entró:
        // de eso sólo se valoriza (lo que no estaba pedido, entra).
        // D7. Lo que quien recibe confirmó como del pedido también cuenta.
        const pedido = await pedidoQueCubre(manager, doc, lineas.map((l) => overrides[l.id]?.productId
            ? { ...l, product_id: overrides[l.id].productId, match_method: "codigo" } : l));
        const yaRecibidos = pedido?.status === "recibido"
            ? await productosDelPedido(manager, pedido.id) : new Set();
        if (pedido) resumen.pedido = { id: pedido.id, comunes: pedido.comunes, pedidos: pedido.pedidos };

        const [orden] = pedido ? [{ id: pedido.id }] : await manager.query(
            // El enlace con el DTE va del otro lado, en
            // dte_documents.purchase_order_id: un pedido recibe varios
            // documentos (Pezo entrega con guía y factura a fin de mes), así
            // que guardarlo acá obligaba a elegir cuál es LA factura del
            // pedido. La columna se fue en migration_v14.
            `INSERT INTO purchase_orders (supplier_id, order_date, status, total_cost, actual_cost,
                                          created_by, source, is_valued, notes)
             VALUES ($1, $2, 'valorizado', $3, $3, $4, 'dte', true, $5)
             RETURNING id`,
            [doc.supplier_id, doc.issue_date, doc.total_amount, userId,
             soloValorizar ? `Valoriza ${guiasPrevias} guía(s) ya recibida(s)` : null]
        );
        resumen.purchaseOrderId = orden.id;
        if (soloValorizar) resumen.omitidasPorGuia = Number(guiasPrevias);

        const tasaIva = getSetting("tax_rate");
        const productosTocados = new Set();

        // Hay proveedores que reciclan el código o mandan un encabezado de
        // plantilla en su lugar: Collico manda el literal "Valor Codigo" para
        // cuatro productos distintos, y Don Jere reusa el 270 para manzanas y
        // plátanos. Aprender el vínculo contra uno de esos engancharía todos
        // sus productos al mismo, en silencio y para siempre. Para esos se
        // aprende por nombre, igual que para el 11% que factura sin código.
        const noIdentifican = await codigosAmbiguosDelLote(manager, lineas
            .filter((l) => l.supplier_code && l.line_class === "producto")
            .map((l) => ({ rut: doc.issuer_rut, cod: l.supplier_code, name: l.name })));

        // Una línea, con todo lo que mueve: producto, pedido, stock, costo,
        // precio y vínculo.
        const recibirLinea = async (l, ov) => {
            // Rec1. Qué producto es, lo decide solo, y sólo con lo seguro: el
            // vínculo ya aprendido del proveedor o el EAN. La propuesta por
            // parecido de nombre NO cuenta, aunque haya quedado "vinculada": un
            // clic la daba por segura, le sumaba stock al producto propuesto y
            // la guardaba para siempre. Así las 9 Coca-Colas quedaban pegadas a
            // la lata de 350. En la duda, nace pendiente; si era un producto que
            // ya existía, queda una fusión propuesta para el admin.
            const codigoSirve = l.supplier_code &&
                !noIdentifican.has(`${doc.issuer_rut}|${l.supplier_code}`);
            const claveVinculo = claveDeVinculo({
                supplierCode: codigoSirve ? l.supplier_code : null,
                name: l.name,
            });
            let confirmado = l.product_id && (l.match_method === "codigo" || l.match_method === "ean")
                ? l.product_id : null;
            let packLinea = Number(l.pack_factor) || 1;
            // Lo aprendido después de ingerir esta factura también vale: dos
            // facturas del mismo día con un producto nuevo se ingieren juntas,
            // y al recibir la segunda el vínculo ya existe gracias a la primera.
            // Sin esto, la segunda creaba otro pendiente igual.
            if (!confirmado && !ov.productId && claveVinculo && doc.supplier_id) {
                const [v] = await manager.query(
                    `SELECT product_id, pack_factor FROM supplier_product_codes
                      WHERE supplier_id = $1 AND supplier_code = $2`, [doc.supplier_id, claveVinculo]);
                if (v) { confirmado = v.product_id; packLinea = Number(v.pack_factor) || 1; }
            }
            let productId = ov.productId ?? confirmado;
            const pack = Number(ov.packFactor ?? packLinea) || 1;
            // unit_cost_final viene dividido por el pack de la línea: con otro
            // pack (D7, confirmado al recibir, o el del vínculo) se recalcula
            // desde el de la factura.
            const costoUnitario = Number(ov.unitCost ?? (pack !== (Number(l.pack_factor) || 1)
                ? Number(l.unit_cost_final ?? 0) * (Number(l.pack_factor) || 1) / pack
                : l.unit_cost_final) ?? 0);
            // Rec2. Lo que la cajera confirmó que llegó, nunca más que lo facturado.
            const facturado = Number(l.quantity ?? 0);
            // Una línea con cantidad 0 o negativa (Consorcio manda "1 CJ VIENESA"
            // en 0 como glosa) no trae nada que contar, y como ítem de la orden
            // rompía la restricción cantidad > 0: no se podía recibir la factura.
            if (!(facturado > 0)) {
                resumen.noProducto.sin_cantidad = (resumen.noProducto.sin_cantidad || 0) + 1;
                return;
            }
            const cantidad = Math.min(facturado, Math.max(0, Number(ov.quantityReceived ?? facturado)));

            // Alta al vuelo: preguntar por cada producto nuevo no es viable
            // (los proveedores grandes rotan ~85-100 SKU por mes).
            if (!productId && crearFaltantes) {
                // Antes de crear: ¿ese código ya existe en el catálogo?
                // El índice de apareo sólo mira productos activos, pero la
                // unicidad de products.code abarca todos. Un producto dado de
                // baja que el proveedor vuelve a facturar se reutiliza, no se
                // duplica ni se falla. Pero NO se reactiva: queda pendiente, y
                // vuelve a la caja cuando la cajera lo confirme y le ponga precio.
                const codigoNuevo = String(ov.code ?? "").trim() || l.ean13 || null;
                if (codigoNuevo) {
                    const [existente] = await manager.query(
                        `SELECT id, is_active, pendiente FROM products WHERE code = $1`, [codigoNuevo]);
                    if (existente) {
                        productId = existente.id;
                        // Rec3: el nombre que corrigió la cajera, sólo si nació
                        // de factura y sigue pendiente. El catálogo no se toca.
                        if (String(ov.name ?? "").trim()) {
                            await manager.query(
                                `UPDATE products SET name = $2 WHERE id = $1 AND pendiente AND origen = 'dte'`,
                                [productId, String(ov.name).trim()]);
                        }
                        if (!existente.is_active && !existente.pendiente) {
                            await manager.query(
                                `UPDATE products SET pendiente = true WHERE id = $1`, [productId]);
                            resumen.marcadosPendientes++;
                        }
                    }
                }

                if (!productId) {
                    const [nuevo] = await manager.query(
                        // origen 'dte': deja constancia de que este producto no lo
                        // cargo una persona. Sin eso, la herramienta de fusion
                        // propone unir una factura con un producto que creo otra
                        // factura, y el clon con nombre identico le gana al
                        // producto del local que se llama distinto.
                        //
                        // Pendiente, precio 0 y safety_stock 0: no aparece en la
                        // caja ni en "bajo stock" hasta que la caja lo aprenda.
                        `INSERT INTO products (name, code, category, cost_price, cost_source,
                                               selling_price, stock, safety_stock, supplier_id,
                                               is_active, pendiente, origen, product_type)
                         VALUES ($1, $2, 'Otros', $3, 'factura', 0, 0, 0, $4, false, true, 'dte', $5)
                         RETURNING id`,
                        [String(ov.name ?? "").trim() || nombreDeFactura(l) || l.name,
                         codigoNuevo, costoUnitario > 0 ? costoUnitario : null,
                         doc.supplier_id, tipoProducto]
                    );
                    productId = nuevo.id;
                    resumen.productosCreados++;
                }
            }
            if (!productId) return;

            // Un producto dado de baja que el proveedor vuelve a mandar vuelve a
            // la caja como pendiente: con su stock, y la cajera lo confirma al
            // venderlo («¿Es…?»), igual que uno nuevo.
            const reactivado = await manager.query(
                `UPDATE products SET pendiente = true WHERE id = $1 AND NOT is_active AND NOT pendiente RETURNING id`,
                [productId]);
            if (contarFilas(reactivado)) resumen.marcadosPendientes++;

            const unidades = cantidad * pack;
            const sinStock = soloValorizar || yaRecibidos.has(String(productId));

            if (pedido) {
                // D2. Lo recibido se acumula en la línea del pedido: lo que
                // falta sigue "en camino" hasta que llegue otra factura.
                const donde = await sumarAlPedido(manager, {
                    pedidoId: orden.id, productId, unidades: sinStock ? 0 : unidades,
                    facturadas: facturado * pack, costoUnitario, pack,
                });
                if (donde === "extra") resumen.extrasAlPedido = (resumen.extrasAlPedido || 0) + 1;
            } else {
                await manager.query(
                    `INSERT INTO purchase_order_items (purchase_order_id, product_id, quantity_ordered,
                                                       quantity_received, cost_price_at_purchase,
                                                       pack_factor, cost_unit_final)
                     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
                    // Pedido = lo facturado; recibido = lo que llegó. La diferencia es
                    // lo que se le reclama al proveedor, no algo "en camino": las
                    // órdenes de factura no cuentan como pendientes (pendiente.service.js).
                    [orden.id, productId, facturado * pack, soloValorizar ? 0 : unidades,
                     costoUnitario, pack, costoUnitario]
                );
            }
            if (cantidad < facturado) {
                await manager.query(
                    `UPDATE dte_document_lines SET quantity_received = $2 WHERE id = $1`, [l.id, cantidad]);
                resumen.faltantes = (resumen.faltantes || 0) + 1;
            }
            resumen.lineas++;

            if (!sinStock && unidades > 0) {
                await manager.query(
                    `UPDATE products SET stock = stock + $1 WHERE id = $2`, [unidades, productId]);
                await registerMovement(productId, unidades, "compra", doc.id, userId,
                    `DTE ${doc.doc_type}-${doc.folio}`, manager);
                resumen.stockMovido++;
            }

            // El costo real de la factura es el único confiable, salvo que no se
            // parezca en nada al de siempre: entonces lo más probable es que la
            // línea no sea ese producto, o no en ese pack, y seguirlo ensuciaría
            // el costo y el precio. Ahí no se toca nada y queda en "Por revisar".
            let costoRaro = null;
            if (costoUnitario > 0) {
                const [prod] = await manager.query(
                    `SELECT name, is_active, selling_price, costo_ref, cost_price, cost_source FROM products WHERE id = $1`,
                    [productId]);
                const precioActual = Number(prod?.selling_price) || 0;
                // El costo de la factura anterior de este producto (Pr: una baja se
                // cree cuando dos facturas seguidas la traen).
                const costoAnterior = prod?.cost_source === "factura" ? Number(prod.cost_price) || null : null;
                const deDonde = `${doc.issuer_name || doc.issuer_rut}, ${nombreTipo(doc.doc_type).toLowerCase()} ${doc.folio}`;

                costoRaro = costoFueraDeLoNormal({ costoUnitario, costoAnterior, precioActual, tasaIva });
                if (costoRaro) {
                    // Dos facturas seguidas con el mismo costo raro lo confirman: el
                    // producto cambió de verdad, y el costo se toma (el precio igual
                    // no se mueve solo más allá del doble).
                    const [previo] = await manager.query(
                        `SELECT (datos->>'costo')::float AS costo FROM incidencias
                          WHERE tipo = 'costo_raro' AND datos->>'producto' = $1 AND clave <> $2
                          ORDER BY ultimo_at DESC LIMIT 1`, [String(productId), l.id]);
                    const seRepite = previo?.costo > 0 && Math.abs(costoUnitario / previo.costo - 1) <= 0.2;
                    await registrarIncidencia(manager, {
                        tipo: "costo_raro", clave: l.id,
                        detalle: `${deDonde}: «${l.name}» → ${prod?.name}: ${costoRaro}. ` + (seRepite
                            ? "Es la segunda factura seguida con ese costo: quedó como el costo nuevo."
                            : `No se tocaron el costo ni el precio. ¿Es ese producto, y trae ${pack} por unidad de factura?`),
                        datos: { producto: productId, linea: l.id, documento: doc.id, costo: costoUnitario,
                                 anterior: costoAnterior, pack },
                    });
                    resumen.costosRaros = (resumen.costosRaros || 0) + 1;
                    if (seRepite) costoRaro = null;
                }
            }
            if (costoUnitario > 0 && !costoRaro) {
                const [prod] = await manager.query(
                    `SELECT name, is_active, selling_price, costo_ref, cost_price, cost_source FROM products WHERE id = $1`,
                    [productId]);
                const precioActual = Number(prod?.selling_price) || 0;
                const costoAnterior = prod?.cost_source === "factura" ? Number(prod.cost_price) || null : null;
                // Un costo de referencia igual o mayor que el precio no sirve de
                // ancla: producción trae 45 productos con un costo manual de ~60
                // veces el precio (leche condensada a $2.320 con costo $139.256),
                // y la primera factura real los dejaba a $20. Se trata como si no
                // se supiera: esta factura fija la referencia sin mover el precio.
                const refGuardada = Number(prod?.costo_ref) || null;
                const costoRef = refGuardada && refGuardada < precioActual ? refGuardada : null;

                // Un pendiente no tiene precio todavía: lo pone la caja. Para un
                // activo, el precio sugerido del proveedor manda (en cigarros y
                // bebidas el margen fijo sobrevaluaba contra el precio de lista,
                // y 9 de 12 se vendían BAJO el sugerido); si no hay, el precio
                // sigue al costo en proporción (Pr).
                let nuevoPrecio = null;
                let nuevaRef = costoUnitario;
                if (prod?.is_active) {
                    // Con sugerido, manda el sugerido, y si es el mismo no se toca. Antes,
                    // igual al actual caía al precio por costo: un cigarro a $2.700 con
                    // sugerido $2.700 y un costo_ref estimado salía a $4.400.
                    const sugerido = sugeridoQueSirve({
                        sugerido: l.suggested_price, costoUnitario, precioActual, tasaIva });
                    if (sugerido) {
                        nuevoPrecio = sugerido !== precioActual ? sugerido : null;
                    } else {
                        const p = precioSegunCosto({ precio: precioActual, costoRef, costoNuevo: costoUnitario, costoAnterior });
                        if (p?.revisar) {
                            await registrarIncidencia(manager, {
                                tipo: "costo_raro", clave: `precio|${productId}`,
                                detalle: `${prod?.name}: ${p.revisar} (factura ${doc.folio} de ${doc.issuer_name || doc.issuer_rut}). ` +
                                         `El precio (${plata(precioActual)}) no se movió solo: revíselo.`,
                                datos: { producto: productId, documento: doc.id, costo: costoUnitario, ref: costoRef },
                            });
                        } else if (p) { nuevoPrecio = p.precio; nuevaRef = p.costoRef; }
                    }
                }

                // costo_ref sólo cambia con el precio: así tres alzas chicas
                // suman hasta pasar el umbral. Si no se sabía, esta factura lo
                // fija sin mover el precio. En una baja queda a mitad de camino.
                const fijarRef = prod?.is_active && (nuevoPrecio !== null || costoRef === null);
                const cambios = ["cost_price = $1", "cost_source = 'factura'"];
                const valores = [costoUnitario, productId];
                if (fijarRef) { valores.push(nuevaRef); cambios.push(`costo_ref = $${valores.length}`); }
                if (nuevoPrecio !== null) { valores.push(nuevoPrecio); cambios.push(`selling_price = $${valores.length}`); }
                await manager.query(`UPDATE products SET ${cambios.join(", ")} WHERE id = $2`, valores);
                resumen.costosActualizados++;
                productosTocados.add(productId);
                if (nuevoPrecio !== null) {
                    // La etiqueta de la góndola quedó con el precio viejo: el
                    // aviso de la caja les dice a las cajeras cuál cambiar.
                    await manager.query(
                        `INSERT INTO cambios_precio (product_id, precio_anterior, precio_nuevo,
                                                     costo_anterior, costo_nuevo, dte_document_id)
                         VALUES ($1, $2, $3, $4, $5, $6)`,
                        [productId, precioActual, nuevoPrecio, costoRef, costoUnitario, doc.id]);
                    resumen.preciosActualizados++;
                }
            }

            // Aprender el vínculo: se resuelve una vez y vale para siempre.
            //
            // Antes esto pedía que la línea trajera código de proveedor, y los que
            // facturan sin código no aprendían nunca: se resolvían a mano y a la
            // factura siguiente volvían a la cola. Con la clave por nombre también
            // se recuerdan (ver claveDeVinculo).
            // Con un costo que delata otro producto u otro pack, no se aprende nada.
            if (claveVinculo && doc.supplier_id && !costoRaro) {
                const r = await manager.query(
                    `INSERT INTO supplier_product_codes
                         (supplier_id, supplier_code, product_id, pack_factor, ean13, source, confirmed_by, confirmed_at)
                     VALUES ($1,$2,$3,$4,$5,$6,$7, now())
                     ON CONFLICT (supplier_id, supplier_code)
                     DO UPDATE SET product_id = EXCLUDED.product_id,
                                   pack_factor = EXCLUDED.pack_factor
                     RETURNING id`,
                    [doc.supplier_id, claveVinculo, productId, pack, l.ean13,
                     confirmado ? (l.match_method || "codigo") : ov.productId ? "manual" : "creado", userId]
                );
                resumen.vinculosAprendidos += contarFilas(r);
            }

            await manager.query(
                `UPDATE dte_document_lines SET product_id = $1, status = $2, pack_factor = $3 WHERE id = $4`,
                [productId, confirmado || ov.productId ? "vinculado" : "creado", pack, l.id]);
        };

        for (const l of lineas) {
            const ov = overrides[l.id] || {};

            // El flete y el redondeo no son mercadería: no crean producto, no
            // suman stock y no generan un ítem de la orden. La plata NO se
            // pierde — el total de la orden es el total del DTE, que ya los
            // incluye; lo que se evita es que aparezcan como cosas contables
            // en el inventario. Se reportan aparte para que se vean.
            if (!lineaEntraAStock(l.line_class)) {
                resumen.noProducto[l.line_class] = (resumen.noProducto[l.line_class] || 0) + 1;
                resumen.montoNoProducto += Number(l.line_amount ?? 0);
                continue;
            }

            // Una línea que falla —por lo que sea: un número que no cabe, un
            // dato que nadie previó— se deshace sola y no se lleva la factura:
            // lo demás entra y la línea queda en "Por revisar".
            const antes = JSON.stringify(resumen);
            const tocadosAntes = [...productosTocados];
            const r = await aislado(manager, () => recibirLinea(l, ov));
            if (!r.ok) {
                for (const k of Object.keys(resumen)) delete resumen[k];
                Object.assign(resumen, JSON.parse(antes));
                productosTocados.clear();
                tocadosAntes.forEach((id) => productosTocados.add(id));
                resumen.lineasConError = (resumen.lineasConError || 0) + 1;
                await registrarIncidencia(manager, {
                    tipo: "linea_error", clave: l.id,
                    detalle: `${doc.issuer_name || doc.issuer_rut}, ${nombreTipo(doc.doc_type).toLowerCase()} ${doc.folio}, ` +
                             `línea ${l.line_no} «${l.name}»: no se pudo recibir (${r.error.message}). ` +
                             `El resto del documento entró; esta línea no sumó stock ni costo.`,
                    datos: { documento: doc.id, linea: l.id, error: r.error.message },
                });
            }
        }

        // El total de la orden es el total del DTE e incluye el flete, pero
        // ningún ítem lo carga: la suma de los ítems da menos que el total, y
        // sin decir por qué eso parece un error de cuadratura. Queda escrito.
        if (resumen.montoNoProducto > 0) {
            const detalle = Object.entries(resumen.noProducto)
                .map(([clase, n]) => `${n} ${clase}`).join(", ");
            await manager.query(
                // $1::text explícito: concat_ws es variádica y sin el cast
                // Postgres no puede deducir el tipo del parámetro (42P18).
                `UPDATE purchase_orders
                    SET notes = concat_ws(' · ', notes, $1::text) WHERE id = $2`,
                [`No son mercadería: ${detalle} ($${Math.round(resumen.montoNoProducto).toLocaleString("es-CL")})`,
                 orden.id]);
        }

        if (pedido) {
            const fecha = new Date(doc.issue_date).toISOString().slice(0, 10);
            const r = await actualizarPedido(manager, {
                pedidoId: orden.id, estadoAntes: pedido.status, totalFactura: doc.total_amount,
                nota: `Llegó con DTE ${doc.doc_type}-${doc.folio} (${fecha})`,
            });
            resumen.pedido.estado = r.estado;
            resumen.pedido.lineasPorLlegar = r.faltan;
        }

        await manager.query(
            `UPDATE dte_documents SET status = 'procesado', purchase_order_id = $1 WHERE id = $2`,
            [orden.id, doc.id]);

        // Si alguno de los productos recibidos es insumo de una receta, el
        // elaborado tiene que recostearse: si no, el costo del pan queda
        // congelado aunque suba la harina.
        if (productosTocados.size > 0) {
            const r = await recostearPorInsumo([...productosTocados], manager);
            resumen.elaboradosRecosteados = r.recosteados;
        }
    });

    return resumen;
};
