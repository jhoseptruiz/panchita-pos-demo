// B2 en el cuadro de pago: si el cobro falla no dice «Venta Exitosa» (antes lo
// decía, con el vuelto, detrás del error), y sin respuesta ofrece Reintentar.
import { render, screen, fireEvent, act } from '@testing-library/react';

jest.mock('../../../constants', () => ({ API_BASE_URL: 'http://caja.local/api' }));
import { PaymentMethodModal } from '../PaymentMethodModal';
import { AppContext } from '../../../contexts/AppContext';
import { SinRespuestaError } from '../../../services/apiService';

const montar = (onProcessSale: jest.Mock, isOrderPayment = false) => render(
    <AppContext.Provider value={{ showModal: jest.fn() }}>
        <PaymentMethodModal isOpen onClose={jest.fn()} totalAmount={2000} cart={[]} onProcessSale={onProcessSale} isOrderPayment={isOrderPayment} />
    </AppContext.Provider>);

const conTarjeta = async () => {
    fireEvent.click(screen.getByRole('button', { name: /Tarjeta/ }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Confirmar Venta/ })); });
};

test('si el servidor rechaza la venta, no muestra «Venta Exitosa»', async () => {
    montar(jest.fn().mockRejectedValue(Object.assign(new Error('«Pan» no está activo.'), { status: 400 })));
    await conTarjeta();
    expect(screen.queryByText('¡Venta Exitosa!')).toBeNull();
    expect(screen.queryByText('No se sabe si la venta entró.')).toBeNull();
});

test('sin respuesta, avisa que no se sabe y el botón pasa a Reintentar', async () => {
    const cobrar = jest.fn().mockRejectedValueOnce(new SinRespuestaError()).mockResolvedValueOnce(undefined);
    montar(cobrar);
    await conTarjeta();
    expect(screen.getByText('No se sabe si la venta entró.')).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Reintentar/ })); });
    expect(cobrar).toHaveBeenCalledTimes(2);
    expect(screen.getByText('¡Venta Exitosa!')).toBeTruthy();
    expect(screen.queryByText('No se sabe si la venta entró.')).toBeNull();
});

test('en el abono de un pedido no ofrece Reintentar: ahí no hay id que lo resguarde', async () => {
    montar(jest.fn().mockRejectedValue(new SinRespuestaError()), true);
    await conTarjeta();
    expect(screen.queryByText('No se sabe si la venta entró.')).toBeNull();
});
