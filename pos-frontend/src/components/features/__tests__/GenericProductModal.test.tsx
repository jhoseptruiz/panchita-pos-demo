// El cuadro distingue al lector de la persona por la velocidad de las teclas:
// el lector manda el código en ráfaga (< 100 ms entre teclas) y termina en
// Enter; una persona teclea de a una. Se prueba con un reloj falso.
import { render, screen, fireEvent, act, cleanup } from '@testing-library/react';
import { GenericProductModal } from '../GenericProductModal';
import type { Escaneo } from '../../../types/definitions';

const desconocido: Escaneo = { tipo: 'desconocido', code: '7802800716401' };
const pendiente: Escaneo = {
    tipo: 'pendiente', code: '7801234567893',
    producto: { id: 'p-1', name: 'Leche Condensada 397 g', code: '7801234567893' }, precio: null,
};

const tecla = (key: string, ms: number) => {
    act(() => { jest.advanceTimersByTime(ms); });
    fireEvent.keyDown(window, { key });
};
/** Una persona: una tecla cada 300 ms. */
const persona = (texto: string) => { for (const k of texto) tecla(k, 300); };
/**
 * El lector: todo seguido, 10 ms entre teclas, y Enter. Antes, la pausa de
 * tomar la pistola: nadie escanea 10 ms después de soltar una tecla.
 */
const lector = (code: string, pausa = 400) => {
    code.split('').forEach((k, i) => tecla(k, i === 0 ? pausa : 10));
    tecla('Enter', 10);
};

const montar = (escaneo: Escaneo | null) => {
    const props = { onClose: jest.fn(), onAdd: jest.fn(), onAddScanned: jest.fn(), onScan: jest.fn() };
    render(<GenericProductModal isOpen escaneo={escaneo} {...props} />);
    return props;
};

beforeEach(() => { jest.useFakeTimers(); });
afterEach(() => { jest.useRealTimers(); });

test('un código desconocido muestra el mismo "Producto no encontrado", con precio', () => {
    montar(desconocido);
    expect(screen.getByText('Producto no encontrado')).toBeTruthy();
    expect(screen.getByText(/7802800716401/)).toBeTruthy();
});

test('la persona teclea el precio y Enter lo agrega', () => {
    const p = montar(desconocido);
    persona('990');
    tecla('Enter', 300);
    expect(p.onAddScanned).toHaveBeenCalledWith(desconocido, 990, false);
    expect(p.onClose).toHaveBeenCalled();
});

test('un escaneo con el cuadro vacío no se pierde en silencio: avisa y no agrega', () => {
    const p = montar(desconocido);
    lector('7790001001234');
    expect(p.onAddScanned).not.toHaveBeenCalled();
    expect(p.onScan).not.toHaveBeenCalled();
    expect(screen.getByText(/Escaneo ignorado/)).toBeTruthy();
});

test('un escaneo con precio confirma este producto y sigue con el código nuevo', () => {
    const p = montar(desconocido);
    persona('1500');
    lector('7790001001234');
    expect(p.onAddScanned).toHaveBeenCalledWith(desconocido, 1500, false);
    expect(p.onScan).toHaveBeenCalledWith('7790001001234');
});

test('los dígitos del lector no se mezclan con el precio', () => {
    const p = montar(desconocido);
    persona('500');
    lector('7790001001234');
    expect(p.onAddScanned).toHaveBeenCalledWith(desconocido, 500, false);
});

test('el pendiente pregunta "¿Es …?" y Enter lo confirma', () => {
    const p = montar(pendiente);
    expect(screen.getByText('¿Es Leche Condensada 397 g?')).toBeTruthy();
    persona('1890');
    tecla('Enter', 300);
    expect(p.onAddScanned).toHaveBeenCalledWith(pendiente, 1890, false);
});

test('"No es esto" lo vende como genérico y lo marca', () => {
    const p = montar(pendiente);
    fireEvent.click(screen.getByText('No es esto'));
    expect(screen.getByText('Producto no encontrado')).toBeTruthy();
    persona('700');
    tecla('Enter', 300);
    expect(p.onAddScanned).toHaveBeenCalledWith(pendiente, 700, true);
});

test('lo ya cobrado vuelve con su precio: basta un Enter', () => {
    const cobrado: Escaneo = { tipo: 'cobrado', code: '7790001001234', nombre: 'Galletas', precio: 990 };
    const p = montar(cobrado);
    tecla('Enter', 300);
    expect(p.onAddScanned).toHaveBeenCalledWith(cobrado, 990, false);
});

test('teclear sobre el precio que vino puesto lo reemplaza, no se le pega', () => {
    // Antes: $990 y teclear 1500 cobraba $9.901.500.
    const cobrado: Escaneo = { tipo: 'cobrado', code: '7790001001234', nombre: 'Galletas', precio: 990 };
    const p = montar(cobrado);
    persona('1500');
    tecla('Enter', 300);
    expect(p.onAddScanned).toHaveBeenCalledWith(cobrado, 1500, false);
});

test('con el teclado de la pantalla también reemplaza, y borrar lo vacía', () => {
    const cobrado: Escaneo = { tipo: 'cobrado', code: '7790001001234', nombre: 'Galletas', precio: 990 };
    montar(cobrado);
    const campo = screen.getByDisplayValue('990') as HTMLInputElement;
    fireEvent.click(screen.getByRole('button', { name: '1' }));
    fireEvent.click(screen.getByRole('button', { name: '2' }));
    expect(campo.value).toBe('12');
    cleanup();
    montar(cobrado);
    tecla('Backspace', 300);
    expect((screen.getByPlaceholderText('0') as HTMLInputElement).value).toBe('');
});

test('sin escaneo es la Venta Rápida de siempre', () => {
    const p = montar(null);
    expect(screen.getByText('Agregar Producto Genérico')).toBeTruthy();
    persona('2000');
    tecla('Enter', 300);
    expect(p.onAdd).toHaveBeenCalledWith(2000);
});

test('el último dígito del precio no se pega al código aunque el lector llegue rápido', () => {
    const p = montar(desconocido);
    persona('500');
    lector('7790001001234', 150);
    expect(p.onAddScanned).toHaveBeenCalledWith(desconocido, 500, false);
    expect(p.onScan).toHaveBeenCalledWith('7790001001234');
});
