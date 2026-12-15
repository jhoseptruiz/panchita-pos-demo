// Conector con el SII: autenticación con clave tributaria y descarga de los
// DTE recibidos desde el portal MIPYME.
//
// ⚠️ La clave tributaria es más poderosa que el certificado digital dentro del
// portal: con ella se declara el F29 y se modifican datos del contribuyente.
// Desde el 18/10 corre igual en el servidor del local, con la clave en el .env,
// porque es lo que mantiene vivo el módulo de compras (decisión del dueño; ver
// "Plan — Salida a producción" en Notion). Por eso viene apagado salvo que se
// declare SII_HABILITADO=true, y por eso importa tanto cerrar cada sesión.
//
// El certificado digital NO hace falta: la guía oficial del SII para respaldar
// DTE recibidos dice "Autentíquese con su RUT y clave secreta".
import { parseDteXml } from "./dte.service.js";
import { AppDataSource } from "../config/dataSource.js";

const LOGIN = "https://zeusr.sii.cl/cgi_AUT2000/CAutInicio.cgi";
const HOME = "https://misiir.sii.cl/cgi_misii/siihome.cgi";
const RESPALDO = "https://www1.sii.cl/cgi-bin/Portal001";
const LISTA = `${RESPALDO}/lista_documentos.cgi`;
const DESCARGA = `${RESPALDO}/download.cgi`;
const RCV_UI = "https://www4.sii.cl/consdcvinternetui/";
const RCV_NS = "cl.sii.sdi.lob.diii.consdcv.data.api.interfaces.FacadeService";


/** Tope duro del portal por descarga. Medido: 20 pasa, 21 devuelve error. */
export const MAX_DOCS_POR_DESCARGA = 20;

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
           "(KHTML, like Gecko) Chrome/126.0 Safari/537.36";

export const siiHabilitado = () => process.env.SII_HABILITADO === "true";

const credenciales = () => {
    const rut = process.env.SII_RUT;
    const clave = process.env.SII_CLAVE;
    if (!rut || !clave) throw new Error("Faltan SII_RUT y SII_CLAVE en el entorno");
    return { rut, clave };
};

// ---------------------------------------------------------------------------
// Errores del portal
// ---------------------------------------------------------------------------

/**
 * El portal viejo comunica sus errores por alert() de JavaScript, no en el HTML
 * visible ni en el <title>. Quien clasifique por título pierde el motivo entero:
 * para un RUT sin datos la respuesta trae <title>Seleccionar empresa</title>
 * mientras el alert dice "No existe información en MIPYME para el rut ingresado".
 */
export const extraerAlertas = (html = "") => {
    const fuera = [];
    const re = /alert\s*\(\s*(['"])([\s\S]*?)\1\s*\)/g;
    let m;
    while ((m = re.exec(html)) !== null) {
        // La página VÁLIDA trae un alert COMENTADO en el template
        // (//alert("Maximo numero de docmentos...")). Tomarlo por bueno hace
        // creer que un listado correcto falló.
        const inicio = html.lastIndexOf("\n", m.index) + 1;
        const antes = html.slice(inicio, m.index).replace(/[a-z]+:\/\//gi, "");
        if (antes.includes("//")) continue;

        const texto = m[2]
            // El portal escapa los acentos como \uXXXX dentro del string de JS.
            // Sin decodificarlos, "No existe informaci\u00f3n" no calza con
            // ningún patrón y el error se clasifica mal.
            .replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
            .replace(/\\x([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
            .replace(/\\(['"\\])/g, "$1").replace(/\\[rnt]/g, " ")
            .replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&")
            .replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
        if (texto) fuera.push(texto);
    }
    return fuera;
};

export const errorDePortal = (html = "", fallback = "respuesta inesperada del portal") => {
    const alertas = extraerAlertas(html);

    if (/recaptcha/i.test(html) && alertas.length === 0) {
        const e = new Error("El SII activó el captcha en el respaldo MIPYME: " +
                            "no se puede automatizar mientras esté encendido");
        e.code = "SII_CAPTCHA";
        return e;
    }
    // Un alert es un veredicto; VARIOS son el catálogo de errores del template,
    // ninguno ejecutado. Confundirlos lleva a marcar un comercio como "sin
    // datos" y abortar una carga que venía bien.
    if (alertas.length > 1) {
        const e = new Error(`El portal devolvió ${alertas.length} mensajes del template sin un ` +
                            `veredicto único:\n  - ${alertas.join("\n  - ")}`);
        e.code = "SII_INDETERMINADO";
        return e;
    }
    if (alertas.length === 1) {
        const e = new Error(`El portal MIPYME respondió: "${alertas[0]}"`);
        e.code = /no existe informaci[oó]n/i.test(alertas[0]) ? "SII_SIN_DATOS" : "SII_RECHAZADO";
        return e;
    }
    // El SII limita las sesiones simultáneas y NO las cierra solas: si el
    // conector no hace logout, se acumulan hasta dejar al contribuyente fuera
    // de su propia cuenta. Esto no se arregla reintentando: hay que esperar a
    // que caduquen.
    if (/superado el m[aá]ximo de sesiones/i.test(html)) {
        const e = new Error(
            "El SII bloqueó el acceso por exceso de sesiones abiertas. " +
            "Hay que esperar a que caduquen. Asegurarse de llamar a cerrarSesion() al terminar.");
        e.code = "SII_MAX_SESIONES";
        return e;
    }
    // "ptr NULL (ptrTkn)" significa sesión caída: no se arregla reintentando
    // igual, hay que volver a autenticar.
    if (/ptrTkn|Error 501/i.test(html)) {
        const e = new Error("La sesión del SII expiró");
        e.code = "SII_SESION";
        return e;
    }
    const e = new Error(fallback);
    e.code = "SII_DESCONOCIDO";
    return e;
};

// ---------------------------------------------------------------------------
// Sesión
// ---------------------------------------------------------------------------

class Sesion {
    constructor() { this.cookies = new Map(); }

    encabezado() {
        return [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    }

    guardar(res) {
        const crudas = res.headers.getSetCookie?.() ?? [];
        for (const c of crudas) {
            const [par] = c.split(";");
            const i = par.indexOf("=");
            if (i > 0) this.cookies.set(par.slice(0, i).trim(), par.slice(i + 1).trim());
        }
    }

    async pedir(url, { method = "GET", body = null, headers = {}, timeout = null } = {}) {
        const res = await fetch(url, {
            method, body, redirect: "follow",
            ...(timeout ? { signal: AbortSignal.timeout(timeout) } : {}),
            headers: {
                "User-Agent": UA,
                ...(this.cookies.size ? { Cookie: this.encabezado() } : {}),
                ...headers,
            },
        });
        this.guardar(res);
        return res;
    }
}

// ---------------------------------------------------------------------------
// Sesiones que sobreviven a su proceso (S1)
//
// Un proceso que muere a mitad de una descarga (un OOM, un `docker stop`, el
// PC que se apaga) deja la sesión abierta en el SII, y varias así bloquean a
// la dueña fuera de la cuenta con la que declara. Tres defensas:
//
//   1. Cada sesión se anota en `sii_sesiones` al abrirla y se borra al
//      cerrarla. La próxima vez que alguien entra, primero cierra las que
//      quedaron anotadas: así se cubre hasta el SIGKILL, que no se puede atajar.
//   2. SIGTERM y SIGINT cierran las sesiones abiertas antes de salir.
//   3. Un candado de Postgres (pg_try_advisory_lock) en una conexión propia:
//      nunca dos procesos en el SII a la vez. Si el proceso muere, la conexión
//      se corta y el candado se suelta solo. Por eso, quien tiene el candado
//      sabe que toda fila anotada es huérfana.
// ---------------------------------------------------------------------------

/** Clave del candado del SII. Cualquier número fijo; no se usa para otra cosa. */
export const CANDADO_SII = 24_102_026;

const abiertas = new Set();
let candado = null;          // QueryRunner que retiene el candado mientras haya sesiones
let manejadores = false;

const tomarCandado = async () => {
    if (candado) return;
    if (!AppDataSource.isInitialized) {
        throw new Error("Hay que inicializar la base antes de entrar al SII: " +
                        "sin ella, una sesión que queda abierta no se puede cerrar después");
    }
    const qr = AppDataSource.createQueryRunner();
    await qr.connect();
    const [{ ok }] = await qr.query("SELECT pg_try_advisory_lock($1) AS ok", [CANDADO_SII]);
    if (!ok) {
        await qr.release();
        const e = new Error("Otro proceso está usando el SII. Nunca dos a la vez: se acumulan sesiones.");
        e.code = "SII_OCUPADO";
        throw e;
    }
    candado = qr;
};

const soltarCandado = async () => {
    if (!candado || abiertas.size > 0) return;
    const qr = candado;
    candado = null;
    try { await qr.query("SELECT pg_advisory_unlock($1)", [CANDADO_SII]); } catch { /* se suelta al cortar */ }
    await qr.release();
};

/** Pide la salida al SII con lo que tenga la sesión. Best-effort y con tope de tiempo. */
const salir = async (s) => {
    for (const url of ["https://zeusr.sii.cl/cgi_AUT2000/autLogout.cgi",
                       "https://www.sii.cl/AUT2000/autLogout.cgi"]) {
        try { await s.pedir(url, { timeout: 8000 }); } catch { /* el logout es best-effort */ }
    }
};

/**
 * Cierra en el SII las sesiones que quedaron anotadas de un proceso que murió.
 * Sólo la llama quien tiene el candado: con él tomado, ninguna fila es de un
 * proceso vivo.
 * @returns {Promise<number>} cuántas cerró
 */
const cerrarHuerfanas = async () => {
    const filas = await candado.query("SELECT id, cookies FROM sii_sesiones ORDER BY id");
    for (const f of filas) {
        const s = new Sesion();
        for (const [k, v] of Object.entries(f.cookies || {})) s.cookies.set(k, v);
        await salir(s);
        await candado.query("DELETE FROM sii_sesiones WHERE id = $1", [f.id]);
    }
    if (filas.length > 0) {
        console.warn(`SII: se cerraron ${filas.length} sesión(es) que quedaron abiertas de una corrida anterior`);
    }
    return filas.length;
};

const anotar = async (s) => {
    const cookies = JSON.stringify(Object.fromEntries(s.cookies));
    if (s.anotada) {
        await candado.query("UPDATE sii_sesiones SET cookies = $2 WHERE id = $1", [s.anotada, cookies]);
        return;
    }
    const proceso = `${process.env.HOSTNAME || "?"} pid ${process.pid} ${process.argv[1]?.split("/").pop() || ""}`.trim();
    const [{ id }] = await candado.query(
        "INSERT INTO sii_sesiones (cookies, proceso) VALUES ($1, $2) RETURNING id", [cookies, proceso]);
    s.anotada = id;
};

const instalarManejadores = () => {
    if (manejadores) return;
    manejadores = true;
    for (const [senal, codigo] of [["SIGTERM", 143], ["SIGINT", 130]]) {
        process.once(senal, async () => {
            // Si cerrar tarda, que no quede colgado: a los 15 s sale igual, y la
            // fila anotada la cierra la próxima corrida.
            setTimeout(() => process.exit(codigo), 15_000).unref();
            for (const s of [...abiertas]) await cerrarSesion(s);
            process.exit(codigo);
        });
    }
};

/** Hace el login sobre una sesión (nueva o caída). */
const entrar = async (s) => {
    const { rut, clave } = credenciales();
    const [numero, dv] = rut.replace(/\./g, "").split("-");
    s.cookies.clear();
    s.rcvAbierto = false;

    const cuerpo = new URLSearchParams({
        rut: numero, dv, referencia: HOME, 411: "",
        rutcntr: `${numero}-${dv}`, clave,
    }).toString();

    const res = await s.pedir(LOGIN, {
        method: "POST", body: cuerpo,
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
    });
    const html = await res.text();

    // El SII no devuelve un código de error: responde 200 con el login de nuevo.
    if (html.includes("rutcntr") && html.includes("CAutInicio.cgi")) {
        const e = new Error("El SII rechazó las credenciales");
        e.code = "SII_CREDENCIALES";
        throw e;
    }
    if (!s.cookies.has("TOKEN")) throw errorDePortal(html, "el login no devolvió sesión");

    s.rut = numero; s.dv = dv;
    // El portal viejo espera este flag.
    s.cookies.set("usa_firma_central", "true");
    return s;
};

/**
 * Abre sesión con clave tributaria. La misma sirve para el portal y para el RCV.
 *
 * Antes de entrar toma el candado del SII y cierra las sesiones que hayan
 * quedado colgadas; al entrar, anota la sesión para poder cerrarla aunque el
 * proceso muera (S1). **Hay que llamar a cerrarSesion() al terminar.**
 */
export const autenticar = async () => {
    if (!siiHabilitado()) {
        const e = new Error("El conector del SII está apagado. Definir SII_HABILITADO=true en el .env para encenderlo.");
        e.code = "SII_APAGADO";
        throw e;
    }
    await tomarCandado();
    const s = new Sesion();
    try {
        await cerrarHuerfanas();
        await entrar(s);
        await anotar(s);
    } catch (e) {
        // Si entró pero no se pudo anotar, se sale ahora: sin la fila nadie la cierra después.
        if (s.cookies.has("TOKEN")) await salir(s);
        await soltarCandado();
        throw e;
    }
    abiertas.add(s);
    instalarManejadores();
    return s;
};

/**
 * Vuelve a entrar sobre la MISMA sesión cuando el SII la dio por caída.
 *
 * Antes se abría una sesión nueva y la vieja quedaba en manos de quien la
 * había pasado: el script cerraba la caída y la nueva no la cerraba nadie.
 */
export const reautenticar = async (s) => {
    await salir(s);
    await entrar(s);
    if (candado) await anotar(s);
    return s;
};

/**
 * Cierra la sesión en el SII. **Hay que llamarla siempre al terminar.**
 *
 * El SII no cierra las sesiones solas y limita cuántas puede haber abiertas a
 * la vez. Un conector que autentica y no cierra termina bloqueando la cuenta
 * del contribuyente, que es justo lo que no puede pasar acá: es la cuenta con
 * la que la dueña declara impuestos.
 */
export const cerrarSesion = async (s) => {
    if (!s) return false;
    await salir(s);
    s.cookies.clear();
    if (s.anotada && candado) {
        try { await candado.query("DELETE FROM sii_sesiones WHERE id = $1", [s.anotada]); } catch { /* queda para la próxima */ }
        s.anotada = null;
    }
    abiertas.delete(s);
    await soltarCandado();
    return true;
};

/**
 * Cierra las sesiones colgadas sin abrir una nueva. Es lo primero que hace la
 * sonda y lo que conviene correr después de que algo se cayó.
 * @returns {Promise<number>} cuántas cerró
 */
export const cerrarSesionesColgadas = async () => {
    await tomarCandado();
    try { return await cerrarHuerfanas(); } finally { await soltarCandado(); }
};

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Reintenta con backoff. El portal devuelve 503 y 501 de forma intermitente.
 * Un veredicto del portal (captcha, sin datos, rechazo) no se reintenta.
 */
const reintentar = async (fn, etiqueta, { veces = 4, alReautenticar } = {}) => {
    let ultimo;
    for (let i = 1; i <= veces; i++) {
        try {
            return await fn();
        } catch (e) {
            // SII_INDETERMINADO NO va acá, aunque lo estuvo. Significa que el
            // portal no dio ningún veredicto —devolvió el catálogo de alerts del
            // template, ninguno ejecutado— y eso es exactamente lo que hay que
            // reintentar. Medido: en una sesión de 22 meses fallaron 12, y entre
            // ellos meses que habían bajado sin problema el día anterior. No es
            // el mes: el portal responde así de a ratos, y sin reintento se
            // perdía el mes entero.
            if (["SII_CAPTCHA", "SII_SIN_DATOS", "SII_RECHAZADO",
                 "SII_CREDENCIALES"].includes(e.code)) throw e;
            if (e.code === "SII_SESION" && alReautenticar) await alReautenticar();
            ultimo = e;
            if (i < veces) await dormir(2 ** (i - 1) * 1000);
        }
    }
    throw new Error(`${etiqueta}: falló tras ${veces} intentos — ${ultimo?.message}`);
};

// ---------------------------------------------------------------------------
// Descarga de DTE recibidos
// ---------------------------------------------------------------------------

const camposComunes = (s) => ({
    RUT_EMP: s.rut, DV_EMP: s.dv, RUT_RECP: "", FOLIO: "", FOLIOHASTA: "",
    RZN_SOC: "", TPO_DOC: "", ESTADO: "", ORDEN: "",
});

/**
 * Guarda la página que el portal devolvió cuando no se entendió.
 *
 * Los errores de listado llegan como "no se pudo leer el total" o "N mensajes
 * del template", y con eso no se sabe si era una página de mantención, un
 * captcha o un cambio del portal. Se activa con SII_VOLCAR_HTML=<directorio>.
 */
const volcar = async (html, etiqueta) => {
    const dir = process.env.SII_VOLCAR_HTML;
    if (!dir) return;
    try {
        const { writeFile, mkdir } = await import("node:fs/promises");
        await mkdir(dir, { recursive: true });
        const archivo = `${dir}/sii-${new Date().toISOString().replace(/[:.]/g, "-")}-${etiqueta}.html`;
        await writeFile(archivo, html, "latin1");
    } catch { /* el volcado es diagnóstico: nunca debe tumbar la descarga */ }
};

const contarDocumentos = async (s, desde, hasta) => {
    const body = new URLSearchParams({
        "recaptcha-response": "", ORIGEN: "RCP", FEC_DESDE: desde, FEC_HASTA: hasta,
        NUM_PAG: "1", TPO_ARCHIVO: "dte", ...camposComunes(s),
    }).toString();

    const res = await s.pedir(LISTA, {
        method: "POST", body,
        headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: "https://www1.sii.cl", Referer: LISTA },
    });
    const html = await res.text();
    const m = html.match(/total de documentos[^0-9]{0,40}(\d+)/i);
    if (m) return parseInt(m[1], 10);
    await volcar(html, `listado-${desde}`);
    throw errorDePortal(html, "no se pudo leer el total de documentos");
};

const bajarRango = async (s, desde, hasta) => {
    const qs = new URLSearchParams({
        ...camposComunes(s), ORIGEN: "RCP", FEC_DESDE: desde, FEC_HASTA: hasta, DOWNLOAD: "XML",
    }).toString();
    const res = await s.pedir(`${DESCARGA}?${qs}`, { headers: { Referer: LISTA } });
    const buf = Buffer.from(await res.arrayBuffer());
    const texto = buf.toString("latin1");     // los XML del SII son ISO-8859-1
    if (texto.trimStart().startsWith("<?xml")) return texto;
    await volcar(texto, `descarga-${desde}`);
    throw errorDePortal(texto, "la descarga no devolvió XML");
};

const aFecha = (s) => new Date(`${s}T00:00:00Z`);
const aIso = (d) => d.toISOString().slice(0, 10);

/**
 * Parte el rango por bisección hasta que cada tramo entre en el tope de 20.
 * Exportada aparte para poder probar la lógica sin tocar el SII.
 */
export const partirRango = async (desde, hasta, contar) => {
    const tramos = [];
    const dividir = async (d, h) => {
        const n = await contar(d, h);
        if (n === 0) return;
        if (n <= MAX_DOCS_POR_DESCARGA) { tramos.push({ desde: d, hasta: h, total: n }); return; }
        if (d === h) {
            throw new Error(`El ${d} tiene ${n} documentos y el SII sólo permite ` +
                            `${MAX_DOCS_POR_DESCARGA} por descarga. No es divisible por fecha.`);
        }
        const medio = aIso(new Date((aFecha(d).getTime() + aFecha(h).getTime()) / 2));
        const siguiente = aIso(new Date(aFecha(medio).getTime() + 86400000));
        await dividir(d, medio);
        await dividir(siguiente, h);
    };
    await dividir(desde, hasta);
    // Del más nuevo al más viejo: el primer tramo trae lo reciente, que es lo
    // que a alguien mirando la pantalla le importa primero.
    tramos.sort((a, b) => b.desde.localeCompare(a.desde));
    return tramos;
};

/**
 * Cuántos documentos distintos traen varios XML del portal juntos.
 * Exportada aparte para poder probarla sin tocar el SII.
 */
export const documentosDistintos = (xmls) => {
    const claves = new Set();
    for (const xml of xmls) {
        for (const d of parseDteXml(xml)) claves.add(`${d.issuerRut}|${d.docType}|${Number(d.folio)}`);
    }
    return claves.size;
};

export const INTENTOS_POR_TRAMO = 3;

/**
 * Baja un tramo y comprueba que traiga lo que el listado anunció.
 *
 * El portal a veces anuncia n documentos y el XML trae menos, y no avisa:
 * antes el tramo se daba por completo y esos documentos se perdían en
 * silencio. Cada intento puede traer un subconjunto distinto (A,B,C y después
 * A,B,D), así que se guardan todos y se cuenta la unión. Si después de los
 * intentos sigue corto, NO falla: lo que llegó sirve, y el tramo vuelve
 * marcado `incompleto` para que quien llama lo diga y la conciliación con el
 * RCV lo recupere otro día.
 */
const bajarTramo = async (s, t, reauth, bajar = bajarRango) => {
    const xmls = [];
    let recibidos = 0;
    for (let i = 1; i <= INTENTOS_POR_TRAMO; i++) {
        xmls.push(await reintentar(() => bajar(s, t.desde, t.hasta),
            `descarga ${t.desde}..${t.hasta}`, { alReautenticar: reauth }));
        recibidos = documentosDistintos(xmls);
        if (recibidos >= t.total) break;
        if (i < INTENTOS_POR_TRAMO) await dormir(2000 * i);
    }
    return { ...t, xml: xmls[0], xmls, recibidos, incompleto: recibidos < t.total };
};
export const _bajarTramo = bajarTramo;   // sólo para verificar-b2.mjs

/**
 * Descarga los DTE recibidos de un rango de fechas.
 * @returns {Promise<Array<{desde, hasta, total, xml, xmls, recibidos, incompleto}>>}
 *          Hay que parsear TODOS los `xmls` de cada tramo, no sólo `xml`.
 */
export const descargarRecibidos = async (desde, hasta, { onTramo, sesion = null } = {}) => {
    if (!siiHabilitado()) {
        throw new Error("El conector del SII está apagado. Definir SII_HABILITADO=true " +
                        "en el .env para encenderlo.");
    }
    // La sesión se reutiliza entre llamadas: bajar varios rangos abriendo una
    // sesión por rango hace que el SII corte por exceso de sesiones abiertas.
    const sesionPropia = !sesion;
    const s = sesion ?? await autenticar();
    const reauth = () => reautenticar(s);
    try {

    const tramos = await partirRango(desde, hasta,
        (d, h) => reintentar(() => contarDocumentos(s, d, h), `listado ${d}..${h}`, { alReautenticar: reauth }));


    const salida = [];
    for (const t of tramos) {
        const bajado = await bajarTramo(s, t, reauth);
        if (onTramo) await onTramo(bajado);
        else salida.push(bajado);
    }
    return onTramo ? tramos : salida;
    } finally {
        // Sólo se cierra la sesión que abrió esta función: si se la pasaron,
        // el dueño es quien llama.
        if (sesionPropia) await cerrarSesion(s);
    }
};

// ---------------------------------------------------------------------------
// RCV: índice de conciliación
// ---------------------------------------------------------------------------

/**
 * Consulta el Registro de Compra y Venta.
 *
 * ⚠️ El RCV NO incluye guías de despacho (tipo 52), así que no puede ser la
 * única fuente: las guías sólo llegan por XML.
 * ⚠️ El período tributario NO es el mes de emisión: 22 de 141 documentos del
 * período agosto se emitieron en julio. Para cubrir la emisión de un mes hay
 * que consultar mes-1, mes y mes+1.
 */
export const consultarRCV = async (periodo, tipoDoc = 33, sesion = null) => {
    if (!siiHabilitado()) throw new Error("El conector del SII está apagado");
    // La sesión se puede reutilizar entre consultas. Es importante: una
    // conciliación son 3 períodos x 4 tipos = 12 consultas, y autenticar en
    // cada una hace que el SII corte por exceso de sesiones abiertas.
    const sesionPropia = !sesion;
    const s = sesion ?? await autenticar();
    try {
    if (!s.rcvAbierto) { await s.pedir(RCV_UI); s.rcvAbierto = true; }

    const metodo = "getDetalleCompraExport";
    const res = await s.pedir(`${RCV_UI}services/data/facadeService/${metodo}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Referer: RCV_UI, Origin: "https://www4.sii.cl" },
        body: JSON.stringify({
            metaData: { namespace: `${RCV_NS}/${metodo}`, conversationId: s.cookies.get("TOKEN"),
                        transactionId: crypto.randomUUID(), page: null },
            // El campo es codTipoDoc. Con "tipoDoc" el servicio devuelve HTTP 400.
            data: { rutEmisor: s.rut, dvEmisor: s.dv, ptributario: periodo,
                    operacion: "COMPRA", estadoContab: "REGISTRO", codTipoDoc: tipoDoc },
        }),
    });
    const j = await res.json();
    const filas = j?.data ?? [];
    if (filas.length === 0) return [];

    // El servicio devuelve el CSV de exportación: la primera fila es cabecera.
    const [cabecera, ...resto] = filas;
    const cols = cabecera.split(";").map((c) => c.trim());

    const parsear = (linea) => {
        const partes = linea.split(";");
        const fila = {};
        // Las filas traen un ";" de más al final: sin este corte aparece una
        // columna "undefined" con basura.
        for (let i = 0; i < cols.length; i++) fila[cols[i]] = (partes[i] ?? "").trim();
        return fila;
    };

    // ⚠️ Un documento con VARIOS "otros impuestos" sale como varias filas: la
    // segunda repite RUT y folio pero viene con los montos vacíos. En agosto
    // 2026 son 150 filas para 135 documentos reales. Sin deduplicar, cualquier
    // conciliación cree que faltan documentos que sí están.
    const porDocumento = new Map();
    for (const linea of resto) {
        const f = parsear(linea);
        const clave = `${f["RUT Proveedor"]}|${f.Folio}`;
        const previo = porDocumento.get(clave);
        // Se queda la fila que trae los montos.
        if (!previo || (!previo["Monto Total"] && f["Monto Total"])) {
            porDocumento.set(clave, f);
        }
    }
    return [...porDocumento.values()];
    } finally {
        if (sesionPropia) await cerrarSesion(s);
    }
};
