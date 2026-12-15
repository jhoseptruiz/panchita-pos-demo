import { AppDataSource } from "../config/dataSource.js";
import { CustomerOrder } from "../entities/customerOrder.entity.js";
import { Product } from "../entities/product.entity.js";
import { StockMovement } from "../entities/stockMovement.entity.js";
import { Recipe } from "../entities/recipe.entity.js";

/**
 * Deduct ingredients based on a recipe without blocking if stock is negative.
 * Generates non-blocking warnings if stock goes below zero.
 */
const deductRecipeIngredients = async (queryRunner, productId, multiplier, reason, employeeId, orderId = null) => {
    const warnings = [];
    const recipe = await queryRunner.manager.findOne(Recipe, { where: { product: { id: productId } }, relations: ["product"] });
    
    if (!recipe || !recipe.ingredients || recipe.ingredients.length === 0) {
        return warnings;
    }

    for (const ingredient of recipe.ingredients) {
        const requiredQty = ingredient.quantity * multiplier;
        const ingProduct = await queryRunner.manager.findOne(Product, { where: { id: ingredient.ingredientId } });
        
        if (!ingProduct) continue;

        const oldStock = Number(ingProduct.stock);
        const newStock = oldStock - requiredQty;
        
        // Descontamos igual aunque quede negativo
        ingProduct.stock = newStock;
        await queryRunner.manager.save(Product, ingProduct);

        // Movimiento de stock
        const stockMove = queryRunner.manager.create(StockMovement, {
            product: { id: ingProduct.id },
            employee: employeeId ? { id: employeeId } : null,
            referenceId: orderId || null,
            reason: reason,
            quantityChange: -requiredQty,
            oldStock: oldStock,
            newStock: newStock,
            notes: `Consumo por receta de ${recipe.product.name}`
        });
        await queryRunner.manager.save(StockMovement, stockMove);

        // Warning si bajó de cero o está bajo el safety stock
        if (newStock < 0) {
            warnings.push(`¡Alerta! Insumo "${ingProduct.name}" quedó con stock negativo (${newStock}).`);
        } else if (newStock <= (Number(ingProduct.safetyStock) || 0)) {
            warnings.push(`Stock bajo para insumo "${ingProduct.name}" (${newStock} restantes).`);
        }
    }
    
    return warnings;
};

/**
 * Producir un pedido de cliente: Descuenta todos los insumos de los productos que tienen receta.
 */
export const produceCustomerOrder = async (orderId, employeeId) => {
    const queryRunner = AppDataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    let allWarnings = [];

    try {
        const order = await queryRunner.manager.findOne(CustomerOrder, {
            where: { id: orderId },
            relations: ["items", "items.productVariant"]
        });

        if (!order) throw new Error("Pedido no encontrado");
        
        if (order.status === 'en_preparacion' || order.status === 'listo_para_entrega' || order.status === 'completado') {
            throw new Error(`El pedido ya fue pasado a producción (Estado: ${order.status})`);
        }

        // 1. Agrupar items por product_id para buscar sus recetas
        // El CustomerOrderItem guarda productVariant (y a través de él sabemos el product, si lo necesitamos)
        // Pero espera, en la Fase 3, los order items guardan `product_variant_id` PERO ¿cómo sabemos el `product_id`?
        // En `CustomerOrderItem` no guardamos `product_id` directamente, está en config.productId o por la variante.
        
        for (const item of order.items) {
            // Extraer productId desde la variante o desde el config (para standalone)
            let productId = null;
            
            if (item.productVariant) {
                // Hay que cargar el product_id de la variante
                // typeorm no trae la relacion anidada por defecto en findOne sin especificar
                const variantDb = await queryRunner.manager.query(
                    `SELECT product_id FROM product_variants WHERE id = $1`, [item.productVariant.id]
                );
                if (variantDb.length > 0) productId = variantDb[0].product_id;
            } else {
                //Standalone item
                if (item.config && item.config.productId) {
                    productId = item.config.productId;
                }
            }

            if (productId) {
                const warnings = await deductRecipeIngredients(
                    queryRunner, 
                    productId, 
                    item.quantity, 
                    'production_order', 
                    employeeId, 
                    orderId
                );
                allWarnings = allWarnings.concat(warnings);
            }
        }

        // Actualizamos estado del pedido
        order.status = 'en_preparacion';
        await queryRunner.manager.save(CustomerOrder, order);

        await queryRunner.commitTransaction();
        return { order, warnings: allWarnings };

    } catch (err) {
        await queryRunner.rollbackTransaction();
        throw err;
    } finally {
        await queryRunner.release();
    }
};

/**
 * Producir para venta en vitrina: Descuenta insumos y AUMENTA el stock del producto elaborado.
 */
export const produceDirectSaleItem = async (productId, variantId, quantity, employeeId) => {
    const queryRunner = AppDataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    let allWarnings = [];

    try {
        const product = await queryRunner.manager.findOne(Product, { where: { id: productId } });
        if (!product) throw new Error("Producto elaborado no encontrado");

        // Descontar insumos
        const warnings = await deductRecipeIngredients(
            queryRunner, 
            productId, 
            quantity, 
            'production_vitrina', 
            employeeId, 
            null
        );
        allWarnings = allWarnings.concat(warnings);

        // Aumentar stock del producto elaborado
        const oldStock = Number(product.stock);
        const newStock = oldStock + Number(quantity);
        product.stock = newStock;
        await queryRunner.manager.save(Product, product);

        // Movimiento de stock de aumento
        const stockMove = queryRunner.manager.create(StockMovement, {
            product: { id: product.id },
            employee: employeeId ? { id: employeeId } : null,
            reason: 'production_vitrina',
            quantityChange: quantity,
            oldStock: oldStock,
            newStock: newStock,
            notes: `Producción para vitrina`
        });
        await queryRunner.manager.save(StockMovement, stockMove);

        await queryRunner.commitTransaction();
        return { product, warnings: allWarnings };

    } catch (err) {
        await queryRunner.rollbackTransaction();
        throw err;
    } finally {
        await queryRunner.release();
    }
};
