// G7. Nombre, marca y tamaño de un producto por su código de barras, desde Open
// Food Facts, para no escribirlos a mano al crearlo. El precio no viene de
// afuera: sigue siendo el de la caja. Cada código se consulta una sola vez
// (codigos_off, v25), también los que no encontró. Si no responde en 2 s o no
// hay red, no se guarda nada y el alta sigue como siempre. Datos ODbL: la
// pantalla cita la fuente. Encontró 13 de 40 del catálogo (sólo alimentos).
import { AppDataSource } from "../config/dataSource.js";
import { esGtinValido } from "../utils/gtin.util.js";

export const FUENTE_OFF = "Open Food Facts (ODbL)";
const ESPERA_MS = 2000;
const URL_OFF = process.env.OFF_URL || "https://world.openfoodfacts.org/api/v2/product";

const limpio = (v) => {
    const t = String(v ?? "").replace(/\s+/g, " ").trim();
    return t ? t.slice(0, 200) : null;
};

/** { encontrado, nombre, marca, cantidad, fuente }, o null si no se pudo preguntar. */
export const datosPorCodigo = async (codigoValor) => {
    const codigo = String(codigoValor ?? "").trim();
    if (!esGtinValido(codigo)) return { encontrado: false, fuente: FUENTE_OFF };

    const [guardado] = await AppDataSource.query(
        `SELECT encontrado, nombre, marca, cantidad FROM codigos_off WHERE codigo = $1`, [codigo]);
    if (guardado) return { ...guardado, fuente: FUENTE_OFF };

    let respuesta;
    try {
        const r = await fetch(`${URL_OFF}/${codigo}.json?fields=product_name,product_name_es,brands,quantity`, {
            headers: { "User-Agent": "PosPanchita/1.0 (demo@example.com)" },
            signal: AbortSignal.timeout(ESPERA_MS),
        });
        // 404 es «no está»; cualquier otra cosa que no sea 200, no se sabe.
        if (r.status === 404) respuesta = { status: 0 };
        else if (!r.ok) return null;
        else respuesta = await r.json();
    } catch {
        return null;
    }
    const p = respuesta?.status === 1 ? respuesta.product ?? {} : null;
    const datos = {
        encontrado: Boolean(p && limpio(p.product_name_es || p.product_name)),
        nombre: p ? limpio(p.product_name_es || p.product_name) : null,
        marca: p ? limpio(String(p.brands ?? "").split(",")[0]) : null,
        cantidad: p ? limpio(p.quantity) : null,
    };
    await AppDataSource.query(
        `INSERT INTO codigos_off (codigo, encontrado, nombre, marca, cantidad) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (codigo) DO NOTHING`,
        [codigo, datos.encontrado, datos.nombre, datos.marca, datos.cantidad]);
    return { ...datos, fuente: FUENTE_OFF };
};
