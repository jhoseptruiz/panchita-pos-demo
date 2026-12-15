// Filtros duros para decidir si un nombre de factura y uno del catálogo son el
// mismo producto. Los usa scripts/capas-fusion.mjs (fusiones por nombre) y
// scripts/cruce-ean.mjs (EAN de factura que no está en el catálogo). La
// explicación de cada capa está en la cabecera de capas-fusion.mjs.


// ---------------------------------------------------------------------------
// Capa 2 · atributos
// ---------------------------------------------------------------------------

const norm = (s) => String(s ?? "").toLowerCase()
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9.,]+/g, " ").replace(/\s+/g, " ").trim();

/** Magnitud declarada, normalizada a gramos o mililitros. */
export const magnitud = (texto) => {
    const t = norm(texto);
    // La última magnitud del nombre es la del envase; las anteriores suelen ser
    // parte de la cadena de embalaje ("12X20X220GRS").
    const re = /(\d+(?:[.,]\d+)?)\s*(kg|kilos?|k|grms?|grs?|gr|g|ml|cc|oz|lts?|lt|l)\b/g;
    let m, ultimo = null;
    while ((m = re.exec(t)) !== null) ultimo = m;
    if (!ultimo) return null;
    const v = parseFloat(ultimo[1].replace(",", "."));
    const u = ultimo[2];
    if (/^(kg|kilos?|k)$/.test(u)) return { valor: v * 1000, tipo: "masa" };
    if (/^(grms?|grs?|gr|g)$/.test(u)) return { valor: v, tipo: "masa" };
    if (u === "oz") return { valor: v * 29.57, tipo: "volumen" };
    if (/^(lts?|lt|l)$/.test(u)) return { valor: v * 1000, tipo: "volumen" };
    return { valor: v, tipo: "volumen" };   // ml, cc
};

/** Los multiplicadores de embalaje: "12X20X220", "6x200ml", "36X120g", "24 X 250". */
export const multiplicadores = (texto) => {
    const t = norm(texto);
    const fuera = new Set();
    for (const m of t.matchAll(/(\d+)\s*[x*]\s*(\d+)/g)) {
        fuera.add(Number(m[1]));
        fuera.add(Number(m[2]));
    }
    return [...fuera].filter((n) => n > 1 && n <= 500);
};

/**
 * Numeros sueltos que probablemente sean el envase.
 *
 * Media factura de lacteos escribe el tamaño sin unidad: "UHT COLUN 200
 * CHOCOLATE", "YOG. COLUN 125 VAINILLA". Sin leerlos, un pote de 125 g pasa
 * como candidato del kilo.
 *
 * Se excluye el numero inicial —ahi va el codigo interno del proveedor, como en
 * "0442 Lucky Strike Eclipse20s"— y los que forman parte de un multiplicador.
 * Solo se usan cuando el OTRO lado si declara una unidad, para no inventar una
 * comparacion donde no hay nada que comparar.
 */
const sueltos = (texto) => {
    const t = norm(texto);
    const enMultiplicador = new Set();
    for (const m of t.matchAll(/(\d+)\s*[x*]\s*(\d+)/g)) { enMultiplicador.add(m[1]); enMultiplicador.add(m[2]); }
    const fuera = [];
    const partes = t.split(" ");
    partes.forEach((w, i) => {
        if (i === 0) return;                       // codigo del proveedor
        if (!/^\d+$/.test(w) || enMultiplicador.has(w)) return;
        const v = Number(w);
        if (v >= 10 && v <= 5000) fuera.push(v);
    });
    return fuera;
};

/** Todas las lecturas posibles de "cuánto trae la unidad que se vende". */
const unidadesPosibles = (texto) => {
    const mag = magnitud(texto);
    if (!mag) return null;
    const opciones = new Set([mag.valor]);
    for (const d of multiplicadores(texto)) {
        const q = mag.valor / d;
        if (q >= 1) opciones.add(Number(q.toFixed(3)));
    }
    return { tipo: mag.tipo, opciones: [...opciones] };
};

// ---------------------------------------------------------------------------
// Capa 4 · palabras que discriminan
// ---------------------------------------------------------------------------

// Sabor, variante y formato. Difieren en poco texto y cambian el producto
// entero: "TRITON FRUTILLA" contra "triton vainilla" comparte el 60% de las
// letras y no es el mismo producto. Salen del corpus, no de la imaginación.
const DISCRIMINANTES = new Set([
    "frutilla", "vainilla", "menta", "sandia", "mora", "durazno", "dur", "damasco",
    "pina", "pin", "naranja", "nar", "limon", "chocolate", "choco", "frambuesa",
    "multifrut", "tuttifrutilla", "melon", "tuna", "moka", "nuez", "cafe", "coco",
    "caramelo", "huesillo", "papaya", "mango", "manzana", "pera", "platano",
    "guinda", "lucuma", "miel", "eucalipto", "cola", "papaya",
    "pollo", "carne", "atun", "salmon", "pavo", "queso", "cachorro",
    "sin", "con", "zero", "light", "diet", "cero", "normal", "regular",
    "aa", "aaa", "3a", "blanco", "negro", "suizo",
]);

// Para la Capa 4b hace falta una lista MAS ANGOSTA. "queso" y "eucalipto"
// discriminan en comida de gato y en caramelos, pero en "Queso fresco" contra
// "Queso" y en "GOMITA EUCALIPTO" contra "gomitas eucalipto" son el producto
// mismo: tratarlos como sabor rechazaba uniones correctas.
const SABORES_PUROS = new Set([
    "frutilla", "vainilla", "menta", "sandia", "mora", "durazno", "dur", "damasco",
    "pina", "pin", "naranja", "nar", "limon", "frambuesa", "multifrut", "melon",
    "moka", "huesillo", "papaya", "mango", "manzana", "pera", "platano", "guinda",
    "lucuma", "miel", "coco", "caramelo",
]);

// Plurales y variantes de escritura: sin esto "gomita" y "gomitas" son tokens
// distintos y el unico parecido queda siendo la palabra de sabor.
const raiz = (t) => t
    .replace(/^(yogu|yoghurt|yogurt|yoguth|yogut)$/, "yogur")
    .replace(/^(galletas?)$/, "galleta")
    .replace(/(es|s)$/, "");

const tokens = (s) => new Set(norm(s).replace(/[.,]/g, " ").split(" ").filter((t) => t.length > 1).map(raiz));

// No dicen nada del producto: si el único parecido pasa por acá, no hay parecido.
const VACIAS = new Set(["de", "la", "el", "los", "las", "del", "por", "para", "un", "una",
    "kg", "gr", "grs", "ml", "cc", "lt", "lts", "un", "und", "unid", "unidad", "uni",
    "pack", "caja", "bolsa", "pote", "x", "uht", "almacen", "promo", "oferta", "tira"]);

// ---------------------------------------------------------------------------
// Las capas
// ---------------------------------------------------------------------------

export const evaluar = (skuNombre, prodNombre, parecido) => {
    const razones = [];

    // --- Capa 3a · masa contra volumen. Nunca son la misma cosa.
    const a = unidadesPosibles(skuNombre), b = unidadesPosibles(prodNombre);
    if (a && b && a.tipo !== b.tipo) {
        razones.push(`mide ${a.tipo} y el otro ${b.tipo}`);
    }

    // --- Capa 3b · la unidad de consumo tiene que poder calzar.
    let packFactor = null;
    // Si un lado no declaro unidad pero tiene un numero suelto, se usa contra
    // el tipo del otro lado. No se comparan dos lados sin unidad entre si.
    const conSueltos = (u, texto, otro) => {
        if (u || !otro) return u;
        const n = sueltos(texto);
        return n.length ? { tipo: otro.tipo, opciones: n, inferido: true } : null;
    };
    const a2 = conSueltos(a, skuNombre, b), b2 = conSueltos(b, prodNombre, a);

    if (a2 && b2 && a2.tipo === b2.tipo) {
        let calza = false;
        for (const x of a2.opciones) {
            for (const y of b2.opciones) {
                if (Math.abs(x - y) / Math.max(x, y) < 0.02) {
                    calza = true;
                    const mag = magnitud(skuNombre);
                    const f = mag ? Math.round(mag.valor / x) : 1;
                    if (f > 1) packFactor = f;
                }
            }
        }
        if (!calza) {
            razones.push(`envase distinto: ${a2.opciones[0]} contra ${b2.opciones[0]}`);
        }
    }

    // --- Capa 4a · sabor o variante distintos en cada lado.
    const ta = tokens(skuNombre), tb = tokens(prodNombre);
    const da = [...ta].filter((t) => DISCRIMINANTES.has(t) && !tb.has(t));
    const db = [...tb].filter((t) => DISCRIMINANTES.has(t) && !ta.has(t));
    if (da.length && db.length) razones.push(`variante distinta: ${da.join("/")} contra ${db.join("/")}`);

    // --- Capa 4b · el parecido descansa sólo en una palabra de sabor.
    // "FRUTILLA KG" (la fruta) contra "Sprim Frutilla" (el jugo en polvo) sólo
    // comparten "frutilla". Sin esa palabra no queda nada en común, así que el
    // parecido es una coincidencia, no una identidad.
    const comunes = [...ta].filter((t) => tb.has(t) && !VACIAS.has(t));
    const sustantivos = comunes.filter((t) => !SABORES_PUROS.has(t));
    if (comunes.length > 0 && sustantivos.length === 0) {
        razones.push(`sólo coinciden en "${comunes.join(" ")}"`);
    }

    if (razones.length) return { decision: "no", razones, packFactor };
    if (parecido >= 0.55) return { decision: "si", razones: [], packFactor };
    return { decision: "revisar", razones: [], packFactor };
};

