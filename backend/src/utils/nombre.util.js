// El nombre presentable de lo que nace de factura (N del plan).
//
// Provisional a propósito: sólo se le saca el código interno de adelante y se
// baja de mayúsculas, que es lo que más estorba en el ticket y en el "¿Es …?"
// de la caja. Lo raro lo corrige la cajera al recibir (Rec3). El vínculo con la
// factura se guarda con el nombre original (dteVinculo.util.js), así que esto
// no cambia el reconocimiento de la próxima factura.

// Varios XML del SII traen la tilde reemplazada por "?" en el propio archivo
// ("Pi?a", "Do?a", "Administraci?n"): el carácter se perdió antes de llegar y
// no se puede deducir cuál era. Se arreglan las palabras que de verdad
// aparecen en las facturas (medido el 20/10: unas 60 distintas) y dos reglas
// seguras, "N?" es "N°" y "-ci?n" es "-ción". En lo que no se reconoce, el "?"
// pasa a ser un espacio: "Mini??x 40" queda "Mini X 40", no "Minix".
const CON_TILDE = {
    "pi?a": "piña", "do?a": "doña", "arique?o": "ariqueño", "ba?o": "baño", "pa?uelo": "pañuelo",
    "casta?o": "castaño", "loki?o": "lokiño", "peque?o": "pequeño", "hogare?o": "hogareño",
    "cumplea?os": "cumpleaños", "a?os": "años", "u?as": "uñas", "ri?on": "riñón", "pi?on": "piñón",
    "energ?a": "energía", "energ?tica": "energética", "inter?s": "interés", "p?blico": "público",
    "?tem": "ítem", "pl?tano": "plátano", "ar?ndano": "arándano", "algod?n": "algodón",
    "bl?ster": "blíster", "l?piz": "lápiz", "man?": "maní", "ma?z": "maíz", "sand?a": "sandía",
    "carb?n": "carbón", "bot?n": "botón", "s?per": "súper", "nestl?": "nestlé",
    "bol?grafo": "bolígrafo", "b?lsamo": "bálsamo", "az?car": "azúcar", "aud?fonos": "audífonos",
    "maracuy?": "maracuyá", "d?a": "día", "merqu?n": "merquén",
};

const repararPalabra = (palabra) => {
    if (!palabra.includes("?")) return palabra;
    // Un carácter de dos bytes en UTF-8 llega como "??".
    const p = palabra.replace(/\?{2,}/g, "?");
    if (CON_TILDE[p]) return CON_TILDE[p];
    if (/^n\?\d*$/.test(p)) return p.replace("?", "°");
    return p.replace(/([cs])i\?n$/, "$1ión").replace(/\?/g, " ");
};

export const limpiarNombre = (nombre) => String(nombre ?? "")
    .replace(/^\s*[0-9][0-9A-Z-]{2,}\s+/, "")
    .toLowerCase()
    .replace(/[\p{L}\d?]+/gu, repararPalabra)
    // Abarrotes Económicos pega un "%" al final ("GOLIAT 90G%", "WILKINSON %").
    // El de un porcentaje de verdad va después de un número ("CLORO 5 % 5 LTS",
    // "MANTECA AL 29%") y queda.
    .replace(/(\p{L})\s*%/gu, "$1")
    // Un proveedor de mascotas mete el descuento en el nombre del ítem.
    .replace(/\(?\s*con un [\d.,\s]+%?\s*descuent\p{L}*\s*\)?/gu, " ")
    // Trendy y Gallo pegan el embalaje al tamaño ("1000CC/6UN/CJ",
    // "22GR/6UN/1BO/28BOXCJ"): queda el tamaño. El "1000 U/CJ" de los envases
    // no va pegado a un tamaño y queda, ahí dice cuántos trae la caja.
    .replace(/(\d[\d.,]*\s*(?:grs|gr|g|kg|cc|c|ml|lts|lt|l))(?:\/\s*\d*\s*(?:und|un|u|box\p{L}*|bo|cj[\p{L}\d]*|pqte|bolsa|bol))+\s*$/u, "$1")
    .replace(/\s+/g, " ").trim()
    .replace(/(^|\s)(\p{L})/gu, (_, esp, letra) => esp + letra.toUpperCase());

const tieneLetras = (s) => /\p{L}/u.test(s);

/**
 * El nombre de una línea de factura: el del ítem, o su descripción cuando el
 * ítem no trae ni una letra. Trendy factura el helado como "40600094" y lo
 * que es va en la descripción: "CASSATA CHOCO PISTAC AVELLAN TRENDY 1000C/6UN/CJ".
 */
export const nombreDeFactura = ({ name, description } = {}) => {
    const delItem = limpiarNombre(name);
    if (tieneLetras(delItem)) return delItem;
    const deDescripcion = limpiarNombre(description);
    return tieneLetras(deDescripcion) ? deDescripcion : delItem;
};
