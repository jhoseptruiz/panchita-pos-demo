import { AppDataSource } from "../config/dataSource.js";
import { Product } from "../entities/product.entity.js";
import { calculateSellingPrice } from "./price.service.js";
import { Like, LessThanOrEqual, Raw, MoreThan } from "typeorm";
import { productosEnCamino } from "./pendiente.service.js";

// Un costo que no se sabe es null, no 0. Distinguirlos es el punto de todo esto.
const aNumeroONulo = (valor) => {
    if (valor === null || valor === undefined || valor === '') return null;
    const n = parseFloat(valor);
    return Number.isFinite(n) ? n : null;
};

const productRepository = AppDataSource.getRepository(Product);

export const getQuickSaleProductId = async () => {
    let product = await productRepository.findOne({ where: { name: 'VENTA RÁPIDA' } });

    if (!product) {
        const newProduct = productRepository.create({
            name: 'VENTA RÁPIDA',
            category: 'Otros',
            // Centinela, no es un producto real: su costo no aplica y los
            // reportes lo excluyen por cost_source, no por nombre.
            costPrice: 0,
            costSource: 'na',
            sellingPrice: 0,
            stock: 99999,
            soldByWeight: false,
            isActive: false
        });
        product = await productRepository.save(newProduct);
    }
    return product.id;
};

export const createProduct = async (data) => {
    // Esperamos input en camelCase nativo
    const {
        name, code, category,
        costPrice, sellingPrice,
        stock, supplierId, expiryDate, soldByWeight
    } = data;

    const costEnviado = aNumeroONulo(costPrice);
    let finalCost = costEnviado;
    let finalPrice = aNumeroONulo(sellingPrice) ?? 0;

    // Si hay costo y falta el precio, se calcula el precio.
    //
    // Al revés NO. Despejar el costo desde el precio es inventarlo: es
    // exactamente lo que dejó 689 de 779 productos con un costo que no vino de
    // ninguna compra, y con eso cualquier reporte de margen devuelve el margen
    // configurado por construcción. Un costo desconocido queda en NULL.
    if (finalCost !== null && finalCost > 0 && finalPrice <= 0) {
        finalPrice = calculateSellingPrice(finalCost, category) ?? 0;
    }

    // 'manual' porque lo escribió una persona. Cuando la ingesta de DTE entre
    // en juego, una recepción lo pisa con 'factura'.
    const costSource = (finalCost !== null && finalCost > 0) ? 'manual' : null;

    const newProduct = productRepository.create({
        name,
        code: code || null,
        category,
        costPrice: finalCost,
        costSource,
        sellingPrice: finalPrice,
        stock: stock || 0,
        soldByWeight: soldByWeight || false,
        expiryDate: expiryDate || null,
        supplier: supplierId ? { id: supplierId } : null
    });

    const guardado = await productRepository.save(newProduct);
    // Lo que ya se había cobrado como Venta Rápida con este código pasa a ser
    // su historia, igual que cuando lo crea el aprendizaje (aprendizaje.service.js).
    if (guardado.code) {
        const ventaRapida = await getQuickSaleProductId();
        await AppDataSource.query(
            `UPDATE sale_items SET product_id = $1 WHERE product_id = $2 AND scanned_code = $3`,
            [guardado.id, ventaRapida, guardado.code]);
        await AppDataSource.query(
            `UPDATE stock_movements SET product_id = $1 WHERE product_id = $2 AND notes = $3`,
            [guardado.id, ventaRapida, `scan:${guardado.code}`]);
    }
    return guardado;
};

/** Lo que las listas por partes (C1) pueden pedir de una vez. */
export const MAX_POR_PAGINA = 100;

export const fetchAllProducts = async (filters) => {
    const { include_inactive, page, limit, searchTerm, category, soldByWeight, standalone_only, catalog_only,
            buscar, categoria, tipo, solo_venta_directa, estado, proveedor } = filters;

    const query = productRepository.createQueryBuilder("product")
        .leftJoinAndSelect("product.supplier", "supplier")
        .leftJoinAndSelect("product.variants", "variants")
        .leftJoinAndSelect("product.categoryRef", "categoryRef");

    if (include_inactive !== 'true') {
        query.andWhere("product.isActive = :isActive", { isActive: true });
    }

    // La grilla de la caja. Incluye los productos con variantes: se vende la
    // variante (sale.service.js). Antes quedaban fuera y Berlín, Sopaipillas o
    // Pizza sólo se podían cobrar como Venta Rápida.
    //
    // Berlín, Sopaipillas y Pizza están en categorías de pedidos (Dulces,
    // Salados, Churrascos Pizzas, behavior 'base'), así que pedir sólo
    // 'standalone' los seguía dejando fuera. Se venden tal cual si su categoría
    // no exige componer nada: los bizcochos de Torta Normal y Novios piden crema
    // y relleno (composition_rules) y siguen siendo sólo de pedidos.
    if (standalone_only === 'true') {
        query.andWhere(`(categoryRef.behavior = 'standalone' OR categoryRef.behavior IS NULL
            OR (EXISTS (SELECT 1 FROM product_variants pv WHERE pv.product_id = product.id AND pv.is_active = true)
                AND NOT EXISTS (SELECT 1 FROM composition_rules cr
                                 WHERE cr.base_category_id = categoryRef.id AND cr.is_active = true)))`);
    }

    if (catalog_only === 'true') {
        query.andWhere("(categoryRef.behavior IN ('base', 'ingredient') OR EXISTS (SELECT 1 FROM product_variants pv WHERE pv.product_id = product.id AND pv.is_active = true))");
    }

    if (searchTerm) {
        query.andWhere("(product.name ILIKE :search OR product.code ILIKE :search)", { search: `%${searchTerm}%` });
    }

    // C1. Lo que antes filtraba la pantalla con el catálogo entero en memoria.
    // La búsqueda va sin tildes: «azucar» encuentra «Azúcar» (unaccent, v21).
    if (buscar && String(buscar).trim()) {
        query.andWhere("(unaccent(product.name) ILIKE unaccent(:buscar) OR product.code ILIKE :buscar)",
            { buscar: `%${String(buscar).trim()}%` });
    }
    if (categoria) query.andWhere("categoryRef.id = :categoria", { categoria });
    if (tipo) query.andWhere("product.productType = :tipo", { tipo });
    if (proveedor) query.andWhere("supplier.id = :proveedor", { proveedor });   // C4: la orden de compra
    // Lo que se vende tal cual en la caja: ni base ni ingrediente de pedidos, ni con variantes.
    if (solo_venta_directa === 'true') {
        query.andWhere("(categoryRef.behavior = 'standalone' OR categoryRef.behavior IS NULL)")
            .andWhere("NOT EXISTS (SELECT 1 FROM product_variants pv WHERE pv.product_id = product.id AND pv.is_active = true)");
    }
    if (estado === 'activos') query.andWhere("product.isActive = true");
    if (estado === 'inactivos') query.andWhere("product.isActive = false");

    if (category && category !== 'Todas las Categorías') {
        query.andWhere("product.category = :category", { category });
    }

    if (soldByWeight !== undefined) {
        query.andWhere("product.soldByWeight = :soldByWeight", { soldByWeight: soldByWeight === 'true' });
    }

    query.orderBy("product.name", "ASC");

    query.addOrderBy("product.id", "ASC");   // para que la página siguiente no repita ni salte

    if (page && limit) {
        const porPagina = Math.min(MAX_POR_PAGINA, Math.max(1, parseInt(limit) || 50));
        const pagina = Math.max(1, parseInt(page) || 1);
        query.skip((pagina - 1) * porPagina).take(porPagina);

        const [products, total] = await query.getManyAndCount();
        return {
            products,
            total,
            hayMas: pagina * porPagina < total,
            pagination: {
                currentPage: pagina,
                totalPages: Math.ceil(total / porPagina),
                totalProducts: total,
                limit: porPagina
            }
        };
    }

    const products = await query.getMany();
    return { products, pagination: null };
};

export const fetchProductByCode = async (code) => {
    return await productRepository.findOne({
        where: { code, isActive: true },
        relations: ["supplier"]
    });
};

/**
 * Qué es un código escaneado, en el orden en que la caja lo resuelve.
 *
 *   activo      un producto activo con ese código: se cobra solo.
 *   alias       un producto activo que la factura conoce con ese EAN (el
 *               fabricante cambió el código). Sólo con pack 1: si el EAN es el
 *               de la caja y se vende la unidad, cobrarlo como unidad sería
 *               peor que preguntar.
 *   pendiente   nació de factura (o está inactivo) con ese código: la cajera
 *               confirma "¿Es…?" y pone el precio.
 *   cobrado     ya se vendió antes como Venta Rápida: vuelve con el último
 *               nombre y precio, para que la cajera sólo apriete Enter.
 *   desconocido nada de lo anterior: "Producto no encontrado" con precio.
 */
export const scanCode = async (code) => {
    // Activo, alias y pendiente los resuelve la base (buscar_producto_por_codigo,
    // migration_v21), con las mismas reglas para la caja y para Consultas: el
    // código con o sin el 0 inicial (EAN-13 contra UPC-A, cada lector lo manda
    // distinto) y el EAN de factura sólo con pack 1 y si es uno solo.
    const [hallado] = await AppDataSource.query(`SELECT producto, tipo FROM buscar_producto_por_codigo($1)`, [code]);
    if (hallado?.tipo === "activo" || hallado?.tipo === "alias") {
        return { tipo: hallado.tipo, producto: await fetchProductById(hallado.producto) };
    }
    if (hallado?.tipo === "pendiente") {
        const [pendiente] = await AppDataSource.query(
            `SELECT id, name, code FROM products WHERE id = $1`, [hallado.producto]);
        const [ultima] = await AppDataSource.query(
            `SELECT si.price_at_sale FROM sale_items si JOIN sales s ON s.id = si.sale_id
              WHERE si.product_id = $1 ORDER BY s.sale_date DESC LIMIT 1`, [pendiente.id]);
        return {
            tipo: "pendiente",
            producto: { id: pendiente.id, name: pendiente.name, code: pendiente.code },
            precio: ultima ? Number(ultima.price_at_sale) : null,
        };
    }

    const [cobrado] = await AppDataSource.query(
        `SELECT si.price_at_sale, si.product_name_cache FROM sale_items si
           JOIN sales s ON s.id = si.sale_id
          WHERE si.scanned_code = $1 ORDER BY s.sale_date DESC LIMIT 1`, [code]);
    if (cobrado) {
        return { tipo: "cobrado", nombre: cobrado.product_name_cache, precio: Number(cobrado.price_at_sale) };
    }

    return { tipo: "desconocido" };
};

export const fetchProductById = async (id) => {
    return await productRepository.findOne({
        where: { id },
        relations: ["supplier"]
    });
};

/** C2. Una fila de la lista, como la trae GET /products: para cambiarla sin recargar la lista. */
export const fetchProductRow = async (id) => productRepository.createQueryBuilder("product")
    .leftJoinAndSelect("product.supplier", "supplier")
    .leftJoinAndSelect("product.variants", "variants")
    .leftJoinAndSelect("product.categoryRef", "categoryRef")
    .where("product.id = :id", { id })
    .getOne();

/**
 * C1. Los totales de arriba del Inventario, contados en SQL y no de la lista:
 * la lista llega por partes. Sobre lo que se vende tal cual (como la lista).
 */
export const resumenInventario = async () => {
    const [r] = await AppDataSource.query(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE p.is_active)::int AS activos,
                COUNT(*) FILTER (WHERE p.stock <= 0)::int AS sin_stock,
                COUNT(*) FILTER (WHERE p.stock > 0 AND p.fecha_vencimiento IS NOT NULL
                                   AND p.fecha_vencimiento <= now() + interval '30 days')::int AS por_vencer
           FROM products p
           LEFT JOIN categories c ON c.id = p.category_id
          WHERE (c.behavior = 'standalone' OR c.behavior IS NULL)
            AND NOT EXISTS (SELECT 1 FROM product_variants pv WHERE pv.product_id = p.id AND pv.is_active)`);
    return { total: r.total, activos: r.activos, sinStock: r.sin_stock, porVencer: r.por_vencer };
};

/** C3. Lo mismo para el catálogo de pedidos: bases, ingredientes y lo que tiene variantes. */
export const resumenCatalogo = async () => {
    const [r] = await AppDataSource.query(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE c.behavior = 'base')::int AS bases,
                COUNT(*) FILTER (WHERE c.behavior = 'ingredient')::int AS ingredientes,
                COUNT(*) FILTER (WHERE p.is_active)::int AS activos,
                coalesce(array_agg(DISTINCT p.category_id) FILTER (WHERE p.category_id IS NOT NULL AND EXISTS (
                    SELECT 1 FROM product_variants pv WHERE pv.product_id = p.id AND pv.is_active)), '{}') AS con_variantes
           FROM products p
           LEFT JOIN categories c ON c.id = p.category_id
          WHERE c.behavior IN ('base', 'ingredient')
             OR EXISTS (SELECT 1 FROM product_variants pv WHERE pv.product_id = p.id AND pv.is_active)`);
    return { total: r.total, bases: r.bases, ingredientes: r.ingredientes, activos: r.activos, categoriasConVariantes: r.con_variantes };
};

export const updateProduct = async (id, updateData, userId = null) => {
    const product = await productRepository.findOneBy({ id });
    if (!product) throw new Error('Producto no encontrado');
    const stockAntes = Number(product.stock) || 0;
    const precioAntes = Number(product.sellingPrice) || 0;

    const { costPrice, sellingPrice, recalculatePrice, category, ...restData } = updateData;

    const costEnviado = aNumeroONulo(costPrice);
    const precioEnviado = aNumeroONulo(sellingPrice);

    // Si no vino un valor nuevo, se mantiene el actual (que puede ser NULL).
    let finalCost = costEnviado !== null ? costEnviado : (product.costPrice ?? null);
    let finalPrice = precioEnviado !== null ? precioEnviado : aNumeroONulo(product.sellingPrice) ?? 0;

    // El precio se recalcula desde el costo sólo si lo piden explícitamente.
    // Nunca al revés: ver el comentario en createProduct.
    if (recalculatePrice && finalCost !== null && finalCost > 0) {
        const calculado = calculateSellingPrice(finalCost, category || product.category);
        if (calculado !== null) finalPrice = calculado;
    }

    // La procedencia sólo cambia si alguien escribió un costo distinto a mano.
    let costSource = product.costSource ?? null;
    if (costEnviado !== null && costEnviado !== (product.costPrice ?? null)) {
        costSource = 'manual';
    }

    // Precio y stock no se guardan acá: van por fijar_precio y fijar_stock
    // (migration_v21), las mismas que usa Consultas. Bloquean la fila, así que
    // un ajuste no pisa una venta que está pasando, y dejan el rastro: el
    // movimiento con el antes y el después, y el cambio de precio en «Cambiar
    // etiquetas» (con la regla de costo_ref de siempre: el costo de factura de
    // hoy, o nada si el costo no es de factura).
    const stockEnviado = aNumeroONulo(restData.stock);
    delete restData.stock;
    productRepository.merge(product, {
        ...restData,
        category: category || product.category,
        costPrice: finalCost,
        costSource,
        supplier: updateData.supplierId ? { id: updateData.supplierId } :
            (updateData.supplierId === null ? null : product.supplier) // Handle explicit null to unlink
    });
    // save() compara contra la fila actual y escribe lo distinto: con el stock
    // leído al abrir la ficha, una venta de entremedio se perdía. Sin estos dos
    // valores en el objeto, save() no los toca.
    delete product.stock;
    delete product.sellingPrice;

    try {
        await AppDataSource.transaction(async (m) => {
            await m.save(Product, product);
            if (Math.abs(finalPrice - precioAntes) > 0.001) {
                await m.query(`SELECT fijar_precio($1, $2, $3, false)`, [id, finalPrice, userId]);
            }
            if (stockEnviado !== null && Math.abs(stockEnviado - stockAntes) > 0.0005) {
                await m.query(`SELECT fijar_stock($1, $2, 'ajuste', NULL, $3)`, [id, stockEnviado, userId]);
            }
        });
    } catch (err) {
        // Lo que las funciones rechazan (un stock negativo, decimales en un
        // producto por unidad, un precio de $0) es un error de quien lo escribió.
        if (err.code === '22023') {
            throw Object.assign(new Error(err.message.replace(/^fijar_(stock|precio): /, '')), { statusCode: 400 });
        }
        throw err;
    }
    return await fetchProductById(id);
};

export const toggleProductStatus = async (id) => {
    const product = await productRepository.findOneBy({ id });
    if (!product) throw new Error('Producto no encontrado');

    const newStatus = !product.isActive;

    if (newStatus && parseFloat(product.stock) <= 0) {
        throw new Error('No se puede activar un producto sin stock.');
    }

    product.isActive = newStatus;
    return await productRepository.save(product);
};

export const fetchLowStockProducts = async () => {
    return await productRepository.find({
        where: {
            stock: LessThanOrEqual(3),
            isActive: true
        },
        order: { stock: "ASC" }
    });
};

export const fetchExpiringSoonProducts = async () => {
    return await productRepository.find({
        where: {
            isActive: true,
            stock: MoreThan(0),
            expiryDate: Raw(alias => `${alias} <= NOW() + interval '30 day'`)
        },
        order: { expiryDate: "ASC" }
    });
};

// "En camino" se calcula por CANTIDAD, no por estado.
//
// Antes filtraba por status IN ('ordenado','recibido_parcial','pagado_parcial'),
// y 'recibido_parcial' no lo escribe nadie: purchaseOrder.service.js pone
// siempre 'recibido' apenas entra algo. Un pedido del que llegó la mitad salía
// de "en camino" llevándose la otra mitad.
export const fetchOnOrderProducts = async () => productosEnCamino();