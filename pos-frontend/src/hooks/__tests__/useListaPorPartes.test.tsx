// C2: la lista por partes pide de a una página, suma la siguiente sin repetir,
// vuelve al principio con un filtro nuevo, ignora respuestas viejas y cambia
// una fila en su lugar.
import { renderHook, act, waitFor } from '@testing-library/react';

jest.mock('../../constants', () => ({ API_BASE_URL: 'http://caja.local/api' }));
import { useListaPorPartes } from '../useListaPorPartes';

const g = global as any;
type Fila = { id: string; name: string };
const filas = (desde: number, n: number): Fila[] => Array.from({ length: n }, (_, i) => ({ id: `p${desde + i}`, name: `Producto ${desde + i}` }));
const respuesta = (cuerpo: unknown) => ({ ok: true, status: 200, json: async () => cuerpo });

beforeEach(() => {
    g.sessionStorage.setItem('token', 'tok');
    g.fetch = jest.fn(async (url: string) => {
        const u = new URL(url);
        const pagina = Number(u.searchParams.get('page'));
        const lim = Number(u.searchParams.get('limit'));
        return respuesta({ products: filas((pagina - 1) * lim, lim), total: 120, hayMas: pagina * lim < 120 });
    });
});

test('pide la primera página con sus filtros, y la siguiente se suma sin repetir', async () => {
    const { result } = renderHook(() => useListaPorPartes<Fila>('/products', { buscar: 'azucar', categoria: '', tipo: undefined }));
    await waitFor(() => expect(result.current.items).toHaveLength(50));
    const url = new URL(g.fetch.mock.calls[0][0]);
    expect(url.searchParams.get('buscar')).toBe('azucar');
    expect(url.searchParams.has('categoria')).toBe(false);
    expect(url.searchParams.get('page')).toBe('1');
    expect(result.current.total).toBe(120);
    expect(result.current.hayMas).toBe(true);
    act(() => result.current.cargarMas());
    await waitFor(() => expect(result.current.items).toHaveLength(100));
    expect(new Set(result.current.items.map((x) => x.id)).size).toBe(100);
});

test('un filtro nuevo vuelve al principio', async () => {
    const { result, rerender } = renderHook(({ q }) => useListaPorPartes<Fila>('/products', { buscar: q }), { initialProps: { q: 'a' } });
    await waitFor(() => expect(result.current.items).toHaveLength(50));
    act(() => result.current.cargarMas());
    await waitFor(() => expect(result.current.items).toHaveLength(100));
    rerender({ q: 'b' });
    await waitFor(() => expect(new URL(g.fetch.mock.calls.at(-1)[0]).searchParams.get('buscar')).toBe('b'));
    await waitFor(() => expect(result.current.items).toHaveLength(50));
    expect(new URL(g.fetch.mock.calls.at(-1)[0]).searchParams.get('page')).toBe('1');
});

test('una respuesta vieja que llega tarde no pisa la nueva', async () => {
    let soltarVieja: () => void = () => {};
    g.fetch = jest.fn((url: string) => {
        const q = new URL(url).searchParams.get('buscar');
        if (q === 'vieja') return new Promise((r) => { soltarVieja = () => r(respuesta({ products: [{ id: 'v', name: 'vieja' }], total: 1, hayMas: false })); });
        return Promise.resolve(respuesta({ products: [{ id: 'n', name: 'nueva' }], total: 1, hayMas: false }));
    });
    const { result, rerender } = renderHook(({ q }) => useListaPorPartes<Fila>('/products', { buscar: q }), { initialProps: { q: 'vieja' } });
    rerender({ q: 'nueva' });
    await waitFor(() => expect(result.current.items[0]?.id).toBe('n'));
    await act(async () => { soltarVieja(); await Promise.resolve(); });
    expect(result.current.items[0].id).toBe('n');
});

test('cambiar una fila no recarga la lista', async () => {
    const { result } = renderHook(() => useListaPorPartes<Fila>('/products', {}));
    await waitFor(() => expect(result.current.items).toHaveLength(50));
    const pedidos = g.fetch.mock.calls.length;
    act(() => result.current.cambiarFila('p3', { name: 'Editado' }));
    expect(result.current.items[3].name).toBe('Editado');
    act(() => result.current.cambiarFila('p4', null));
    expect(result.current.items).toHaveLength(49);
    expect(g.fetch.mock.calls.length).toBe(pedidos);
});
