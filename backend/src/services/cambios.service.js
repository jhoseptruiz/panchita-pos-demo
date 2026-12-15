// Los avisos de cambios para la caja (D5). Lo mismo que Consultas
// (backend-consultas/avisos.js), en la red del local y con el token de la caja:
// la base avisa qué tabla cambió (avisar_cambio(), migration_v24), se juntan
// los de medio segundo y se traducen a los temas de las pantallas que
// escuchan. Sólo escuchan Pedidos de clientes, Recepción y «Por revisar»,
// mientras están abiertas: la pantalla de venta no, para no interrumpir un cobro.
import pg from "pg";

const TEMAS_DE_TABLA = {
    customer_orders: ["pedidos"],
    customer_order_items: ["pedidos"],
    dte_documents: ["recepcion", "revisar"],
    recepciones_pedidas: ["recepcion"],
    suppliers: ["recepcion"],   // clasificar un proveedor nuevo suelta su factura (G2)
    incidencias: ["revisar"],
    cash_sessions: ["revisar"],
};
const TODOS = [...new Set(Object.values(TEMAS_DE_TABLA).flat())];
const JUNTAR_MS = 500;
const LATIDO_MS = Number(process.env.AVISOS_LATIDO_MS) || 25_000;
const MAX_TOTAL = 20;

const conexiones = new Set();   // { res, latido, vence }

const enviar = (c, temas) => c.res.write(`event: cambio\ndata: ${JSON.stringify({ temas })}\n\n`);
const repartir = (temas) => { for (const c of conexiones) enviar(c, temas); };

let tablas = new Set();
let reloj = null;
const anotar = (tabla) => {
    tablas.add(tabla);
    reloj ??= setTimeout(() => {
        reloj = null;
        const temas = [...new Set([...tablas].flatMap((t) => TEMAS_DE_TABLA[t] ?? []))];
        tablas = new Set();
        if (temas.length) repartir(temas);
    }, JUNTAR_MS);
};

// Una conexión aparte de TypeORM para LISTEN. Si se corta vuelve sola, y al
// volver avisa todo: lo que cambió mientras tanto no llegó.
let oyente = null;
let conectando = false;
let espera = 1000;
let yaEscucho = false;

const escuchar = async () => {
    if (oyente || conectando) return;
    conectando = true;
    const cliente = new pg.Client({ connectionString: process.env.DATABASE_URL });
    let caido = false;
    const alCaer = (err) => {
        if (caido) return;
        caido = true;
        if (err) console.error("Avisos de la caja: se cortó la escucha:", err.message);
        if (oyente === cliente) oyente = null;
        cliente.end().catch(() => {});
        setTimeout(escuchar, espera).unref();
        espera = Math.min(espera * 2, 30_000);
    };
    cliente.on("notification", (n) => anotar(n.payload));
    cliente.on("error", alCaer);
    cliente.on("end", () => alCaer(null));
    try {
        await cliente.connect();
        await cliente.query("LISTEN cambios");
        oyente = cliente;
        espera = 1000;
        if (yaEscucho) repartir(TODOS);
        yaEscucho = true;
    } catch (err) {
        alCaer(err);
    } finally {
        conectando = false;
    }
};

const cerrar = (c) => {
    if (!conexiones.delete(c)) return;
    clearInterval(c.latido);
    clearTimeout(c.vence);
    c.res.end();
};

/** GET /api/cambios: el stream (va detrás de verifyToken). Se corta cuando vence el token. */
export const abrir = (req, res) => {
    if (conexiones.size >= MAX_TOTAL) {
        return res.status(503).json({ message: "Hay demasiadas pantallas escuchando cambios." });
    }
    escuchar();
    res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-store",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
    });
    res.write("retry: 5000\n\n");
    const c = { res, latido: null, vence: null };
    c.latido = setInterval(() => res.write(": latido\n\n"), LATIDO_MS);
    const msHastaVencer = req.user?.exp ? req.user.exp * 1000 - Date.now() : null;
    if (msHastaVencer !== null) c.vence = setTimeout(() => cerrar(c), Math.max(0, msHastaVencer));
    conexiones.add(c);
    req.on("close", () => cerrar(c));
};
