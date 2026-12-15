// Fusión de proveedores duplicados.
//
// El POS traía 47 proveedores cargados a mano, sin RUT. La ingesta de DTE creó
// 62 más, con RUT, sin reutilizar ninguno de los anteriores: un pedido a
// "Coca Cola" y su factura de "Coca Cola Embonor S.A." apuntaban a filas
// distintas y no había forma de aparearlos.
//
// ⚠️ Fusionar por parecido de nombre es peligroso y hay que hacerlo con criterio.
// Ejemplos reales de este catálogo que un puntaje alto propone y están MAL:
//   "Savory" (helados)        vs "DISTRIBUIDORA SARY SPA"   → negocios distintos
//   "Minuto Verde" (verduras) vs "MONTEVERDE S.A." (molino)  → negocios distintos
// Por eso sólo se aplican solas las coincidencias por CONTENCIÓN de tokens
// distintivos; el resto se propone para revisión humana.
import { AppDataSource } from "../config/dataSource.js";

const TABLAS_QUE_APUNTAN = [
    "products", "purchase_orders", "dte_documents",
    "supplier_product_codes", "utility_expenses",
];

// Palabras que no distinguen a un negocio de otro.
const GENERICAS = new Set([
    "spa", "sa", "s", "a", "ltda", "limitada", "eirl", "e", "i", "r", "l",
    "cia", "y", "comercial", "comercializadora", "distribuidora", "dist",
    "sociedad", "soc", "de", "del", "la", "el", "los", "las", "chile",
    "importadora", "empresa", "industrias", "industria", "alimentos",
]);

const normalizar = (s) =>
    String(s || "").toLowerCase()
        .normalize("NFD").replace(/[̀-ͯ]/g, "")
        .replace(/[^a-z0-9 ]/g, " ")
        .split(/\s+/).filter(Boolean);

const distintivos = (nombre) => normalizar(nombre).filter((t) => !GENERICAS.has(t));

/**
 * ¿El nombre corto está contenido en el largo?
 *
 * Es la regla que separa lo seguro de lo dudoso: "coca cola" está contenido en
 * "coca cola embonor" (seguro), pero "savory" no está en "sary" y "minuto
 * verde" no está en "monteverde" (dudosos, van a revisión).
 */
export const estaContenido = (nombreCorto, nombreLargo) => {
    const corto = distintivos(nombreCorto);
    const largo = distintivos(nombreLargo);
    if (corto.length === 0 || largo.length === 0) return false;
    const largoJunto = largo.join("");
    const cortoJunto = corto.join("");
    // "monte verde" vs "monteverde": se comparan también pegados.
    if (largoJunto.includes(cortoJunto)) return true;
    return corto.every((t) => largo.includes(t) || largoJunto.includes(t));
};

/**
 * Propone fusiones entre los proveedores sin RUT y los que sí lo tienen.
 * @returns {{seguras: Array, dudosas: Array}}
 */
/**
 * Pares que un humano ya revisó y descartó. Se guardan para que la herramienta
 * no los vuelva a proponer cada vez: revisar dos veces lo mismo es la forma más
 * rápida de que nadie revise la lista.
 */
export const descartarFusion = async (nombreA, nombreB) => {
    const [fila] = await AppDataSource.query(
        `SELECT value FROM settings WHERE key = 'merge_descartados'`);
    const lista = fila?.value ? JSON.parse(fila.value) : [];
    const clave = [nombreA, nombreB].sort().join(" || ");
    if (!lista.includes(clave)) lista.push(clave);
    await AppDataSource.query(
        `INSERT INTO settings (key, value, description)
         VALUES ('merge_descartados', $1, 'Pares de proveedores revisados y descartados como fusión')
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
        [JSON.stringify(lista)]);
    return lista.length;
};

const leerDescartados = async () => {
    const [fila] = await AppDataSource.query(
        `SELECT value FROM settings WHERE key = 'merge_descartados'`);
    return new Set(fila?.value ? JSON.parse(fila.value) : []);
};

export const proponerFusiones = async () => {
    const descartados = await leerDescartados();
    const fueDescartado = (a, b) => descartados.has([a, b].sort().join(" || "));
    const todos = await AppDataSource.query(
        `SELECT s.id, s.rut, s.name,
                (SELECT COUNT(*)::int FROM products p WHERE p.supplier_id = s.id)         AS productos,
                (SELECT COUNT(*)::int FROM purchase_orders o WHERE o.supplier_id = s.id)  AS ordenes,
                (SELECT COUNT(*)::int FROM dte_documents d WHERE d.supplier_id = s.id)    AS documentos
           FROM suppliers s ORDER BY s.name`);

    const sinRut = todos.filter((s) => !s.rut);
    const conRut = todos.filter((s) => s.rut);

    const seguras = [];
    const dudosas = [];
    for (const m of sinRut) {
        const contenidos = conRut.filter(
            (d) => estaContenido(m.name, d.name) && !fueDescartado(m.name, d.name));
        if (contenidos.length === 1) {
            seguras.push({ absorbido: m, sobrevive: contenidos[0], razon: "contención exacta de tokens" });
            continue;
        }
        if (contenidos.length > 1) {
            dudosas.push({ absorbido: m, candidatos: contenidos, razon: "más de un candidato lo contiene" });
            continue;
        }
        // Sin contención: parecido parcial → siempre a revisión.
        const parecidos = conRut
            .map((d) => {
                const a = new Set(distintivos(m.name));
                const b = new Set(distintivos(d.name));
                const inter = [...a].filter((t) => b.has(t)).length;
                const jac = inter / (a.size + b.size - inter || 1);
                // El prefijo sólo vale si el token es largo. Con 4 caracteres,
                // "San Jorge" engancha con Sandra, Sandoval y San Alejandro:
                // puro ruido que obliga a revisar a mano lo que nunca era.
                const primero = [...a][0] || "";
                const pref = primero.length >= 6 &&
                    [...b].some((t) => t.length >= 6 && t.startsWith(primero.slice(0, 5)));
                return { d, score: Math.max(jac, pref ? 0.5 : 0) };
            })
            .filter((x) => x.score >= 0.45 && !fueDescartado(m.name, x.d.name))
            .sort((x, y) => y.score - x.score);
        if (parecidos.length) {
            dudosas.push({
                absorbido: m,
                candidatos: parecidos.slice(0, 3).map((p) => ({ ...p.d, score: Number(p.score.toFixed(2)) })),
                razon: "parecido de nombre, sin contención",
            });
        }
    }
    return { seguras, dudosas, sinRut: sinRut.length, conRut: conRut.length };
};

/**
 * Fusiona dos proveedores en una transacción: reapunta todo lo que colgaba del
 * absorbido y lo elimina. El que sobrevive es el que tiene RUT, porque el RUT
 * es la identidad real del negocio.
 */
export const fusionarProveedores = async (idSobrevive, idAbsorbido) => {
    if (idSobrevive === idAbsorbido) throw new Error("Son el mismo proveedor");
    const movidos = {};

    await AppDataSource.transaction(async (manager) => {
        const filas = await manager.query(
            `SELECT id, rut, name FROM suppliers WHERE id IN ($1, $2) FOR UPDATE`,
            [idSobrevive, idAbsorbido]);
        if (filas.length !== 2) throw new Error("Alguno de los proveedores no existe");

        for (const tabla of TABLAS_QUE_APUNTAN) {
            const r = await manager.query(
                `UPDATE ${tabla} SET supplier_id = $1 WHERE supplier_id = $2`,
                [idSobrevive, idAbsorbido]);
            movidos[tabla] = Array.isArray(r) && typeof r[1] === "number" ? r[1] : 0;
        }

        // Si el absorbido tenía datos logísticos y el sobreviviente no, se conservan:
        // el lead time y el ciclo los configuró alguien mirando el negocio real.
        await manager.query(
            `UPDATE suppliers sob
                SET lead_time   = COALESCE(sob.lead_time, abs.lead_time),
                    order_cycle = COALESCE(sob.order_cycle, abs.order_cycle),
                    phone       = COALESCE(NULLIF(sob.phone, ''), abs.phone),
                    email       = COALESCE(NULLIF(sob.email, ''), abs.email),
                    address     = COALESCE(NULLIF(sob.address, ''), abs.address),
                    contact_person = COALESCE(NULLIF(sob.contact_person, ''), abs.contact_person)
               FROM suppliers abs
              WHERE sob.id = $1 AND abs.id = $2`,
            [idSobrevive, idAbsorbido]);

        // Queda registro de la fusión: sin esto no hay forma de saber después
        // qué proveedor del SII correspondía a uno cargado a mano.
        const absorbido = filas.find((f) => f.id === idAbsorbido);
        const sobrevive = filas.find((f) => f.id === idSobrevive);
        const [hist] = await manager.query(
            `SELECT value FROM settings WHERE key = 'merge_historial'`);
        const lista = hist?.value ? JSON.parse(hist.value) : [];
        lista.push({ manual: absorbido.name, sii: sobrevive.name, rut: sobrevive.rut,
                     fecha: new Date().toISOString().slice(0, 10) });
        await manager.query(
            `INSERT INTO settings (key, value, description)
             VALUES ('merge_historial', $1, 'Proveedores cargados a mano que se fusionaron con su identidad del SII')
             ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
            [JSON.stringify(lista)]);

        await manager.query(`DELETE FROM suppliers WHERE id = $1`, [idAbsorbido]);
    });

    return { idSobrevive, idAbsorbido, movidos };
};
