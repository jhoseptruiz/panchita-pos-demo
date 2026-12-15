import { AppDataSource } from "../config/dataSource.js";
import { Product } from "../entities/product.entity.js";
import { getSetting } from "./config.service.js";
import { obtenerPendientePorProducto } from "./pendiente.service.js";

const productRepository = AppDataSource.getRepository(Product);

/**
 * Demanda diaria de TODOS los productos, en una sola consulta agregada.
 *
 * Antes esto era una consulta por producto (663 consultas con joins por
 * request) que ademas cargaba las ventas completas a memoria para sumarlas en
 * JavaScript.
 *
 * De donde sale la demanda:
 *   - `stock_movements` filtrado por reason es la fuente correcta, porque
 *     incluye el consumo de insumos por receta ('produccion'), no solo la venta.
 *   - Pero esa tabla nace con migration_v6 y arranca vacia. Mientras no tenga
 *     historial se cae a `sale_items`, que tiene un ano de datos.
 *   - No se suman las dos: la venta registra movimiento ('venta') ademas de la
 *     linea de venta, asi que sumarlas contaria doble.
 *
 * 'merma' queda fuera a proposito: es perdida, no demanda. Se mide aparte.
 *
 * @returns {Promise<Map<string, {avgDaily:number, maxDaily:number}>>}
 */
const obtenerDemandaPorProducto = async (diasVentana) => {
    const desde = new Date();
    desde.setDate(desde.getDate() - diasVentana);

    // ¿stock_movements cubre TODA la ventana, o recién está empezando?
    //
    // Ojo con la respuesta fácil: "usar movimientos si hay alguno" es un error.
    // El día que el módulo se instale habrá un puñado de movimientos y un año
    // de sale_items, y el motor se quedaría sin demanda justo al arrancar,
    // durante toda la ventana de análisis. Se cambia de fuente recién cuando
    // los movimientos alcanzan hacia atrás hasta el inicio de la ventana.
    const [{ desde_movimientos: primerMovimiento }] = await AppDataSource.query(
        `SELECT MIN(created_at) AS desde_movimientos FROM stock_movements
          WHERE quantity_change < 0 AND reason IN ('venta','produccion')`
    );
    const cubreLaVentana = primerMovimiento !== null && new Date(primerMovimiento) <= desde;

    const sql = cubreLaVentana
        ? `WITH por_dia AS (
               SELECT product_id, date_trunc('day', created_at) AS dia,
                      SUM(-quantity_change) AS qty
                 FROM stock_movements
                WHERE created_at >= $1 AND quantity_change < 0
                  AND reason IN ('venta','produccion')
                GROUP BY 1, 2)
           SELECT product_id, SUM(qty)::float AS total, MAX(qty)::float AS max_dia
             FROM por_dia GROUP BY product_id`
        : `WITH por_dia AS (
               SELECT si.product_id, date_trunc('day', s.sale_date) AS dia,
                      SUM(si.quantity) AS qty
                 FROM sale_items si
                 JOIN sales s ON s.id = si.sale_id
                WHERE s.sale_date >= $1
                GROUP BY 1, 2)
           SELECT product_id, SUM(qty)::float AS total, MAX(qty)::float AS max_dia
             FROM por_dia GROUP BY product_id`;

    const filas = await AppDataSource.query(sql, [desde]);

    const mapa = new Map();
    for (const f of filas) {
        mapa.set(f.product_id, {
            avgDaily: f.total / diasVentana,
            maxDaily: f.max_dia,
        });
    }
    mapa.fuente = cubreLaVentana ? "stock_movements" : "sale_items";
    return mapa;
};

/**
 * Recomendaciones de reposicion por punto de reorden (ROP) y cantidad (Q).
 *
 * Todos los parametros salen de settings; antes estaban quemados (30 dias de
 * ventana, 4x/3x de anomalia, tope de 30 dias de colchon, lead time 2, ciclo 7).
 */
export const getReplenishmentRecommendations = async (supplierId) => {
    const diasVentana = getSetting("analysis_window_days");
    const factorAnomalia = getSetting("anomaly_factor");
    const topeAnomalia = getSetting("anomaly_cap");
    const topeColchonDias = getSetting("safety_stock_cap_days");
    const leadTimeDefault = getSetting("default_lead_time");
    const cicloDefault = getSetting("default_order_cycle");

    const demanda = await obtenerDemandaPorProducto(diasVentana);

    // Lo ya pedido y no recibido. Sin esto se recomienda de nuevo lo que ya
    // viene en camino, y se pide el doble.
    const pendiente = await obtenerPendientePorProducto();

    const query = productRepository.createQueryBuilder("product")
        .leftJoinAndSelect("product.supplier", "supplier")
        // isActive se sigue respetando porque es la baja logica del catalogo
        // (toggleProductStatus). Lo que se corrigio es la causa del bug: el
        // inventario ya no desactiva solo al llegar a stock 0, y migration_v8
        // reactivo los que habian quedado apagados por esa razon.
        .where("product.isActive = :isActive", { isActive: true });

    if (supplierId) {
        query.andWhere("supplier.id = :supplierId", { supplierId });
    }

    const products = await query.getMany();
    const recommendations = [];

    for (const product of products) {
        try {
            const leadTime = parseFloat(product.supplier?.leadTime) || leadTimeDefault;
            const orderCycle = parseFloat(product.supplier?.orderCycle) || cicloDefault;
            const baseSafetyStock = parseFloat(product.safetyStock) || 5;
            const currentStock = parseFloat(product.stock) || 0;
            const enCamino = pendiente.get(product.id) || 0;
            // Lo que hay para cubrir la demanda no es lo que está en góndola:
            // es eso más lo que ya viene.
            const stockDisponible = currentStock + enCamino;

            const { avgDaily: dailyUsage = 0, maxDaily = 0 } = demanda.get(product.id) || {};

            // Sin demanda medible no hay nada que recomendar. Ojo: mientras la
            // caja siga vendiendo casi todo como generico, la mayoria del
            // catalogo cae aca. Se destraba cuando se escanee el producto.
            if (dailyUsage === 0) continue;

            // Filtrar picos: un dia muy por encima del promedio suele ser una
            // venta por mayor, no demanda habitual. Se recorta para no inflar
            // el colchon de seguridad.
            let adjustedMaxDaily = maxDaily;
            if (maxDaily > dailyUsage * factorAnomalia) {
                adjustedMaxDaily = dailyUsage * topeAnomalia;
            }

            // Colchon dinamico: (venta maxima - venta promedio) x lead time
            let calculatedSafetyStock = (adjustedMaxDaily - dailyUsage) * leadTime;

            // Freno de mano: el colchon nunca supera lo que se vende en N dias.
            const maxAllowedSafetyStock = dailyUsage * topeColchonDias;
            if (calculatedSafetyStock > maxAllowedSafetyStock) {
                calculatedSafetyStock = maxAllowedSafetyStock;
            }
            if (calculatedSafetyStock <= 0) {
                calculatedSafetyStock = baseSafetyStock;
            }

            const reorderPoint = (dailyUsage * leadTime) + calculatedSafetyStock;
            if (stockDisponible > reorderPoint) continue;

            const projectedDemand = dailyUsage * (leadTime + orderCycle);
            const quantityToOrder = Math.ceil(
                (projectedDemand + calculatedSafetyStock) - stockDisponible
            );
            if (quantityToOrder <= 0) continue;

            recommendations.push({
                product,
                productId: product.id,
                productName: product.name,
                currentStock,
                enCamino,
                dailyUsage: parseFloat(dailyUsage.toFixed(2)),
                reorderPoint: parseFloat(reorderPoint.toFixed(2)),
                quantityToOrder,
                demandSource: demanda.fuente,
                reason: enCamino > 0
                    ? `Stock (${currentStock}) + en camino (${enCamino}) <= ROP (${reorderPoint.toFixed(1)})`
                    : `Stock (${currentStock}) <= ROP (${reorderPoint.toFixed(1)})`,
            });
        } catch (err) {
            console.error(`Error calculando reposicion para ${product.name} (${product.id}):`, err);
        }
    }

    return recommendations;
};
