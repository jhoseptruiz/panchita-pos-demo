// src/utils/rutFormatter.ts
// Utilidad para normalización y formateo de RUT en Frontend

/**
 * Normaliza un RUT a su formato canónico de base de datos: BODY-DV (ej: "12345678-5")
 */
export const normalizeRut = (rawRut: string | undefined | null): string => {
    if (!rawRut || typeof rawRut !== 'string') return '';
    const clean = rawRut.trim().replace(/[^0-9kK]/g, '').toUpperCase();
    if (clean.length < 2) return clean;

    const body = clean.slice(0, -1);
    const dv = clean.slice(-1);

    return `${body}-${dv}`;
};

/**
 * Formatea un RUT dinámicamente a "XX.XXX.XXX-Y" para visualización estética mientras el usuario escribe
 */
export const formatRutWithDots = (rawRut: string | undefined | null): string => {
    const normalized = normalizeRut(rawRut);
    if (!normalized || !normalized.includes('-')) return rawRut || '';

    const [body, dv] = normalized.split('-');
    const bodyNum = parseInt(body, 10);
    if (isNaN(bodyNum)) return normalized;

    const formattedBody = bodyNum.toLocaleString('es-CL');
    return `${formattedBody}-${dv}`;
};
