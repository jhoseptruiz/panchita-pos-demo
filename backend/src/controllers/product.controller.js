import * as productService from '../services/product.service.js';
import { logAction } from '../services/log.service.js';

import * as recipeService from '../services/recipe.service.js';
import { datosPorCodigo } from '../services/off.service.js';
import { calculateSellingPrice, estimateCostFromPrice, getEffectivePricing } from '../services/price.service.js';

/**
 * Calcula precio/costo con la lógica central de la app.
 *
 * Existe para que el frontend deje de replicar la fórmula: la tenía duplicada
 * en ProductFormModal, con su propio 1.40/1.50/1.19, y había que mantener las
 * dos fuentes sincronizadas a mano.
 */
export const calculatePrice = async (req, res, next) => {
    try {
        const { costPrice, sellingPrice, categoryId } = req.body || {};
        const tieneCosto = costPrice !== undefined && costPrice !== null && costPrice !== '';
        const tienePrecio = sellingPrice !== undefined && sellingPrice !== null && sellingPrice !== '';

        res.json({
            ...getEffectivePricing(categoryId),
            sellingPrice: tieneCosto ? calculateSellingPrice(costPrice, categoryId) : null,
            // Referencia para mostrar en pantalla. NO se persiste: despejar el
            // costo desde el precio es inventarlo.
            costEstimate: tienePrecio ? estimateCostFromPrice(sellingPrice, categoryId) : null,
        });
    } catch (err) {
        next(err);
    }
};

export const createProduct = async (req, res, next) => {
    try {
        // Espera datos en camelCase: { name, costPrice, supplierId... }
        const newProduct = await productService.createProduct(req.body);

        // Registrar creación de producto
        await logAction(req.user.id, req.user.name, 'PRODUCT_CREATE', `Creó producto: ${newProduct.name}`);

        res.status(201).json(newProduct);
    } catch (err) {
        if (err.code === '23505') {
            return res.status(409).json({ message: 'El código de barras ya está en uso.' });
        }
        next(err);
    }
};

export const getAllProducts = async (req, res, next) => {
    try {
        const result = await productService.fetchAllProducts(req.query);

        // Si hay paginación, el servicio devuelve { products, pagination }
        // Si no, devuelve { products, pagination: null }
        if (result.pagination) {
            res.json(result);
        } else {
            res.json({ products: result.products, pagination: null });
        }
    } catch (err) {
        next(err);
    }
};

/** C1. Los totales de arriba del Inventario. */
export const getResumen = async (req, res, next) => {
    try {
        res.json(req.query.catalogo === 'true' ? await productService.resumenCatalogo() : await productService.resumenInventario());
    } catch (err) {
        next(err);
    }
};

/** C2. Una fila de la lista, para actualizarla en su lugar después de editar. */
export const getProductRow = async (req, res, next) => {
    try {
        if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) return res.status(400).json({ message: 'Producto no válido.' });
        const p = await productService.fetchProductRow(req.params.id);
        if (!p) return res.status(404).json({ message: 'Producto no encontrado.' });
        res.json(p);
    } catch (err) {
        next(err);
    }
};

/** G7. Nombre, marca y tamaño por código de barras (Open Food Facts), para el alta. */
export const getDatosPorCodigo = async (req, res, next) => {
    try {
        const datos = await datosPorCodigo(req.params.code);
        // Sin red o sin respuesta en 2 s: se sigue como siempre, sin datos.
        res.json(datos ?? { encontrado: false, sinRespuesta: true });
    } catch (err) {
        next(err);
    }
};

export const getProductByCode = async (req, res, next) => {
    try {
        const product = await productService.fetchProductByCode(req.params.code);
        if (!product) {
            return res.status(404).json({ message: 'Producto no encontrado o inactivo.' });
        }
        res.json(product);
    } catch (err) {
        next(err);
    }
};

// La caja escanea siempre por acá: nunca contesta 404, porque un código
// desconocido no es un error sino una venta que todavía no tiene producto.
export const scanProduct = async (req, res, next) => {
    try {
        res.json(await productService.scanCode(String(req.params.code).trim()));
    } catch (err) {
        next(err);
    }
};

export const updateProduct = async (req, res, next) => {
    try {
        // Cargar producto viejo para comparar diferencias
        const oldProduct = await productService.fetchProductById(req.params.id);

        // req.body debe venir en camelCase
        const updatedProduct = await productService.updateProduct(req.params.id, req.body, req.user?.id ?? null);

        // Registrar actualización de producto SOLO si hay cambios reales
        if (oldProduct) {
            const changes = [];
            if (oldProduct.name !== updatedProduct.name) changes.push(`nombre a '${updatedProduct.name}'`);
            if (parseFloat(oldProduct.stock) !== parseFloat(updatedProduct.stock)) changes.push(`stock a ${updatedProduct.stock}`);
            if (parseFloat(oldProduct.sellingPrice) !== parseFloat(updatedProduct.sellingPrice)) changes.push(`precio a $${Math.round(updatedProduct.sellingPrice).toLocaleString('es-CL')}`);
            // Con costos nullable, comparar con parseFloat daba NaN !== NaN = true
            // y registraba un cambio de costo en cada edición.
            const costoAntes = oldProduct.costPrice ?? null;
            const costoDespues = updatedProduct.costPrice ?? null;
            if (costoAntes !== costoDespues) {
                changes.push(costoDespues === null
                    ? 'costo borrado (queda desconocido)'
                    : (costoAntes === null
                        ? `costo registrado por primera vez: $${Math.round(costoDespues).toLocaleString('es-CL')}`
                        : `costo a $${Math.round(costoDespues).toLocaleString('es-CL')}`));
            }
            if (oldProduct.category !== updatedProduct.category) changes.push(`categoría a '${updatedProduct.category}'`);
            if (oldProduct.code !== updatedProduct.code) changes.push(`código a '${updatedProduct.code || 'sin código'}'`);

            if (changes.length > 0) {
                const logDetails = `Editó producto '${oldProduct.name}'. Cambios: ${changes.join(', ')}`;
                await logAction(req.user.id, req.user.name, 'PRODUCT_UPDATE', logDetails);
            }
        }

        res.json(updatedProduct);
    } catch (err) {
        if (err.code === '23505') {
            return res.status(409).json({ message: 'El código de barras ya pertenece a otro producto.' });
        }
        if (err.message === 'Producto no encontrado') {
            return res.status(404).json({ message: err.message });
        }
        next(err);
    }
};

export const toggleStatus = async (req, res, next) => {
    try {
        const product = await productService.toggleProductStatus(req.params.id);
        res.json(product);
    } catch (err) {
        if (err.message.includes('sin stock')) return res.status(400).json({ message: err.message });
        if (err.message.includes('no encontrado')) return res.status(404).json({ message: err.message });
        next(err);
    }
};

export const getLowStock = async (req, res, next) => {
    try {
        const products = await productService.fetchLowStockProducts();
        res.json(products);
    } catch (err) { next(err); }
};

export const getExpiringSoon = async (req, res, next) => {
    try {
        const products = await productService.fetchExpiringSoonProducts();
        res.json(products);
    } catch (err) { next(err); }
};

export const getOnOrder = async (req, res, next) => {
    try {
        const ids = await productService.fetchOnOrderProducts();
        res.json(ids);
    } catch (err) { next(err); }
};

export const saveRecipe = async (req, res, next) => {
    try {
        const { ingredients, description } = req.body;
        const recipe = await recipeService.saveRecipe(req.params.id, ingredients, description);
        res.json(recipe);
    } catch (err) {
        next(err);
    }
};

export const getRecipe = async (req, res, next) => {
    try {
        const recipe = await recipeService.getRecipeByProductId(req.params.id);
        res.json(recipe || { ingredients: [] });
    } catch (err) {
        next(err);
    }
};
// --- REPLENISHMENT ENDPOINT ---
export const getReplenishmentRecommendationsHandler = async (req, res) => {
    try {
        const { supplierId } = req.query;
        // Import dynamically to avoid circular deps if any, or just standard import
        const { getReplenishmentRecommendations } = await import("../services/replenishment.service.js");
        const recommendations = await getReplenishmentRecommendations(supplierId);
        res.status(200).json(recommendations);
    } catch (error) {
        console.error("Error calculating recommendations:", error);
        res.status(500).json({ message: "Error al calcular recomendaciones de reposición" });
    }
};
