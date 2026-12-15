// Lo que la caja aprende de lo que se escanea.
//
// Un producto completo se arma con dos fuentes: la factura trae nombre, costo y
// stock; la caja trae el código de barras y el precio. Este servicio es la
// mitad de la caja: mira las ventas escaneadas y decide cuándo un precio está
// bueno ("Plan — Salida a producción", regla de aprendizaje).
//
//   pendiente   nació de factura y la cajera confirmó "¿Es…?": a las 3 ventas
//               al mismo precio queda activo con ese precio.
//   desconocido se vendió como Venta Rápida con su código: a las 3 ventas al
//               mismo precio nace un producto (origen 'caja') y se lleva las
//               ventas anteriores de ese código.
//   rechazo     "No es esto" de 2 cajeras distintas suelta el código de ese
//               pendiente: desde ahí aprende como desconocido.
//
// El conteo NO se guarda: se calcula desde sale_items cada vez. Así un reintento
// de la misma venta, o dos cajas a la vez, no suman doble.
//
// Corre DESPUÉS del commit de la venta y nunca la tumba: si algo falla acá, la
// venta ya está hecha y la próxima venta de ese código lo vuelve a intentar.
import { AppDataSource } from "../config/dataSource.js";
import { getSetting } from "./config.service.js";
import { getQuickSaleProductId } from "./product.service.js";
import { esCodigoAprendible } from "../utils/gtin.util.js";

/** Cuenta filas de un UPDATE ... RETURNING, que TypeORM devuelve como [filas, n]. */
const contarFilas = (r) => {
    if (!Array.isArray(r)) return 0;
    if (r.length === 2 && Array.isArray(r[0]) && typeof r[1] === "number") return r[0].length;
    return r.length;
};

/** Regla 3: tres ventas seguidas al mismo precio. */
export const VENTAS_PARA_APRENDER = 3;
/** Regla 9: de al menos dos cajeras, para que una sola no fije el precio. */
export const CAJERAS_DISTINTAS = 2;
/** Regla 7: "No es esto" de dos cajeras distintas suelta el código. */
export const RECHAZOS_PARA_SOLTAR = 2;

/**
 * ¿Ya hay un precio bueno?
 *
 * @param {Array<{precio:number, employee_id:string|null}>} ventas  las últimas,
 *        de la más nueva a la más vieja, una por venta
 * @param {{costo?: number|null, iva?: number}} opciones  costo unitario neto de
 *        factura, si se sabe, y la tasa de IVA en %
 * @returns {{listo: boolean, precio?: number, motivo?: string}}
 */
export const decidirPrecio = (ventas, { costo = null, iva = 19 } = {}) => {
    if (ventas.length < VENTAS_PARA_APRENDER) return { listo: false, motivo: "faltan ventas" };
    const ultimas = ventas.slice(0, VENTAS_PARA_APRENDER);
    const precio = ultimas[0].precio;
    if (!(precio > 0)) return { listo: false, motivo: "sin precio" };
    if (!ultimas.every((v) => v.precio === precio)) return { listo: false, motivo: "precios distintos" };
    const cajeras = new Set(ultimas.map((v) => v.employee_id).filter(Boolean));
    if (cajeras.size < CAJERAS_DISTINTAS) return { listo: false, motivo: "una sola cajera", precio };
    // Regla 8. El costo de factura es neto y el precio de góndola trae IVA: se
    // comparan sin IVA. Bajo costo es un error de tipeo o una venta registrada
    // por menos de lo cobrado; no se activa, sigue aprendiendo.
    if (costo > 0 && precio / (1 + iva / 100) < costo) return { listo: false, motivo: "bajo costo", precio };
    return { listo: true, precio };
};

/** Las últimas ventas, una por venta, de un producto o de un código suelto. */
const ultimasVentas = (manager, { productId, scannedCode }) => manager.query(
    `SELECT * FROM (
         SELECT DISTINCT ON (s.id) s.id AS sale_id, s.employee_id,
                si.price_at_sale::float AS precio, s.sale_date
           FROM sale_items si
           JOIN sales s ON s.id = si.sale_id
          WHERE si.product_id = $1 ${scannedCode ? "AND si.scanned_code = $3" : ""}
          ORDER BY s.id, si.price_at_sale DESC
     ) v
     ORDER BY sale_date DESC
     LIMIT $2`,
    scannedCode ? [productId, VENTAS_PARA_APRENDER, scannedCode] : [productId, VENTAS_PARA_APRENDER]);

const anotar = (manager, code, evento, { productId = null, soltadoDe = null, precio = null } = {}) =>
    manager.query(
        `INSERT INTO codigos_aprendidos (code, product_id, evento, soltado_de, precio)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (code) DO UPDATE
            SET product_id = EXCLUDED.product_id, evento = EXCLUDED.evento,
                soltado_de = COALESCE(EXCLUDED.soltado_de, codigos_aprendidos.soltado_de),
                precio = EXCLUDED.precio, updated_at = now()`,
        [code, productId, evento, soltadoDe, precio]);

/**
 * Regla 8, para el aviso del admin (Rev): los pendientes cuyo precio ya se
 * repitió lo suficiente para activarse, pero queda bajo el costo de factura.
 * Es un error de tipeo o una venta registrada por menos de lo cobrado.
 */
export const pendientesBajoCosto = async (manager = AppDataSource) => {
    const candidatos = await manager.query(
        `SELECT p.id, p.name, p.code, p.cost_price::float AS costo
           FROM products p
           JOIN (SELECT si.product_id
                   FROM sale_items si
                   JOIN products pp ON pp.id = si.product_id AND pp.pendiente AND pp.cost_price > 0
                  GROUP BY si.product_id
                 HAVING COUNT(DISTINCT si.sale_id) >= $1) v ON v.product_id = p.id`,
        [VENTAS_PARA_APRENDER]);
    const salida = [];
    for (const p of candidatos) {
        const d = decidirPrecio(await ultimasVentas(manager, { productId: p.id }),
            { costo: p.costo, iva: getSetting("tax_rate") });
        if (d.motivo === "bajo costo") salida.push({ ...p, precio: d.precio });
    }
    return salida;
};

/** Un pendiente (o un inactivo con ese código) que ya tiene precio bueno, queda activo. */
const aprenderPendiente = async (manager, code, producto) => {
    const ventas = await ultimasVentas(manager, { productId: producto.id });
    const d = decidirPrecio(ventas, { costo: Number(producto.cost_price) || null, iva: getSetting("tax_rate") });
    if (!d.listo) return null;
    const r = await manager.query(
        // costo_ref: el costo con que se fijó este precio. Desde acá el precio
        // sigue al costo solo (Pr, quickReceive.service.js).
        `UPDATE products
            SET is_active = true, pendiente = false, selling_price = $2, costo_ref = cost_price
          WHERE id = $1 AND NOT is_active
          RETURNING id`, [producto.id, d.precio]);
    if (contarFilas(r) === 0) return null;
    await anotar(manager, code, "activado", { productId: producto.id, precio: d.precio });
    return { code, productId: producto.id, precio: d.precio };
};

/** Un código desconocido que ya tiene precio bueno, se vuelve producto y se lleva sus ventas. */
const aprenderDesconocido = async (manager, code, quickSaleId) => {
    // Si algún producto ya tiene ese código (un pendiente al que la cajera le
    // dijo "No es esto" una sola vez), esas ventas son rechazos, no aprendizaje.
    const [yaTiene] = await manager.query(`SELECT 1 FROM products WHERE code = $1`, [code]);
    if (yaTiene) return null;

    const ventas = await ultimasVentas(manager, { productId: quickSaleId, scannedCode: code });
    const d = decidirPrecio(ventas, { iva: getSetting("tax_rate") });
    if (!d.listo) return null;

    const [conNombre] = await manager.query(
        `SELECT si.product_name_cache AS nombre FROM sale_items si JOIN sales s ON s.id = si.sale_id
          WHERE si.product_id = $1 AND si.scanned_code = $2
            AND si.product_name_cache IS NOT NULL
            AND si.product_name_cache NOT IN ('Venta Rápida', 'Producto Genérico')
          ORDER BY s.sale_date DESC LIMIT 1`, [quickSaleId, code]);
    const nombre = conNombre?.nombre || `Producto ${code}`;

    // Costo vacío: no se sabe hasta que llegue una factura. safety_stock 0 para
    // que no aparezca en "bajo stock" con un stock que nadie contó.
    const [nuevo] = await manager.query(
        `INSERT INTO products (name, code, category, cost_price, cost_source, selling_price,
                               stock, safety_stock, is_active, origen)
         VALUES ($1, $2, 'Otros', NULL, NULL, $3, 0, 0, true, 'caja')
         ON CONFLICT (code) DO NOTHING
         RETURNING id`, [nombre, code, d.precio]);
    if (!nuevo) return null;

    // Su historial empieza con esas ventas. El stock no se toca: nace en 0.
    await manager.query(
        `UPDATE sale_items SET product_id = $1 WHERE product_id = $2 AND scanned_code = $3`,
        [nuevo.id, quickSaleId, code]);
    await manager.query(
        `UPDATE stock_movements SET product_id = $1 WHERE product_id = $2 AND notes = $3`,
        [nuevo.id, quickSaleId, `scan:${code}`]);
    await anotar(manager, code, "creado", { productId: nuevo.id, precio: d.precio });
    return { code, productId: nuevo.id, precio: d.precio, nombre };
};

/** "No es esto": a la segunda cajera distinta, el código se suelta del pendiente. */
const registrarRechazo = async (manager, { code, productId, employeeId, saleId }) => {
    await manager.query(
        `INSERT INTO rechazos_codigo (code, product_id, employee_id, sale_id) VALUES ($1, $2, $3, $4)`,
        [code, productId, employeeId, saleId]);
    const [{ n }] = await manager.query(
        `SELECT COUNT(DISTINCT employee_id)::int n FROM rechazos_codigo
          WHERE code = $1 AND product_id = $2`, [code, productId]);
    if (n < RECHAZOS_PARA_SOLTAR) return null;
    // Sólo se suelta de un producto que no esté activo: un activo con ese código
    // ya se cobró solo muchas veces, y eso pesa más que dos rechazos.
    const r = await manager.query(
        `UPDATE products SET code = NULL WHERE id = $1 AND code = $2 AND NOT is_active RETURNING id`,
        [productId, code]);
    if (contarFilas(r) === 0) return null;
    await anotar(manager, code, "soltado", { soltadoDe: productId });
    return { code, productId };
};

/**
 * Aprende de una venta ya commiteada.
 *
 * @param {string} saleId
 * @param {{employeeId?: string, rechazos?: Array<{code:string, productId:string}>}} opciones
 * @returns {Promise<{activados: object[], creados: object[], soltados: object[]}>}
 */
export const aprenderDeVenta = async (saleId, { employeeId = null, rechazos = [] } = {}) => {
    const resultado = { activados: [], creados: [], soltados: [] };
    const quickSaleId = await getQuickSaleProductId();

    const lineas = await AppDataSource.query(
        `SELECT DISTINCT si.scanned_code AS code, si.product_id, p.is_active, p.code AS product_code,
                p.cost_price, p.name
           FROM sale_items si JOIN products p ON p.id = si.product_id
          WHERE si.sale_id = $1 AND si.scanned_code IS NOT NULL`, [saleId]);

    // Un candado por código: dos ventas del mismo código a la vez esperan su
    // turno en vez de crear dos productos.
    const conCandado = (code, fn) => AppDataSource.transaction(async (manager) => {
        await manager.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`aprendizaje:${code}`]);
        return fn(manager);
    });

    for (const r of rechazos) {
        const soltado = await conCandado(r.code, (m) =>
            registrarRechazo(m, { code: r.code, productId: r.productId, employeeId, saleId }));
        if (soltado) resultado.soltados.push(soltado);
    }

    for (const l of lineas) {
        if (!esCodigoAprendible(l.code)) continue;
        if (l.product_id === quickSaleId) {
            const creado = await conCandado(l.code, (m) => aprenderDesconocido(m, l.code, quickSaleId));
            if (creado) resultado.creados.push(creado);
        } else if (!l.is_active && l.product_code === l.code) {
            const activado = await conCandado(l.code, (m) =>
                aprenderPendiente(m, l.code, { id: l.product_id, cost_price: l.cost_price }));
            if (activado) resultado.activados.push(activado);
        }
    }

    // Un código recién soltado puede tener ya tres ventas como Venta Rápida.
    for (const s of resultado.soltados) {
        if (!esCodigoAprendible(s.code)) continue;
        const creado = await conCandado(s.code, (m) => aprenderDesconocido(m, s.code, quickSaleId));
        if (creado) resultado.creados.push(creado);
    }

    return resultado;
};
