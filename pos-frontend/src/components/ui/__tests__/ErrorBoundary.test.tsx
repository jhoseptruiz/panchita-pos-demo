// B3: una pantalla que se cae no deja la caja en blanco ni tumba a las otras,
// queda anotada en el servidor y Recargar la vuelve a armar.
import { render, screen, fireEvent } from '@testing-library/react';

jest.mock('../../../constants', () => ({ API_BASE_URL: 'http://caja.local/api' }));
import { ErrorBoundary } from '../ErrorBoundary';

let cae = true;
const Inventario = () => {
    if (cae) throw new Error('falla de prueba');
    return <p>Inventario bien</p>;
};

beforeEach(() => {
    cae = true;
    (global as any).fetch = jest.fn().mockResolvedValue({ ok: true, status: 204, json: async () => null });
    jest.spyOn(console, 'error').mockImplementation(() => { /* React avisa del error atrapado: es lo esperado */ });
});
afterEach(() => jest.restoreAllMocks());

test('la pantalla que se cae muestra el aviso y la otra sigue', () => {
    render(<>
        <ErrorBoundary pantalla="inventory"><Inventario /></ErrorBoundary>
        <ErrorBoundary pantalla="sales"><p>Ventas sigue</p></ErrorBoundary>
    </>);
    expect(screen.getByText('Algo falló en esta pantalla')).toBeTruthy();
    expect(screen.getByText('Ventas sigue')).toBeTruthy();
});

test('queda anotada en el servidor, con la pantalla y el error', () => {
    render(<ErrorBoundary pantalla="inventory"><Inventario /></ErrorBoundary>);
    const [url, cfg] = (global as any).fetch.mock.calls[0];
    expect(url).toBe('http://caja.local/api/logs/error-pantalla');
    expect(JSON.parse(cfg.body)).toMatchObject({ pantalla: 'inventory', mensaje: expect.stringContaining('falla de prueba') });
});

test('Recargar vuelve a armar la pantalla, sin recargar la página', () => {
    render(<ErrorBoundary pantalla="inventory"><Inventario /></ErrorBoundary>);
    cae = false;
    fireEvent.click(screen.getByRole('button', { name: /Recargar/ }));
    expect(screen.getByText('Inventario bien')).toBeTruthy();
    expect(screen.queryByText('Algo falló en esta pantalla')).toBeNull();
});
