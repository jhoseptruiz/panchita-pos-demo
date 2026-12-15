// B1 y B2: la venta viaja con su id; sin respuesta en 10 s se ofrece Reintentar
// con el mismo id (si ya entró, el servidor no la cobra dos veces), y el id se
// renueva cuando la venta entra, cuando se vacía el carro o con un 409.
import React from 'react';
import { renderHook, act } from '@testing-library/react';

jest.mock('../../constants', () => ({ API_BASE_URL: 'http://caja.local/api' }));
import { useCart } from '../useCart';
import { AppContext } from '../../contexts/AppContext';
import { CashSessionContext } from '../../contexts/CashSessionContext';
import { SinRespuestaError } from '../../services/apiService';

type Respuesta = 'colgar' | 'ok' | '409';
let siguiente: Respuesta = 'ok';
let enviadas: any[] = [];
const showModal = jest.fn();
const pan = { id: '11111111-1111-4111-8111-111111111111', name: 'Pan', sellingPrice: 1000, stock: 9, soldByWeight: false } as any;

const respuesta = (status: number, cuerpo: unknown) => ({ ok: status < 400, status, statusText: '', json: async () => cuerpo });

beforeEach(() => {
    jest.useFakeTimers();
    siguiente = 'ok';
    enviadas = [];
    showModal.mockReset();
    (global as any).fetch = jest.fn((url: string, cfg: any) => {
        if (!url.endsWith('/sales/process')) return Promise.resolve(respuesta(200, {}));
        const cuerpo = JSON.parse(cfg.body);
        enviadas.push(cuerpo);
        if (siguiente === 'colgar') {
            return new Promise((_, rechazar) => cfg.signal?.addEventListener('abort', () => rechazar(new Error('abort'))));
        }
        if (siguiente === '409') return Promise.resolve(respuesta(409, { message: 'Ya se había registrado con otros productos.' }));
        return Promise.resolve(respuesta(201, { id: cuerpo.sale_id }));
    });
});
afterEach(() => jest.useRealTimers());

const montar = () => {
    const envoltorio = ({ children }: { children: React.ReactNode }) => (
        <AppContext.Provider value={{ showModal }}>
            <CashSessionContext.Provider value={{ session: null, setSession() {}, isLoading: false, updateTurnoverAndBalance() {} } as any}>
                {children}
            </CashSessionContext.Provider>
        </AppContext.Provider>
    );
    const { result } = renderHook(() => useCart(), { wrapper: envoltorio });
    act(() => result.current.handleCartUpdate(pan, 2));
    return result;
};

/** Cobra y devuelve el error, si lo hubo. Con 'colgar', avanza los 10 s de espera. */
const cobrar = async (h: ReturnType<typeof montar>) => {
    let error: any = null;
    await act(async () => {
        const p = h.current.processSale('efectivo', { amountPaid: 2000 }).catch((e: unknown) => { error = e; });
        if (siguiente === 'colgar') jest.advanceTimersByTime(10_000);
        await p;
    });
    return error;
};

test('sin respuesta en 10 s: SinRespuestaError, sin el aviso de error, y Reintentar manda el mismo id', async () => {
    const h = montar();
    siguiente = 'colgar';
    expect(await cobrar(h)).toBeInstanceOf(SinRespuestaError);
    expect(showModal).not.toHaveBeenCalled();
    expect(enviadas[0].sale_id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    siguiente = 'ok';
    expect(await cobrar(h)).toBeNull();
    expect(enviadas[1].sale_id).toBe(enviadas[0].sale_id);
});

test('cuando la venta entra, la siguiente lleva otro id', async () => {
    const h = montar();
    await cobrar(h);
    await cobrar(h);
    expect(enviadas[1].sale_id).not.toBe(enviadas[0].sale_id);
});

test('un 409 lanza, muestra el mensaje del servidor y renueva el id', async () => {
    const h = montar();
    siguiente = '409';
    expect((await cobrar(h))?.status).toBe(409);
    expect(showModal).toHaveBeenCalledWith('Error de Transacción', expect.stringContaining('otros productos'), 'error');
    siguiente = 'ok';
    await cobrar(h);
    expect(enviadas[1].sale_id).not.toBe(enviadas[0].sale_id);
});

test('vaciar el carro renueva el id aunque la venta haya quedado en duda', async () => {
    const h = montar();
    siguiente = 'colgar';
    await cobrar(h);
    act(() => h.current.clearCart());
    act(() => h.current.handleCartUpdate(pan, 1));
    siguiente = 'ok';
    await cobrar(h);
    expect(enviadas[1].sale_id).not.toBe(enviadas[0].sale_id);
});
