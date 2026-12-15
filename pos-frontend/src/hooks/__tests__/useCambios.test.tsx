// D5: la pantalla que escucha recarga sólo con sus temas, no insiste sin sesión
// y cierra la conexión al salir.
import { renderHook, act } from '@testing-library/react';
import { ReadableStream as RS } from 'node:stream/web';
import { TextDecoder as TD, TextEncoder as TE } from 'node:util';

jest.mock('../../constants', () => ({ API_BASE_URL: 'http://caja.local/api' }));
import { useCambios } from '../useCambios';

const g = global as any;
g.ReadableStream ??= RS;
g.TextDecoder ??= TD;
const cod = new TE();

/** Un stream abierto al que se le empujan avisos. */
const abierto = () => {
    let empujar: (texto: string) => void = () => {};
    const body = new RS({ start: (c) => { empujar = (t) => c.enqueue(cod.encode(t)); } });
    return { body, empujar: (temas: string[]) => empujar(`event: cambio\ndata: ${JSON.stringify({ temas })}\n\n`) };
};
const espera = (ms = 20) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });

beforeEach(() => { g.sessionStorage.setItem('token', 'tok'); });

test('llama a la pantalla con sus temas y no con los de otras', async () => {
    const s = abierto();
    g.fetch = jest.fn().mockResolvedValue({ ok: true, status: 200, body: s.body });
    const fn = jest.fn();
    renderHook(() => useCambios(['pedidos'], fn));
    await espera();
    expect(g.fetch.mock.calls[0][0]).toBe('http://caja.local/api/cambios');
    expect(g.fetch.mock.calls[0][1].headers.Authorization).toBe('Bearer tok');
    s.empujar(['recepcion', 'revisar']);
    await espera();
    expect(fn).not.toHaveBeenCalled();
    s.empujar(['pedidos']);
    await espera();
    expect(fn).toHaveBeenCalledTimes(1);
});

test('sin sesión (401) no insiste', async () => {
    g.fetch = jest.fn().mockResolvedValue({ ok: false, status: 401, body: null });
    renderHook(() => useCambios(['pedidos'], jest.fn()));
    await espera(100);
    expect(g.fetch).toHaveBeenCalledTimes(1);
});

test('al salir de la pantalla corta la conexión', async () => {
    g.fetch = jest.fn().mockResolvedValue({ ok: true, status: 200, body: abierto().body });
    const { unmount } = renderHook(() => useCambios(['pedidos'], jest.fn()));
    await espera();
    const senal: AbortSignal = g.fetch.mock.calls[0][1].signal;
    expect(senal.aborted).toBe(false);
    unmount();
    expect(senal.aborted).toBe(true);
});

test('sin temas (un cuadro cerrado) no abre nada', async () => {
    g.fetch = jest.fn();
    renderHook(() => useCambios([], jest.fn()));
    await espera();
    expect(g.fetch).not.toHaveBeenCalled();
});
