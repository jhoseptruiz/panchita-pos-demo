// Apareo de las líneas de un DTE contra el catálogo del POS.
//
// El techo de este problema está en los datos, no en el algoritmo: de 1.257 SKU
// de proveedor medidos, sólo ~30 existen hoy en el catálogo con el mismo código
// de barras. El catálogo (737 productos cargados a mano) y lo que el negocio
// compra describen la misma góndola en unidades distintas — el catálogo tiene
// la unidad que se VENDE, la factura la que se COMPRA.
//
// Por eso el apareo no busca coincidencias: busca NO crear duplicados. Lo que
// no aparea con confianza se crea, que es más barato que preguntar 100 veces
// al mes (los proveedores grandes rotan ~85-100 SKU nuevos cada mes).
import { deducirPackFactor } from "./dte.service.js";
import { claveDeVinculo } from "../utils/dteVinculo.util.js";
import { eanDeLaCaja } from "../utils/gtin.util.js";
export { claveDeVinculo };

// Palabras que no distinguen nada y sólo generan falsos positivos.
const VACIAS = new Set([
    "de", "del", "la", "el", "los", "las", "con", "sin", "por", "para", "und",
    "uni", "unidad", "pack", "caja", "bolsa", "paquete", "gr", "grs", "kg",
    "ml", "lt", "lts", "cc", "mm", "cm", "x",
]);

/** Tokens comparables: sin tildes, sin puntuación, sin unidades ni números sueltos. */
export const tokenizar = (texto) => {
    if (!texto) return new Set();
    const limpio = String(texto)
        .toLowerCase()
        .normalize("NFD").replace(/[̀-ͯ]/g, "")
        .replace(/[^a-z0-9\s]/g, " ");
    return new Set(
        limpio.split(/\s+/).filter((t) => t.length > 2 && !VACIAS.has(t) && !/^\d+$/.test(t))
    );
};

/** Formato del envase, que NO se usa para descartar sino para desempatar. */
export const extraerFormato = (texto) => {
    const m = String(texto || "").toLowerCase()
        .match(/(\d+(?:[.,]\d+)?)\s*(kg|kilos?|gr?s?|ml|lts?|l|cc)\b/);
    if (!m) return null;
    const valor = parseFloat(m[1].replace(",", "."));
    const u = m[2];
    if (u.startsWith("k")) return { gramos: valor * 1000 };
    if (u.startsWith("g")) return { gramos: valor };
    if (u === "l" || u.startsWith("lt")) return { ml: valor * 1000 };
    return { ml: valor };
};

const jaccard = (a, b) => {
    if (!a.size || !b.size) return 0;
    let inter = 0;
    for (const t of a) if (b.has(t)) inter++;
    return inter / (a.size + b.size - inter);
};

/**
 * Prepara el contexto de búsqueda una sola vez para todo el lote.
 * Construye un índice invertido token -> productos, para no comparar cada
 * línea contra los 737 productos.
 */
export const construirContexto = ({ productos, vinculosConocidos = [], recibidosPorNombre = [], cajetillas = null, taxRate = 19 }) => {
    const porEan = new Map();
    const porToken = new Map();
    const items = [];

    for (const p of productos) {
        const tokens = tokenizar(p.name);
        const item = {
            id: p.id,
            name: p.name,
            code: p.code || null,
            categoryId: p.categoryId ?? p.category_id ?? null,
            sellingPrice: Number(p.sellingPrice ?? p.selling_price ?? 0),
            supplierId: p.supplierId ?? p.supplier_id ?? null,
            tokens,
            formato: extraerFormato(p.name),
        };
        items.push(item);
        if (p.code) porEan.set(String(p.code), item);
        for (const t of tokens) {
            if (!porToken.has(t)) porToken.set(t, []);
            porToken.get(t).push(item);
        }
    }

    const porCodigoProveedor = new Map();
    // El pack con que cada proveedor ya trae cada producto: lo usa el prefijo
    // de BAT para no adivinarlo cuando el código cambia y el producto no.
    const packAprendido = new Map();
    for (const v of vinculosConocidos) {
        porCodigoProveedor.set(`${v.supplierId}|${v.supplierCode}`, v);
        if (Number(v.packFactor) > 0) packAprendido.set(`${v.supplierId}|${v.productId}`, Number(v.packFactor));
    }

    // Cajetillas por el final de su EAN-8 (780 + 5 dígitos), también las dadas
    // de baja: si BAT vuelve a mandar una, se reutiliza (quickReceive la deja
    // pendiente) en vez de nacer duplicada.
    const porSufijoEan8 = new Map();
    for (const it of cajetillas ?? items.map((i) => ({ id: i.id, code: i.code, activo: true }))) {
        if (!/^780\d{5}$/.test(it.code || "")) continue;
        const k = it.code.slice(-4);
        if (!porSufijoEan8.has(k)) porSufijoEan8.set(k, []);
        porSufijoEan8.get(k).push(it);
    }

    // Lo ya recibido por nombre, de los nombres del lote sin código de barras.
    const porNombreRecibido = new Map(recibidosPorNombre.map((r) =>
        [`${r.rut}|${r.nombre}`, { productos: r.productos || [], pack: Number(r.pack) || 1 }]));

    return { items, porEan, porToken, porCodigoProveedor, packAprendido, porSufijoEan8, porNombreRecibido, taxRate };
};

// BAT antepone al nombre los 4 últimos dígitos del EAN-8 de la cajetilla
// ("1020 Kent Neo B2K Azul 10s" es la 7802 1020) y cambia el código de
// proveedor del mismo cigarro cada tanto: 102 códigos para 50 cigarros, ~2
// nuevos al mes (13 en mayo). Con el vínculo por código, cada código nuevo
// nacía como pendiente duplicado y el stock no llegaba al cigarro que se
// escanea en la caja. El prefijo, en cambio, no cambia.
export const PROVEEDORES_CON_PREFIJO_EAN8 = new Set(["76000000-0"]);

/**
 * Cajetillas por unidad de factura: BAT factura por cartón, de 10 cajetillas
 * de 20 o 18 y de 20 cajetillas de 10. Primero lo aprendido para ese
 * producto; si no, lo que dice el precio sugerido (por cajetilla); si no, el
 * nombre.
 */
const packDeCajetilla = (linea, aprendido) => {
    if (aprendido > 0) return aprendido;
    const sugerido = Number(linea.suggestedPrice);
    const unitario = Number(linea.unitPrice);
    if (sugerido > 0 && unitario > 0) {
        const estimado = (unitario * 1.19) / sugerido;
        const cerca = [1, 10, 20].find((n) => Math.abs(estimado / n - 1) <= 0.25);
        if (cerca) return cerca;
    }
    const cigarrillos = Number(String(linea.name || "").match(/(\d+)\s*s?\s*$/i)?.[1]);
    if (cigarrillos === 10) return 20;
    if (cigarrillos >= 18 && cigarrillos <= 20) return 10;
    return 1;
};

const porPrefijoEan8 = (linea, supplierId, ctx, rut) => {
    if (!PROVEEDORES_CON_PREFIJO_EAN8.has(rut)) return null;
    const pre = String(linea.name || "").match(/^\s*(\d{4})\s/)?.[1];
    const candidatos = pre ? ctx.porSufijoEan8.get(pre) || [] : [];
    // La que está a la venta; si no hay ninguna, la única dada de baja. Dos con
    // el mismo final no se adivinan.
    const activas = candidatos.filter((c) => c.activo);
    const p = activas.length === 1 ? activas[0] : activas.length === 0 && candidatos.length === 1 ? candidatos[0] : null;
    if (!p) return null;
    return {
        productId: p.id,
        method: "ean",
        confidence: 1,
        packFactor: packDeCajetilla(linea, ctx.packAprendido.get(`${supplierId}|${p.id}`)),
        margin: null,
        candidates: [],
    };
};

/**
 * Propone un vínculo para una línea de DTE.
 *
 * @returns {{productId, method, confidence, packFactor, margin, candidates}}
 *   method: codigo | ean | nombre | null
 */
export const proponerVinculo = (linea, supplierId, ctx, { rut = null } = {}) => {
    // --- Capa 1: el vínculo ya aprendido. Se resolvió una vez y vale para siempre.
    const conocido = ctx.porCodigoProveedor.get(`${supplierId}|${claveDeVinculo(linea)}`);
    if (conocido) {
        return {
            productId: conocido.productId,
            method: "codigo",
            confidence: 1,
            packFactor: Number(conocido.packFactor) || 1,
            margin: null,
            candidates: [],
        };
    }

    // --- Capa 1b: el prefijo de BAT, que sobrevive a que cambie el código.
    const prefijo = porPrefijoEan8(linea, supplierId, ctx, rut);
    if (prefijo) return prefijo;

    // --- Capa 1c: el código cambió, el nombre no. Cualquier proveedor puede
    // renumerar sus productos (BAT lo hace seguido); si ese nombre ya se
    // recibió y siempre fue el mismo producto, sigue siéndolo. Sólo sin código
    // de barras: con él, manda el código de barras (Abarrotes Económicos
    // factura "AZUCAR FLOR" para dos marcas que se distinguen por el EAN).
    const caja = eanDeLaCaja(linea.supplierCode);
    if (linea.supplierCode && !linea.ean13 && !caja) {
        const recibido = ctx.porNombreRecibido?.get(`${rut}|${linea.name}`);
        if (recibido && recibido.productos.length === 1) {
            return {
                productId: recibido.productos[0],
                method: "codigo",
                confidence: 1,
                packFactor: recibido.pack,
                margin: null,
                candidates: [],
            };
        }
    }

    // --- Capa 2: EAN exacto. Confianza total, cero falsos positivos. También
    // el de la unidad dentro del código de una caja (GTIN-14).
    const ean = linea.ean13 || caja;
    if (ean) {
        const p = ctx.porEan.get(ean);
        if (p) {
            const pack = deducirPackFactor(linea.unitCostFinal, p.sellingPrice, ctx.taxRate);
            return {
                productId: p.id,
                method: "ean",
                confidence: 1,
                packFactor: pack?.pack ?? 1,
                margin: pack?.margen ?? null,
                candidates: [],
            };
        }
    }

    // --- Capa 3: nombre, acotado por el índice invertido.
    const tokens = tokenizar(linea.name);
    if (tokens.size === 0) return vacio();

    const vistos = new Map();
    for (const t of tokens) {
        for (const p of ctx.porToken.get(t) || []) {
            if (!vistos.has(p.id)) vistos.set(p.id, p);
        }
    }
    if (vistos.size === 0) return vacio();

    const formatoLinea = extraerFormato(linea.name) || extraerFormato(linea.description);
    const candidatos = [];
    for (const p of vistos.values()) {
        let score = jaccard(tokens, p.tokens);
        if (score < 0.2) continue;

        // El proveedor es una señal fuerte: si el producto ya está asignado a
        // este proveedor, es mucho más probable que sea el mismo.
        if (supplierId && p.supplierId === supplierId) score += 0.15;

        // El formato desempata pero no descarta: la factura trae la unidad de
        // compra y el catálogo la de venta, así que diferir es lo normal.
        if (formatoLinea && p.formato) {
            const a = formatoLinea.gramos ?? formatoLinea.ml;
            const b = p.formato.gramos ?? p.formato.ml;
            if (a && b && Math.abs(a - b) / Math.max(a, b) < 0.02) score += 0.1;
        }

        // --- Capa 4: coherencia de precio. Confirma, descarta y deduce el pack.
        const pack = deducirPackFactor(linea.unitCostFinal, p.sellingPrice, ctx.taxRate);
        if (pack) score += pack.pack === 1 ? 0.12 : 0.06;
        else if (p.sellingPrice > 0 && linea.unitCostFinal > 0) score -= 0.25;

        candidatos.push({ product: p, score: Math.min(score, 0.99), pack });
    }

    if (candidatos.length === 0) return vacio();
    candidatos.sort((a, b) => b.score - a.score);
    const mejor = candidatos[0];

    return {
        productId: mejor.product.id,
        method: "nombre",
        confidence: mejor.score,
        packFactor: mejor.pack?.pack ?? 1,
        margin: mejor.pack?.margen ?? null,
        candidates: candidatos.slice(0, 3).map((c) => ({
            productId: c.product.id, name: c.product.name, score: Number(c.score.toFixed(3)),
        })),
    };
};

const vacio = () => ({ productId: null, method: null, confidence: 0, packFactor: 1, margin: null, candidates: [] });

// Umbrales. Deliberadamente conservadores en la zona gris: un falso positivo
// mete el costo de un producto en otro y ensucia el margen de los dos.
export const UMBRAL_AUTO = 0.75;   // se vincula solo
export const UMBRAL_COLA = 0.45;   // candidato a revisión humana
// Un SKU que apareció una vez en diez meses no justifica una decisión humana,
// por bueno que sea su score: si se equivoca el alta automática, se corrige la
// próxima vez que aparezca. Sin este filtro la cola sale con 273 items (26%
// del universo) y nadie la mira; con él baja a las decenas.
export const MIN_OCURRENCIAS_COLA = 3;

/**
 * Clasifica una línea en lo que hay que hacer con ella.
 *
 * La decisión combina confianza y recurrencia, que es la Capa 0 del diseño:
 * no se aparea todo, se aparea lo que mueve el negocio. 122 SKU concentran la
 * mitad de las líneas; 585 aparecen una sola vez.
 *
 * @param {object} propuesta  lo que devolvió proponerVinculo
 * @param {number} ocurrencias veces que ese SKU aparece en el periodo ingerido
 * @returns {'vinculado'|'excepcion'|'crear'}
 */
export const decidir = (propuesta, ocurrencias = 1) => {
    if (propuesta.method === "codigo" || propuesta.method === "ean") return "vinculado";
    if (propuesta.confidence >= UMBRAL_AUTO) return "vinculado";
    if (propuesta.confidence >= UMBRAL_COLA && ocurrencias >= MIN_OCURRENCIAS_COLA) {
        return "excepcion";
    }
    return "crear";
};
