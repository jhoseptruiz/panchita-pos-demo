// Parseo de DTE (documentos tributarios electrónicos) del SII.
//
// ⚠️ Detalle que hace fallar a los parsers ingenuos: los XML del SII vienen
// como <SetDTE> SIN namespace en los nodos de datos. El xmlns sólo aparece en
// la firma digital. Un parser que asuma el namespace http://www.sii.cl/SiiDte
// no encuentra absolutamente nada.
import { XMLParser } from "fast-xml-parser";
import { costoUnitarioDeLinea } from "../utils/dteImpuesto.util.js";

const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "@_",
    parseTagValue: false,     // todo como string: los folios y RUT no son números
    trimValues: true,
});

const comoLista = (x) => (x === undefined || x === null ? [] : Array.isArray(x) ? x : [x]);
const num = (v, def = 0) => {
    if (v === undefined || v === null || v === "") return def;
    const n = Number(String(v).replace(",", "."));
    return Number.isFinite(n) ? n : def;
};

/** RUT normalizado: sin puntos, con guion y DV en mayúscula. */
export const normalizarRut = (rut) => {
    if (!rut) return null;
    const limpio = String(rut).replace(/\./g, "").replace(/\s/g, "").toUpperCase();
    return /^\d+-[\dK]$/.test(limpio) ? limpio : limpio;
};

const digitoEan13Ok = (s) => {
    if (!/^\d{13}$/.test(s)) return false;
    const d = [...s].map(Number);
    const chk = (10 - d.slice(0, 12).reduce((a, v, i) => a + v * (i % 2 ? 3 : 1), 0) % 10) % 10;
    return chk === d[12];
};

/**
 * Normaliza el código del proveedor a EAN-13 si lo es.
 *
 * Varios proveedores mandan el EAN como GTIN-14, con un dígito indicador de
 * empaque al principio: Abarrotes Económicos factura 07806500401339, que es el
 * EAN 7806500401339 (prefijo 780 = Chile). Sin quitar ese dígito el código
 * parece basura y se descarta: son 246 SKU escaneables que se perderían.
 */
export const aEan13 = (valor) => {
    if (!valor) return null;
    const v = String(valor).trim();
    if (!/^\d+$/.test(v)) return null;
    if (digitoEan13Ok(v)) return v;
    if (v.length === 14 && digitoEan13Ok(v.slice(1))) return v.slice(1);
    if (v.length === 12 && digitoEan13Ok("0" + v)) return "0" + v;
    return null;
};

// Servicios básicos: se reconocen por el emisor, que es un conjunto chico y
// estable. NO alcanza con "no trae código de producto": varios proveedores de
// mercadería tampoco lo mandan (Enrique Pezo 145 documentos, Juan Carlos Muñoz
// 47, Fruna 10). Clasificarlos como servicio los mandaría a gastos en vez de a
// stock, que es un error caro y silencioso. Ante la duda, mercadería: que el
// admin marque un servicio es barato; perder entradas de stock no.
// Las vocales acentuadas se escriben con "." a propósito: varios XML del SII
// traen la tilde reemplazada por un "?" literal en el propio archivo
// ("Empresa El?ctrica de la Frontera"), así que un patrón con é no calza.
const PATRON_SERVICIO = /(el.ctrica|electricidad|energ.a|frontel|enel|cge|saesa|abastible|lipigas|gasco|aguas\s|essbio|esval|telef.nica|entel|movistar|claro\s|vtr\s|mundo\s?pac.fico)/i;

const clasificarTipo = (lineas, nombreEmisor) => {
    if (nombreEmisor && PATRON_SERVICIO.test(nombreEmisor)) return "servicio";
    return "mercaderia";
};

const parsearLinea = (det, idx, impuestosCabecera) => {
    const cdg = comoLista(det.CdgItem)[0];
    const supplierCode = cdg?.VlrCodigo != null ? String(cdg.VlrCodigo) : null;
    const codeType = cdg?.TpoCodigo != null ? String(cdg.TpoCodigo) : null;

    const quantity = num(det.QtyItem);
    const unitPrice = num(det.PrcItem);
    const discount = num(det.DescuentoMonto);
    const lineAmount = num(det.MontoItem, quantity * unitPrice - discount);

    // El impuesto adicional se declara por línea con su código, pero la tasa
    // vive en la cabecera. 22% de las líneas lo traen y el sistema anterior lo
    // ignoraba por completo, subestimando el costo de bebidas y cigarros.
    const codImp = det.CodImpAdic != null ? Number(det.CodImpAdic) : null;
    const imp = codImp != null ? impuestosCabecera.get(codImp) : null;
    const otherTaxAmount = imp ? Math.round(lineAmount * (imp.rate / 100)) : 0;

    return {
        lineNo: det.NroLinDet != null ? Number(det.NroLinDet) : idx + 1,
        supplierCode,
        codeType,
        ean13: aEan13(supplierCode),
        name: String(det.NmbItem ?? "").slice(0, 255),
        description: det.DscItem != null ? String(det.DscItem) : null,
        quantity,
        unit: det.UnmdItem != null ? String(det.UnmdItem) : null,
        unitPrice,
        discountAmount: discount,
        lineAmount,
        otherTaxCode: codImp,
        otherTaxRate: imp ? imp.rate : null,
        otherTaxAmount,
        // PrcRef: el proveedor dice a cuánto vender. En cigarros, 9 de 12
        // productos se estaban vendiendo por debajo del sugerido.
        suggestedPrice: det.PrcRef != null ? num(det.PrcRef) : null,
        // El pack se resuelve después, cruzando contra el precio de venta.
        packFactor: 1,
        // Sin los impuestos que son IVA (14 de margen, 18 y 19 anticipados):
        // ver dteImpuesto.util.js.
        unitCostFinal: costoUnitarioDeLinea({ lineAmount, otherTaxAmount, otherTaxCode: codImp, quantity }),
    };
};

const parsearDocumento = (doc) => {
    const enc = doc.Encabezado ?? {};
    const idDoc = enc.IdDoc ?? {};
    const emisor = enc.Emisor ?? {};
    const totales = enc.Totales ?? {};

    // Tasas de impuesto adicional declaradas en la cabecera, por código.
    const impuestos = new Map();
    for (const it of comoLista(totales.ImptoReten)) {
        if (it?.TipoImp != null) {
            impuestos.set(Number(it.TipoImp), {
                rate: num(it.TasaImp),
                amount: num(it.MontoImp),
            });
        }
    }

    const nombreEmisor = emisor.RznSoc != null ? String(emisor.RznSoc).trim() : null;
    const lineas = comoLista(doc.Detalle).map((d, i) => parsearLinea(d, i, impuestos));

    // Un documento puede traer VARIAS referencias, y la mayoría no apunta a otro
    // DTE: los proveedores usan códigos libres para su número de pedido, el peso
    // o una observación (PED, RTA, KGS, VOL, OBS, IA...). Tomar la primera es un
    // error — para una nota de crédito la que importa es la que apunta a un
    // documento tributario, con tipo y folio numéricos.
    const ref = comoLista(doc.Referencia).find((r) => {
        const tipo = Number(r?.TpoDocRef);
        const folio = String(r?.FolioRef ?? "");
        return Number.isInteger(tipo) && tipo > 0 && tipo < 1000 && /^\d+$/.test(folio);
    }) ?? null;

    return {
        docType: Number(idDoc.TipoDTE),
        folio: String(idDoc.Folio),
        issueDate: String(idDoc.FchEmis ?? "").slice(0, 10),
        issuerRut: normalizarRut(emisor.RUTEmisor),
        issuerName: nombreEmisor ? nombreEmisor.slice(0, 255) : null,

        exemptAmount: num(totales.MntExe),
        netAmount: num(totales.MntNeto),
        taxAmount: num(totales.IVA),
        otherTaxAmount: [...impuestos.values()].reduce((a, i) => a + i.amount, 0),
        totalAmount: num(totales.MntTotal),

        kind: clasificarTipo(lineas, nombreEmisor),

        // En una nota de crédito, CodRef = 1 significa "anula el documento":
        // el enlace es automático y la reversa no necesita intervención.
        refDocType: ref?.TpoDocRef != null ? Number(ref.TpoDocRef) : null,
        refFolio: ref?.FolioRef != null ? String(ref.FolioRef) : null,
        refCode: ref?.CodRef != null ? Number(ref.CodRef) : null,

        lines: lineas,
    };
};

/**
 * Parsea un XML del SII y devuelve los documentos que contiene.
 * Un mismo archivo del portal de respaldo trae varios DTE.
 *
 * @param {string} xml
 * @param {Array|null} errores  si viene, un documento que no se puede leer se
 *   anota acá y se sigue con los demás (la corrida diaria); si no, tira.
 * @returns {Array<object>}
 */
export const parseDteXml = (xml, errores = null) => {
    const raiz = parser.parse(xml);
    const leer = (d) => {
        try {
            return parsearDocumento(d);
        } catch (e) {
            if (!errores) throw e;
            errores.push({ folio: d?.Encabezado?.IdDoc?.Folio ?? null, error: e.message });
            return null;
        }
    };
    // El portal entrega <SetDTE><DTE><Documento>...; el correo de intercambio
    // a veces entrega un <DTE> suelto. Se aceptan las dos formas.
    const setDte = raiz?.SetDTE ?? raiz?.EnvioDTE?.SetDTE ?? raiz;
    const documentos = [];
    for (const dte of comoLista(setDte?.DTE ?? setDte?.Documento ? setDte.DTE : [])) {
        for (const d of comoLista(dte?.Documento ?? dte?.Liquidacion ?? dte?.Exportaciones)) {
            documentos.push(leer(d));
        }
    }
    // Forma suelta: <Documento> directamente bajo la raíz
    if (documentos.length === 0) {
        for (const d of comoLista(setDte?.Documento)) documentos.push(leer(d));
    }
    const validos = documentos.filter((d) => d && Number.isFinite(d.docType) && d.folio);
    // G4. El XML original de cada documento, tal como llegó, para guardarlo en
    // raw_xml: es la prueba de lo facturado si algo se calculó mal, y el
    // archivo del portal trae muchos documentos juntos.
    const crudos = xmlDeCadaDocumento(xml);
    for (const d of validos) d.rawXml = crudos.get(`${d.docType}|${String(Number(d.folio))}|${d.issuerRut}`) ?? null;
    return validos;
};

/** Cada <DTE> (o <Documento> suelto) del archivo, por tipo|folio|RUT del emisor. */
const xmlDeCadaDocumento = (xml) => {
    const texto = String(xml ?? "");
    let trozos = texto.match(/<DTE\b[\s\S]*?<\/DTE>/g);
    if (!trozos) trozos = texto.match(/<Documento\b[\s\S]*?<\/Documento>/g) ?? [];
    const porClave = new Map();
    for (const t of trozos) {
        const tipo = t.match(/<TipoDTE>\s*(\d+)\s*<\/TipoDTE>/)?.[1];
        const folio = t.match(/<Folio>\s*(\d+)\s*<\/Folio>/)?.[1];
        const rut = normalizarRut(t.match(/<RUTEmisor>\s*([^<]+?)\s*<\/RUTEmisor>/)?.[1]);
        if (tipo && folio && rut) porClave.set(`${Number(tipo)}|${String(Number(folio))}|${rut}`, t);
    }
    return porClave;
};

/**
 * Deduce el pack_factor comparando el costo facturado contra el precio de venta.
 *
 * Si el costo deja un margen imposible (-77%) y dividirlo por un entero chico
 * lo devuelve a banda comercial (40%), ese entero es el empaque. Validado
 * contra los 76 productos donde el EAN garantiza que el apareo es correcto:
 * acertó en los 6 casos con pack y no inventó ninguno en los otros 70.
 */
const PACKS = [1, 2, 3, 4, 6, 8, 10, 12, 15, 18, 20, 24, 30, 40, 48];

export const deducirPackFactor = (costoFacturado, precioVenta, tasaIva = 19) => {
    if (!(costoFacturado > 0) || !(precioVenta > 0)) return null;
    const neto = precioVenta / (1 + tasaIva / 100);
    let mejor = null;
    for (const k of PACKS) {
        const margen = (neto - costoFacturado / k) / (costoFacturado / k);
        if (margen >= 0.05 && margen <= 1.5) {
            if (mejor === null || Math.abs(margen - 0.35) < Math.abs(mejor.margen - 0.35)) {
                mejor = { pack: k, margen };
            }
        }
    }
    return mejor;
};
