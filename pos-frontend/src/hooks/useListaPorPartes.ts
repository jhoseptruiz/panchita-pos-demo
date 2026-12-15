// C2. Una lista larga que llega por partes: el servidor filtra, ordena y corta;
// la pantalla muestra la primera página y pide la siguiente al llegar al final
// (un marcador al fondo de la lista, sin botón). Si cambia un filtro vuelve al
// principio. Editar una fila la cambia en su lugar: la lista no se recarga y no
// se pierde dónde se estaba. La usan el Inventario, el catálogo de pedidos, el
// histórico de actividad y los pedidos de clientes.
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiService } from '../services/apiService';

type Valor = string | number | boolean | null | undefined;
/** Cómo viene cada página: { products } (productos) o { items } (lo demás), con total y hayMas. */
type Pagina<T> = { products?: T[]; items?: T[]; total?: number; hayMas: boolean };

/** El valor `ms` después de que deja de cambiar: para buscar mientras se escribe. */
export const useDiferido = <V,>(valor: V, ms = 250): V => {
    const [diferido, setDiferido] = useState(valor);
    useEffect(() => {
        const t = setTimeout(() => setDiferido(valor), ms);
        return () => clearTimeout(t);
    }, [valor, ms]);
    return diferido;
};

/**
 * Un marcador al fondo de una lista: llama a `fn` cuando se ve (y de nuevo si
 * sigue a la vista después de cargar). Para las listas que no van por número de
 * página, como el histórico de actividad, que va por fecha.
 */
export const useAlFondo = (fn: () => void, deps: unknown[]) => {
    const ultima = useRef(fn);
    ultima.current = fn;
    const obs = useRef<IntersectionObserver | null>(null);
    const el = useRef<HTMLElement | null>(null);
    const observar = useCallback(() => {
        obs.current?.disconnect();
        if (!el.current || typeof IntersectionObserver === 'undefined') return;
        obs.current = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) ultima.current(); }, { rootMargin: '300px' });
        obs.current.observe(el.current);
    }, []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(observar, deps);
    useEffect(() => () => obs.current?.disconnect(), []);
    return useCallback((nodo: HTMLElement | null) => { el.current = nodo; observar(); }, [observar]);
};

export function useListaPorPartes<T extends { id: string }>(
    ruta: string | null,
    filtros: Record<string, Valor>,
    { porPagina = 50 }: { porPagina?: number } = {},
) {
    const [items, setItems] = useState<T[]>([]);
    const [total, setTotal] = useState<number | null>(null);
    const [hayMas, setHayMas] = useState(false);
    const [cargando, setCargando] = useState(ruta !== null);
    const [error, setError] = useState<string | null>(null);
    const pagina = useRef(0);
    const turno = useRef(0);          // sólo vale la respuesta del último pedido
    const clave = JSON.stringify(filtros);

    const cargar = useCallback(async (numero: number) => {
        if (ruta === null) return;
        const mio = ++turno.current;
        setCargando(true);
        const params = new URLSearchParams();
        for (const [k, v] of Object.entries(JSON.parse(clave) as Record<string, Valor>)) {
            if (v !== undefined && v !== null && v !== '' && v !== false) params.set(k, String(v));
        }
        params.set('page', String(numero));
        params.set('limit', String(porPagina));
        try {
            const r = await apiService.get<Pagina<T>>(`${ruta}${ruta.includes('?') ? '&' : '?'}${params.toString()}`);
            if (mio !== turno.current) return;
            const nuevos = r.products ?? r.items ?? [];
            setItems((antes) => (numero === 1 ? nuevos : [...antes, ...nuevos.filter((n) => !antes.some((a) => a.id === n.id))]));
            setTotal(r.total ?? null);
            setHayMas(Boolean(r.hayMas));
            pagina.current = numero;
            setError(null);
        } catch (e: any) {
            if (mio === turno.current) setError(e?.message || 'No se pudo cargar la lista.');
        } finally {
            if (mio === turno.current) setCargando(false);
        }
    }, [ruta, clave, porPagina]);

    // Un filtro nuevo vuelve al principio.
    useEffect(() => { cargar(1); }, [cargar]);

    const cargarMas = useCallback(() => {
        if (!cargando && hayMas) cargar(pagina.current + 1);
    }, [cargando, hayMas, cargar]);

    // El marcador al fondo: cuando se ve, pide la página siguiente.
    const observador = useRef<IntersectionObserver | null>(null);
    const elemento = useRef<HTMLElement | null>(null);
    const ultimoCargarMas = useRef(cargarMas);
    ultimoCargarMas.current = cargarMas;
    const observar = useCallback(() => {
        observador.current?.disconnect();
        const el = elemento.current;
        if (!el || typeof IntersectionObserver === 'undefined') return;
        observador.current = new IntersectionObserver((entradas) => {
            if (entradas.some((e) => e.isIntersecting)) ultimoCargarMas.current();
        }, { rootMargin: '300px' });
        observador.current.observe(el);
    }, []);
    const marcador = useCallback((el: HTMLElement | null) => {
        elemento.current = el;
        observar();
    }, [observar]);
    // Después de cada página se vuelve a mirar: si el marcador sigue a la vista
    // (una página corta, una pantalla alta), pide la siguiente.
    useEffect(() => { if (!cargando) observar(); }, [items.length, cargando, observar]);
    useEffect(() => () => observador.current?.disconnect(), []);

    /** Cambia una fila en su lugar (o la saca, con null), sin recargar la lista. */
    const cambiarFila = useCallback((id: string, cambio: Partial<T> | null) => {
        setItems((antes) => (cambio === null ? antes.filter((x) => x.id !== id) : antes.map((x) => (x.id === id ? { ...x, ...cambio } : x))));
    }, []);

    return { items, total, hayMas, cargando, error, cargarMas, marcador, cambiarFila, recargar: () => cargar(1) };
}
