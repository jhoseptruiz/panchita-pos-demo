// D5. Mientras la pantalla que lo usa está abierta, escucha los avisos de
// cambios de la caja (GET /api/cambios) y llama a `fn` cuando llega uno de sus
// temas: un pedido tomado en el teléfono aparece al tiro. Con fetch y no con
// EventSource, porque el stream pide el token en Authorization. Al salir de la
// pantalla se cierra; si se corta, vuelve a los 5 s y recarga (lo de mientras
// tanto no llegó). La pantalla de venta no lo usa: no se interrumpe un cobro.
import { useEffect, useRef } from 'react';
import { API_BASE_URL } from '../constants';

export type TemaCaja = 'pedidos' | 'recepcion' | 'revisar';

const REINTENTO_MS = 5000;

export const useCambios = (temas: TemaCaja[], fn: () => void) => {
    const ultima = useRef(fn);
    ultima.current = fn;
    const clave = temas.join(',');

    useEffect(() => {
        if (!clave || typeof ReadableStream === 'undefined') return;
        const mios = new Set(clave.split(','));
        const corte = new AbortController();
        let vivo = true;

        const escuchar = async () => {
            let reconexion = false;
            while (vivo) {
                try {
                    const token = sessionStorage.getItem('token');
                    const r = await fetch(`${API_BASE_URL}/cambios`, {
                        headers: token ? { Authorization: `Bearer ${token}` } : {},
                        cache: 'no-store',
                        signal: corte.signal,
                    });
                    // Sin sesión no se insiste: la pantalla ya lleva al login.
                    if (r.status === 401 || r.status === 403) return;
                    if (!r.ok || !r.body) throw new Error(`${r.status}`);
                    if (reconexion) ultima.current();
                    const lector = r.body.getReader();
                    const dec = new TextDecoder();
                    let resto = '';
                    for (;;) {
                        const { value, done } = await lector.read();
                        if (done) break;
                        resto += dec.decode(value, { stream: true });
                        let i;
                        while ((i = resto.indexOf('\n\n')) >= 0) {
                            const datos = resto.slice(0, i).split('\n').find((l) => l.startsWith('data: '));
                            resto = resto.slice(i + 2);
                            if (!datos) continue;
                            try {
                                const temasAviso: string[] = JSON.parse(datos.slice(6)).temas ?? [];
                                if (temasAviso.some((t) => mios.has(t))) ultima.current();
                            } catch {
                                // un aviso que no se entiende no cambia nada
                            }
                        }
                    }
                } catch {
                    if (!vivo) return;
                }
                reconexion = true;
                await new Promise((r) => setTimeout(r, REINTENTO_MS));
            }
        };
        escuchar();
        return () => {
            vivo = false;
            corte.abort();
        };
    }, [clave]);
};
