// Costeo de productos elaborados a partir de su receta.
//
// ⚠️ Esto NO existía. La auditoría del 02/09 daba por cubierto el costeo de
// elaborados, pero `recipe.service.js` y `production.service.js` no tenían una
// sola referencia a costo: las recetas guardaban ingredientes y la producción
// consumía stock, pero el costo del elaborado nunca se derivaba de sus insumos.
//
// Eso explicaba que Pastelería y Panadería aparecieran con 100% de costos
// inventados: no era descuido de carga, es que no había código que los costeara.
// Y pesa, porque según el análisis financiero del 31/08 la plata buena del
// negocio está justamente ahí y no en la reventa.
import { AppDataSource } from "../config/dataSource.js";

const PROFUNDIDAD_MAX = 5;   // una receta puede usar otro elaborado como insumo

/**
 * Costo de un elaborado = Σ (costo del insumo × cantidad) ÷ rendimiento.
 *
 * Devuelve null si CUALQUIER insumo no tiene costo real. Un costo parcial es
 * tan mentiroso como uno inventado: daría un elaborado "barato" sólo porque
 * falta el precio de la harina.
 */
export const costearReceta = async (productId, manager = AppDataSource, visitados = new Set()) => {
    if (visitados.has(productId)) return { costo: null, motivo: "receta circular" };
    if (visitados.size >= PROFUNDIDAD_MAX) return { costo: null, motivo: "recetas demasiado anidadas" };
    visitados.add(productId);

    const [receta] = await manager.query(
        `SELECT id, COALESCE(NULLIF("yield", 0), 1) AS rendimiento
           FROM recipes WHERE product_id = $1`, [productId]);
    if (!receta) return { costo: null, motivo: "el producto no tiene receta" };

    const insumos = await manager.query(
        `SELECT ri.quantity, p.id, p.name, p.cost_price, p.cost_source
           FROM recipe_ingredients ri
           JOIN products p ON p.id = ri.ingredient_product_id
          WHERE ri.recipe_id = $1`, [receta.id]);
    if (insumos.length === 0) return { costo: null, motivo: "la receta no tiene ingredientes" };

    let total = 0;
    const faltantes = [];
    for (const i of insumos) {
        let costo = i.cost_price;
        // Un insumo con costo estimado no sirve: arrastraría la fórmula.
        if (costo === null || !["factura", "manual", "receta"].includes(i.cost_source)) {
            // Puede ser a su vez un elaborado: se intenta costear en cascada.
            const anidado = await costearReceta(i.id, manager, visitados);
            if (anidado.costo === null) { faltantes.push(i.name); continue; }
            costo = anidado.costo;
        }
        total += Number(costo) * Number(i.quantity);
    }

    if (faltantes.length > 0) {
        return { costo: null, motivo: `sin costo real: ${faltantes.slice(0, 3).join(", ")}`, faltantes };
    }
    return { costo: total / Number(receta.rendimiento), rendimiento: Number(receta.rendimiento) };
};

/** Calcula y guarda el costo de un elaborado. */
export const recostearProducto = async (productId, manager = AppDataSource) => {
    const r = await costearReceta(productId, manager);
    if (r.costo === null) {
        // Se limpia el costo a propósito: mejor "no sé" que un número viejo.
        await manager.query(
            `UPDATE products SET cost_price = NULL, cost_source = NULL
              WHERE id = $1 AND cost_source IS DISTINCT FROM 'manual'`, [productId]);
        return { productId, costo: null, motivo: r.motivo };
    }
    await manager.query(
        `UPDATE products SET cost_price = $1, cost_source = 'receta' WHERE id = $2`,
        [r.costo, productId]);
    return { productId, costo: r.costo };
};

/**
 * Recostea todos los elaborados que usan un insumo. Se dispara cuando una
 * recepción cambia el costo de ese insumo: sin esto, el costo del pan quedaría
 * congelado aunque suba la harina.
 */
export const recostearPorInsumo = async (ingredientProductIds, manager = AppDataSource) => {
    const ids = Array.isArray(ingredientProductIds) ? ingredientProductIds : [ingredientProductIds];
    if (ids.length === 0) return { recosteados: 0, sinCosto: 0 };

    const afectados = await manager.query(
        `SELECT DISTINCT r.product_id
           FROM recipes r
           JOIN recipe_ingredients ri ON ri.recipe_id = r.id
          WHERE ri.ingredient_product_id = ANY($1::uuid[])`, [ids]);

    let recosteados = 0, sinCosto = 0;
    for (const a of afectados) {
        const r = await recostearProducto(a.product_id, manager);
        r.costo === null ? sinCosto++ : recosteados++;
    }
    return { recosteados, sinCosto, afectados: afectados.length };
};
