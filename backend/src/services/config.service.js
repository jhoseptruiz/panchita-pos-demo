// Configuración de negocio viva en la base de datos, cacheada en memoria.
//
// Por qué una caché: price.service se llama en cada cálculo de precio y en cada
// alta de producto. Ir a la BD por el IVA y por el margen en cada llamada sale
// caro y obligaría a volver async media docena de servicios. La caché se carga
// al arrancar y se refresca cada vez que alguien guarda un setting o una categoría.
import { AppDataSource } from "../config/dataSource.js";
import { Setting } from "../entities/setting.entity.js";
import { Category } from "../entities/category.entity.js";

// Respaldo si la BD todavía no tiene la clave: son los mismos valores que
// estaban quemados en el código antes de migration_v7, así que el sistema se
// comporta igual que siempre aunque la migración no haya corrido.
const RESPALDO = {
  tax_rate: 19,
  default_margin_pct: 40,
  analysis_window_days: 30,
  anomaly_factor: 4,
  anomaly_cap: 3,
  safety_stock_cap_days: 30,
  deactivate_on_zero_stock: false,
  default_lead_time: 2,
  default_order_cycle: 7,
};

const BOOLEANOS = new Set(["deactivate_on_zero_stock"]);

let cache = null;

const aNumero = (valor, respaldo) => {
  const n = Number(valor);
  return Number.isFinite(n) ? n : respaldo;
};

const aBooleano = (valor) =>
  valor === true || valor === "true" || valor === 1 || valor === "1";

/** Relee settings y categorías desde la BD. Llamar al arrancar y tras cada escritura. */
export const refreshConfig = async () => {
  const settings = {};
  for (const fila of await AppDataSource.getRepository(Setting).find()) {
    settings[fila.key] = fila.value;
  }

  const porId = new Map();
  const porNombre = new Map();
  for (const c of await AppDataSource.getRepository(Category).find()) {
    const dato = { id: c.id, name: c.name, marginPct: c.marginPct, priceMode: c.priceMode };
    porId.set(c.id, dato);
    porNombre.set(c.name, dato);
  }

  cache = { settings, porId, porNombre };
  return cache;
};

export const invalidateConfig = refreshConfig;

/** Lectura síncrona de un parámetro global, ya tipado. */
export const getSetting = (clave) => {
  const respaldo = RESPALDO[clave];
  const crudo = cache?.settings?.[clave];
  if (crudo === undefined || crudo === null) return respaldo;
  if (BOOLEANOS.has(clave)) return aBooleano(crudo);
  return typeof respaldo === "number" ? aNumero(crudo, respaldo) : crudo;
};

/**
 * Margen en % para una categoría, resolviendo la cascada
 * categoría → settings global. Acepta el id (preferido) o el nombre.
 */
export const getMarginPct = (categoria) => {
  if (categoria) {
    const dato = cache?.porId?.get(categoria) ?? cache?.porNombre?.get(categoria);
    if (dato && dato.marginPct !== null && dato.marginPct !== undefined) {
      return Number(dato.marginPct);
    }
  }
  return getSetting("default_margin_pct");
};

/** 'auto' (calcula con el margen) o 'manual' (respeta el precio sugerido). */
export const getPriceMode = (categoria) => {
  if (!categoria) return "auto";
  const dato = cache?.porId?.get(categoria) ?? cache?.porNombre?.get(categoria);
  return dato?.priceMode || "auto";
};

/** Sólo para tests y diagnóstico. */
export const _getCache = () => cache;
