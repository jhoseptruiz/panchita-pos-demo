// Cálculo de precios. Ningún número de negocio vive acá: el margen sale de la
// categoría (o del default global) y el IVA de settings. Ver config.service.js.
//
// Antes de migration_v7 esto tenía 1.40, 1.50 y 1.19 quemados, más una rama
// para 'Frutas y Verduras' — una categoría que no existe entre las 21 reales del
// negocio, así que nunca se ejecutaba y el 100% de los productos recibía 40%.
import { getSetting, getMarginPct, getPriceMode } from "./config.service.js";

const aNumeroONulo = (valor) => {
  if (valor === null || valor === undefined || valor === "") return null;
  const n = parseFloat(valor);
  return Number.isFinite(n) ? n : null;
};

/**
 * Precio de venta a partir del costo neto.
 * @param {number|string|null} costPrice - costo neto (sin IVA)
 * @param {string} [categoria] - id de categoría (preferido) o su nombre
 * @returns {number|null} precio con IVA, o null si no hay costo con el que calcular
 */
export const calculateSellingPrice = (costPrice, categoria) => {
  const cost = aNumeroONulo(costPrice);
  // Sin costo no hay precio calculable. Devolver 0 sería inventar un dato.
  if (cost === null || cost <= 0) return null;

  const margen = getMarginPct(categoria) / 100;
  const iva = getSetting("tax_rate") / 100;

  // Math.ceil para no dejar decimales en el precio de vitrina.
  return Math.ceil(cost * (1 + margen) * (1 + iva));
};

/**
 * Costo despejado del precio. **Es una estimación, no una medición.**
 *
 * No debe persistirse nunca: fue exactamente esta operación la que dejó 689 de
 * 779 productos con un costo inventado, y con ella cualquier reporte de margen
 * devuelve el margen configurado por construcción, pase lo que pase en el negocio.
 * Sirve sólo para mostrarle una referencia a quien está cargando un producto.
 */
export const estimateCostFromPrice = (sellingPrice, categoria) => {
  const price = aNumeroONulo(sellingPrice);
  if (price === null || price <= 0) return null;

  const margen = getMarginPct(categoria) / 100;
  const iva = getSetting("tax_rate") / 100;

  return price / ((1 + margen) * (1 + iva));
};

export const getEffectivePricing = (categoria) => ({
  marginPct: getMarginPct(categoria),
  taxRate: getSetting("tax_rate"),
  priceMode: getPriceMode(categoria),
});
