import { createHash } from "node:crypto";
import { AppDataSource } from "../config/dataSource.js";
import { Sale } from "../entities/sale.entity.js";
import { SaleItem } from "../entities/saleItem.entity.js";
import { getQuickSaleProductId } from "./product.service.js";
import { registerMovement } from "./stockMovement.service.js";
import { getSetting } from "./config.service.js";
import { aprenderDeVenta } from "./aprendizaje.service.js";
import { esCodigoEscaneado } from "../utils/gtin.util.js";
import { validateAdminCredentials } from "./auth.service.js";
import { logAction } from "./log.service.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const codigoONulo = (c) => (esCodigoEscaneado(c) ? String(c) : null);
const errorDeVenta = (mensaje) => Object.assign(new Error(mensaje), { statusCode: 400 });

/**
 * Lo que identifica el carro que mandó la pantalla: el medio de pago y cada
 * ítem tal como llegó. Un reintento manda exactamente lo mismo.
 */
const huellaDelCarro = (items, paymentMethod) => createHash("sha256").update(JSON.stringify({
    medio: paymentMethod ?? null,
    items: (Array.isArray(items) ? items : []).map((i) => [
        String(i.product_id ?? ""), i.variant_id ?? null, Number(i.quantity), Number(i.price_at_sale),
        i.scanned_code ?? null, i.no_es_esto ?? null,
    ]).map((x) => JSON.stringify(x)).sort(),
})).digest("hex");

/**
 * Registra una venta.
 *
 * Cada ítem trae `product_id`, `quantity`, `price_at_sale` y, si se escaneó,
 * `scanned_code`. Tres casos:
 *
 *   activo           se cobra el precio de la base, nunca el del frontend.
 *   pendiente        nació de factura y la cajera confirmó "¿Es…?": se vende
 *                    contra ese producto con el precio que tecleó (todavía no
 *                    tiene otro), descuenta su stock y guarda su costo. Sólo si
 *                    el código escaneado es el del producto.
 *   VENTA_RAPIDA_ID  lo desconocido, con `product_name` y `scanned_code` si se
 *                    escaneó. `no_es_esto` trae el pendiente que la cajera
 *                    rechazó (regla 7).
 *   variante         `product_id` + `variant_id` (Berlín Normal o Cóctel): se
 *                    cobra el precio de la variante en la base y descuenta el
 *                    stock del producto.
 *
 * Después del commit, la caja aprende de lo escaneado. Eso nunca tumba la venta.
 *
 * `idVenta` (B1) lo genera la pantalla al empezar el carro. Si llega dos veces
 * (un reintento después de un corte, o dos envíos a la vez), la segunda
 * devuelve la venta que ya entró, sin cobrar ni descontar stock de nuevo; si
 * llega con otro carro, 409. Sin id (una pantalla con la versión anterior), se
 * registra como antes.
 */
export const procesarVenta = async (items, paymentMethod, employeeId, idVenta = null) => {
    const { id: saleId, repetida } = await registrarVenta(items, paymentMethod, employeeId, idVenta);
    if (repetida) return { id: saleId, repetida };

    const rechazos = items
        .filter((i) => i.product_id === 'VENTA_RAPIDA_ID' && UUID.test(String(i.no_es_esto ?? ''))
                       && codigoONulo(i.scanned_code))
        .map((i) => ({ code: String(i.scanned_code), productId: i.no_es_esto }));
    try {
        await aprenderDeVenta(saleId, { employeeId, rechazos });
    } catch (err) {
        // La venta ya está hecha. La próxima venta de ese código lo reintenta.
        console.error("Aprendizaje de la venta", saleId, err.message);
    }
    return { id: saleId, repetida: false };
};

/** Lo de siempre: registra la venta y devuelve su id. */
export const processSaleTransaction = async (items, paymentMethod, employeeId, idVenta = null) =>
    (await procesarVenta(items, paymentMethod, employeeId, idVenta)).id;

const registrarVenta = async (items, paymentMethod, employeeId, idVenta = null) => {
    // Iniciamos una transacción manual
    const queryRunner = AppDataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
        // B1. Dos envíos con el mismo id se ordenan acá: el segundo espera a
        // que el primero termine y lo encuentra. La huella sólo se lee y se
        // escribe con id, así que una base sin la columna (antes de la v24)
        // sigue registrando las ventas sin id.
        const huella = idVenta ? huellaDelCarro(items, paymentMethod) : null;
        if (idVenta) {
            if (!UUID.test(String(idVenta))) throw errorDeVenta("El identificador de la venta no es válido.");
            await queryRunner.manager.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [String(idVenta)]);
            const [ya] = await queryRunner.manager.query(`SELECT id, huella FROM sales WHERE id = $1`, [idVenta]);
            if (ya) {
                await queryRunner.rollbackTransaction();
                if (ya.huella === huella) return { id: ya.id, repetida: true };
                throw Object.assign(new Error(
                    "Esta venta ya se había registrado con otros productos. Revise las ventas del turno antes de cobrar de nuevo."),
                    { statusCode: 409, yaRevertida: true });
            }
        }

        // El IVA vive en settings, no quemado acá. Ver config.service.js.
        const taxDivisor = 1 + (getSetting("tax_rate") / 100);
        const quickSaleId = await getQuickSaleProductId();

        // 0. Lo que llega del carro, con mensajes que la cajera entienda: antes
        // una cantidad 0 o un id raro llegaban a Postgres y volvía un error técnico.
        if (!Array.isArray(items) || items.length === 0) throw errorDeVenta("La venta no tiene productos.");
        for (const item of items) {
            if (!(Number(item.quantity) > 0)) {
                throw errorDeVenta(`La cantidad de «${item.product_name || 'un producto'}» no es válida.`);
            }
        }
        // Con cualquier medio de pago, no sólo efectivo: una venta con tarjeta
        // fuera de turno no quedaba en ningún cierre.
        const [turno] = await queryRunner.manager.query(`SELECT id FROM cash_sessions WHERE is_active LIMIT 1`);
        if (!turno) throw errorDeVenta('No hay una sesión de caja activa. Abra la caja antes de vender.');

        // 1. Validar Items y Precios (Seguridad)
        const validatedItems = [];
        const normalItems = items.filter(item => item.product_id !== 'VENTA_RAPIDA_ID');
        const genericItems = items.filter(item => item.product_id === 'VENTA_RAPIDA_ID');

        if (normalItems.length > 0) {
            const productIds = [...new Set(normalItems.map(i => i.product_id))];
            const variantIds = [...new Set(normalItems.map(i => i.variant_id).filter(Boolean))];
            if ([...productIds, ...variantIds].some((id) => !UUID.test(String(id)))) {
                throw errorDeVenta("Hay un producto no válido en el carro. Quítelo y vuelva a agregarlo.");
            }
            const variantMap = new Map(variantIds.length ? (await queryRunner.manager.query(
                `SELECT id, product_id, variant_name, price, cost_price, is_active
                   FROM product_variants WHERE id = ANY($1::uuid[])`, [variantIds])).map((v) => [v.id, v]) : []);

            // Consultamos los precios reales en la DB para evitar manipulaciones del frontend
            const dbProducts = await queryRunner.manager.query(
                `SELECT id, name, code, is_active, selling_price, cost_price, cost_source
                   FROM products WHERE id = ANY($1::uuid[])`, [productIds]);

            const productMap = new Map(dbProducts.map(p => [p.id, p]));

            for (const item of normalItems) {
                const prod = productMap.get(item.product_id);
                if (prod === undefined) throw new Error(`Producto ID ${item.product_id} no encontrado.`);
                const scannedCode = codigoONulo(item.scanned_code);

                const variante = item.variant_id ? variantMap.get(item.variant_id) : null;
                if (item.variant_id && (!variante || variante.product_id !== prod.id || !variante.is_active)) {
                    throw errorDeVenta(`La variante de «${prod.name.trim()}» ya no está disponible.`);
                }

                let precio = parseFloat(variante ? variante.price : prod.selling_price);
                if (prod.is_active && !(precio > 0)) {
                    throw errorDeVenta(`«${prod.name.trim()}» no tiene precio de venta. Corríjalo en Inventario o véndalo como venta rápida.`);
                }
                if (!prod.is_active) {
                    // Un inactivo sólo se vende si es el pendiente que la cajera
                    // confirmó escaneando su código: ahí la identidad es segura y
                    // el precio es el que tecleó, porque todavía no tiene otro.
                    const esElPendiente = scannedCode && prod.code === scannedCode && prod.name !== 'VENTA RÁPIDA';
                    precio = Number(item.price_at_sale);
                    if (!esElPendiente) throw errorDeVenta(`"${prod.name}" no está activo.`);
                    if (!(precio > 0)) throw errorDeVenta(`Falta el precio de "${prod.name}".`);
                }

                const costoVariante = variante?.cost_price != null && Number(variante.cost_price) > 0;
                validatedItems.push({
                    ...item,
                    // En el ticket y en la reimpresión: "Berlín (Normal)".
                    product_name: variante ? `${prod.name.trim()} (${variante.variant_name})` : item.product_name,
                    scanned_code: scannedCode,
                    price_at_sale: precio,
                    // El costo se congela acá: es la unica forma de que un
                    // reporte de margen diga la verdad sobre una venta pasada.
                    // Puede ser null (costo desconocido), y eso es informacion.
                    cost_at_sale: costoVariante ? variante.cost_price : (prod.cost_price ?? null),
                    cost_source_at_sale: costoVariante ? 'manual' : (prod.cost_source ?? null),
                });
            }
        }

        // Añadimos los items de venta rápida
        if (genericItems.some((item) => !(Number(item.price_at_sale) > 0))) {
            throw errorDeVenta("La venta rápida necesita un precio mayor que $0.");
        }
        if (genericItems.length > 0) {
            validatedItems.push(...genericItems.map(item => ({
                ...item,
                product_id: quickSaleId,
                product_name: item.product_name || 'Venta Rápida',
                scanned_code: codigoONulo(item.scanned_code),
                price_at_sale: Number(item.price_at_sale),
                // La venta generica no tiene producto, asi que no tiene costo.
                // Marcarlo como 'na' permite que los reportes la excluyan
                // explicitamente en vez de contarla como margen 100%.
                cost_at_sale: null,
                cost_source_at_sale: 'na',
            })));
        }

        // 2. El total sale de los ítems validados, no del frontend: si no, un
        // precio que cambió entre el escaneo y el pago dejaba una venta cuyo
        // total no era la suma de sus líneas, y la caja cuadraba contra eso.
        // En pesos enteros, como lo cobra la caja: con lo vendido por kilo el
        // total traía decimales y el saldo de la caja también.
        const totalAmount = Math.round(validatedItems.reduce(
            (sum, item) => sum + (item.price_at_sale * item.quantity), 0));

        // 3. Actualizar Caja (Solo si es efectivo)
        if (paymentMethod === 'efectivo') {
            // Usamos SQL directo para mayor seguridad y rendimiento en la actualización de saldo
            const result = await queryRunner.manager.query(
                `UPDATE cash_sessions SET current_balance = current_balance + $1 WHERE is_active = true`,
                [totalAmount]
            );
            // result[1] es el rowCount en Postgres
            if (result[1] === 0) {
                throw new Error('No hay una sesión de caja activa. Abra la caja antes de vender.');
            }
        }

        // 4. Crear la Venta
        const netAmount = totalAmount / taxDivisor;
        const newSale = queryRunner.manager.create(Sale, {
            ...(idVenta ? { id: idVenta } : {}),
            totalAmount: totalAmount,
            netAmount: netAmount,
            paymentMethod: paymentMethod,
            employee: { id: employeeId } // Relación con empleado
        });

        const savedSale = await queryRunner.manager.save(Sale, newSale);
        if (huella) await queryRunner.manager.query(`UPDATE sales SET huella = $2 WHERE id = $1`, [savedSale.id, huella]);

        // 5. Guardar Items y Descontar Stock
        for (const item of validatedItems) {
            const newItem = queryRunner.manager.create(SaleItem, {
                sale: { id: savedSale.id },
                product: { id: item.product_id },
                quantity: item.quantity,
                priceAtSale: item.price_at_sale,
                costAtSale: item.cost_at_sale ?? null,
                costSourceAtSale: item.cost_source_at_sale ?? null,
                productNameCache: item.product_name || null,
                scannedCode: item.scanned_code ?? null
            });
            await queryRunner.manager.save(SaleItem, newItem);

            // Descontar stock usando SQL para usar GREATEST y evitar negativos
            await queryRunner.manager.query(
                `UPDATE products SET stock = GREATEST(0, stock - $1) WHERE id = $2`,
                [item.quantity, item.product_id]
            );

            // Registrar movimiento de stock. La nota con el código es la que
            // permite reasignar el movimiento cuando la caja aprende ese código
            // (aprendizaje.service.js): la venta sola no dice cuál línea era.
            await registerMovement(
                item.product_id,
                -item.quantity,
                'venta',
                savedSale.id,
                employeeId,
                item.scanned_code ? `scan:${item.scanned_code}` : null,
                queryRunner.manager
            );
        }

        // Confirmar transacción
        await queryRunner.commitTransaction();
        return { id: savedSale.id, repetida: false };

    } catch (err) {
        // Si algo falla, revertimos todo
        if (!err.yaRevertida) await queryRunner.rollbackTransaction();
        throw err;
    } finally {
        await queryRunner.release();
    }
};

/** Las ventas del turno abierto, de la más reciente a la más antigua: lo que se puede anular. */
export const ventasDelTurno = async () => {
    const [turno] = await AppDataSource.query(`SELECT start_time FROM cash_sessions WHERE is_active LIMIT 1`);
    if (!turno) return [];
    return AppDataSource.query(
        `SELECT s.id, s.sale_date, s.total_amount::float AS total, s.payment_method,
                json_agg(json_build_object(
                    'nombre', COALESCE(si.product_name_cache, p.name), 'cantidad', si.quantity::float,
                    'precio', si.price_at_sale::float) ORDER BY si.id) AS items
           FROM sales s
           JOIN sale_items si ON si.sale_id = s.id
           LEFT JOIN products p ON p.id = si.product_id
          WHERE s.sale_date >= $1
          GROUP BY s.id
          ORDER BY s.sale_date DESC
          LIMIT 50`, [turno.start_time]);
};

/**
 * Anula una venta del turno abierto, con autorización de administrador.
 *
 * La venta sale de sales y sale_items, y se guarda completa en ventas_anuladas
 * (migration_v17): así ningún cierre, reporte ni cálculo la cuenta, sin tocar
 * cada consulta. El stock vuelve (con un movimiento 'anulacion') y, si fue en
 * efectivo, el saldo de la caja baja lo que se devolvió.
 *
 * Sólo del turno abierto: devolver la plata de una venta de otro turno es una
 * devolución, no una anulación, y descuadraría un cierre ya hecho. Tampoco el
 * pago de un pedido de cliente, que se maneja desde el pedido.
 */
export const anularVenta = async (saleId, { motivo, adminRut, adminPassword, adminBarcode } = {}, empleadoId = null) => {
    const admin = await validateAdminCredentials({ adminRut, adminPassword, adminBarcode });
    if (!UUID.test(String(saleId))) throw errorDeVenta('Venta no válida.');

    const queryRunner = AppDataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();
    try {
        const m = queryRunner.manager;
        const [venta] = await m.query(`SELECT * FROM sales WHERE id = $1 FOR UPDATE`, [saleId]);
        if (!venta) throw Object.assign(new Error('La venta no existe o ya fue anulada.'), { statusCode: 404 });
        const [turno] = await m.query(`SELECT id, start_time FROM cash_sessions WHERE is_active LIMIT 1`);
        if (!turno) throw errorDeVenta('Abra la caja para anular una venta.');
        if (new Date(venta.sale_date) < new Date(turno.start_time)) {
            throw errorDeVenta('Solo se pueden anular ventas del turno abierto.');
        }
        const [pedido] = await m.query(`SELECT id FROM customer_orders WHERE final_sale_id = $1`, [saleId]);
        if (pedido) throw errorDeVenta('Esta venta es el pago de un pedido de cliente: se corrige desde el pedido.');

        const items = await m.query(`SELECT * FROM sale_items WHERE sale_id = $1 ORDER BY id`, [saleId]);
        for (const it of items) {
            await m.query(`UPDATE products SET stock = stock + $1 WHERE id = $2`, [it.quantity, it.product_id]);
            await registerMovement(it.product_id, Number(it.quantity), 'anulacion', saleId,
                empleadoId ?? admin.id, 'Anulación de venta', m);
        }
        const total = Number(venta.total_amount) || 0;
        if (venta.payment_method === 'efectivo') {
            await m.query(`UPDATE cash_sessions SET current_balance = current_balance - $1 WHERE id = $2`, [total, turno.id]);
        }

        await m.query(
            `INSERT INTO ventas_anuladas (id, venta, items, motivo, anulada_por) VALUES ($1, $2::jsonb, $3::jsonb, $4, $5)`,
            [saleId, JSON.stringify(venta), JSON.stringify(items), motivo?.trim() || null, admin.id]);
        // Lo que la caja aprendió de esa venta (regla 7) era de una venta que ya no existe.
        await m.query(`DELETE FROM rechazos_codigo WHERE sale_id = $1`, [saleId]);
        await m.query(`DELETE FROM sale_items WHERE sale_id = $1`, [saleId]);
        await m.query(`DELETE FROM sales WHERE id = $1`, [saleId]);

        const nombre = `${admin.firstName} ${admin.lastName || ''}`.trim();
        await logAction(admin.id, nombre, 'SALE_VOID',
            `Venta de $${Math.round(total).toLocaleString('es-CL')} (${venta.payment_method}) anulada` +
            `${motivo?.trim() ? `. Motivo: ${motivo.trim()}` : ''}. Autorizó: ${nombre}.`, m);

        await queryRunner.commitTransaction();
        return { id: saleId, total, paymentMethod: venta.payment_method };
    } catch (err) {
        await queryRunner.rollbackTransaction();
        throw err;
    } finally {
        await queryRunner.release();
    }
};

export const fetchLastSale = async () => {
    const saleRepository = AppDataSource.getRepository(Sale);

    // TypeORM v0.3 requiere 'where' en findOne, o usamos find con take:1
    const sales = await saleRepository.find({
        order: { saleDate: "DESC" },
        take: 1,
        relations: ["items", "items.product"]
    });

    const lastSale = sales[0];

    if (!lastSale) {
        const error = new Error('No se encontraron ventas.');
        error.statusCode = 404;
        throw error;
    }

    return lastSale;
};

export const fetchSaleById = async (id) => {
    const saleRepository = AppDataSource.getRepository(Sale);

    const sale = await saleRepository.findOne({
        where: { id },
        relations: ["items", "items.product"]
    });

    if (!sale) {
        const error = new Error(`No se encontró la venta con ID ${id}`);
        error.statusCode = 404;
        throw error;
    }

    return sale;
};