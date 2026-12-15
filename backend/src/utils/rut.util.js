// backend/src/utils/rut.util.js
// Utilidad para normalización y formateo de RUT chileno

/**
 * Normaliza cualquier formato de RUT a su versión canónica de base de datos: BODY-DV (ej: "12345678-5")
 * - Elimina espacios, puntos y caracteres no válidos.
 * - Convierte la letra 'k' a mayúscula 'K'.
 * - Separa el dígito verificador con un guion.
 */
export const normalizeRut = (rawRut) => {
    if (!rawRut || typeof rawRut !== 'string') return '';
    const clean = rawRut.trim().replace(/[^0-9kK]/g, '').toUpperCase();
    if (clean.length < 2) return clean;

    const body = clean.slice(0, -1);
    const dv = clean.slice(-1);

    return `${body}-${dv}`;
};

/**
 * Formatea un RUT con puntos y guion para visualización estética (ej: "12.345.678-5")
 */
export const formatRutWithDots = (rawRut) => {
    const normalized = normalizeRut(rawRut);
    if (!normalized || !normalized.includes('-')) return normalized;

    const [body, dv] = normalized.split('-');
    const bodyNum = parseInt(body, 10);
    if (isNaN(bodyNum)) return normalized;

    const formattedBody = bodyNum.toLocaleString('es-CL');
    return `${formattedBody}-${dv}`;
};
