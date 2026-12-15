import { AppDataSource } from "../config/dataSource.js";
import { Product } from "../entities/product.entity.js";
import { validateAdminCredentials } from "./auth.service.js"; // Reutilizamos tu servicio de Auth
import { logAction } from "./log.service.js";
import { In } from "typeorm";
import { registerMovement } from "./stockMovement.service.js";
import { getSetting } from "./config.service.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const errorDeSalida = (mensaje) => Object.assign(new Error(mensaje), { statusCode: 400 });

/**
 * El motivo del movimiento de stock. Consumo de la casa o del negocio y lo que
 * se lleva producción no son merma: el reporte de merma (profitReport) los
 * contaba como pérdida, y la reposición no veía lo que consume producción.
 */
const MOTIVO_MOVIMIENTO = { produccion: 'produccion', casa: 'consumo', negocio: 'consumo' };

export const processInventoryOut = async (data, userId, userName) => {
    const { items, payment_method: reason, adminRut, adminPassword, adminBarcode } = data;

    // Antes que la autorización: lo que no es un producto (una Venta Rápida, algo
    // escaneado sin ficha) llegaba a Postgres y volvía "invalid input syntax for type uuid".
    if (!Array.isArray(items) || items.length === 0) throw errorDeSalida('No hay productos para sacar.');
    if (items.some((item) => !UUID.test(String(item.product_id)) || !(Number(item.quantity) > 0))) {
        throw errorDeSalida('Hay productos que no se pueden sacar del inventario (venta rápida o sin ficha). Quítelos del carro.');
    }

    // 1. Verificación de Administrador (Obligatorio para sacar mercadería)
    const admin = await validateAdminCredentials({ adminRut, adminPassword, adminBarcode });

    const queryRunner = AppDataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
        // 2. Obtener productos para validar stock y calcular costo
        const productIds = items.map(item => item.product_id);
        
        // Bloqueamos las filas de productos para evitar condiciones de carrera (Pessimistic Write)
        const products = await queryRunner.manager.find(Product, {
            where: { id: In(productIds) },
            lock: { mode: "pessimistic_write" } 
        });

        const productMap = new Map(products.map(p => [p.id, p]));
        let totalCost = 0;
        // Los productos sin costo conocido no suman al total, pero quedan contados:
        // un total incompleto que se presenta como completo es peor que uno anotado.
        let itemsSinCosto = 0;

        // 3. Validaciones de Stock
        for (const item of items) {
            const product = productMap.get(item.product_id);
            
            if (!product) {
                throw new Error(`Producto con ID ${item.product_id} no encontrado.`);
            }
            
            // Como la venta, sin exigir el stock del sistema (casi nunca calza):
            // si el producto está en el mesón, se puede sacar. No baja de 0.
            const currentStock = parseFloat(product.stock);

            // El costo puede ser desconocido (NULL). parseFloat(null) devuelve NaN
            // y contaminaría el total en silencio hasta persistirlo en el log.
            if (product.costPrice === null || product.costPrice === undefined) {
                itemsSinCosto += 1;
            } else {
                totalCost += parseFloat(product.costPrice) * item.quantity;
            }

            // Actualizamos el objeto producto (TypeORM detectará los cambios)
            const newStock = Math.max(0, currentStock - item.quantity);
            product.stock = newStock;
            
            // Desactivar al llegar a 0 dejaba al producto fuera de las
            // recomendaciones de compra justo cuando más falta hacía, porque
            // replenishment filtra por isActive. Ahora es configurable y viene
            // apagado por defecto.
            if (newStock <= 0 && getSetting('deactivate_on_zero_stock')) {
                product.isActive = false;
            }
            
            // Guardamos dentro de la transacción
            await queryRunner.manager.save(Product, product);

            // Registrar movimiento de stock
            await registerMovement(
                item.product_id,
                -item.quantity,
                MOTIVO_MOVIMIENTO[reason] || 'merma',
                null, // reference_id (no aplica para salida manual directamente)
                userId, // employee_id
                reason, // notes: motivo de la merma
                queryRunner.manager
            );
        }

        // 4. Registrar Auditoría (Log)
        const adminFullName = `${admin.firstName} ${admin.lastName || ''}`.trim();
        const avisoSinCosto = itemsSinCosto > 0
            ? ` (${itemsSinCosto} ${itemsSinCosto === 1 ? 'producto sin costo conocido, no incluido' : 'productos sin costo conocido, no incluidos'})`
            : '';
        const logDetails = `Salida de inventario por motivo '${reason}' costo total $${Math.round(totalCost).toLocaleString('es-CL')}${avisoSinCosto}. Autorizado por: ${adminFullName}.`;
        
        // Pasamos el manager para que el log sea parte de la misma transacción
        await logAction(userId, userName, 'INVENTORY_OUT', logDetails, queryRunner.manager);

        await queryRunner.commitTransaction();
        return { message: "Salida de inventario procesada correctamente." };

    } catch (err) {
        await queryRunner.rollbackTransaction();
        throw err;
    } finally {
        await queryRunner.release();
    }
};