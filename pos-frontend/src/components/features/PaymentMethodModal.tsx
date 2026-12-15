import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Star, CheckCircle, ArrowLeft, Home, Package, Briefcase, CreditCard, DollarSign, Wifi } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { Icon } from '../ui/Icon';
import { Numpad } from '../ui/Numpad';
import type { CartItem } from '../../types/definitions';
import { apiService, SinRespuestaError } from '../../services/apiService'; // <-- RUTA CORREGIDA
import { useAppContext } from '../../contexts/AppContext';
import { esGenerico } from '../../hooks/useCart';

type SpecialSaleType = 'negocio' | 'produccion' | 'casa';
type Step = 'selection' | 'cash_payment' | 'special_selection' | 'special_sale_auth' | 'confirm_card' | 'sale_confirmed' | 'transfer_payment';

interface ConfirmationData {
    total: number;
    paid: number;
    change: number;
}

interface PaymentMethodModalProps {
    isOpen: boolean;
    onClose: () => void;
    totalAmount: number;
    cart: CartItem[];
    onProcessSale: (paymentMethod: 'efectivo' | 'tarjeta' | 'transferencia' | 'casa' | 'negocio' | 'produccion', details?: { amountPaid?: number }) => Promise<void>;
    isOrderPayment?: boolean;
    // Después de una salida (consumo casa, negocio, producción): vaciar el carro.
    onSalidaRegistrada?: () => void;
    wrapperClassName?: string;
}

export const PaymentMethodModal: React.FC<PaymentMethodModalProps> = ({
    isOpen, onClose, totalAmount, cart, onProcessSale, isOrderPayment = false, wrapperClassName, onSalidaRegistrada
}) => {
    const { showModal } = useAppContext();
    const [step, setStep] = useState<Step>('selection');
    const [amountPaid, setAmountPaid] = useState('');
    const [adminRut, setAdminRut] = useState('');
    const [adminPassword, setAdminPassword] = useState('');
    const [isProcessing, setIsProcessing] = useState(false);
    const [focusedButtonIndex, setFocusedButtonIndex] = useState(0);
    const [specialSaleType, setSpecialSaleType] = useState<SpecialSaleType | null>(null);

    const [confirmationData, setConfirmationData] = useState<ConfirmationData | null>(null);
    // B2. El cobro no tuvo respuesta: no se sabe si entró. Reintentar manda el
    // mismo id (useCart), así que si ya entró no se cobra dos veces. Sólo en la
    // venta: el abono de un pedido no tiene ese resguardo.
    const [sinRespuesta, setSinRespuesta] = useState(false);
    const alFallar = (error: unknown) => {
        if (error instanceof SinRespuestaError && !isOrderPayment) setSinRespuesta(true);
        // Si no, useCart ya mostró el mensaje del servidor.
    };

    // Check for generic product
    const hasGenericProduct = cart.some(esGenerico);

    const buttonRefs = useRef<(HTMLButtonElement | null)[]>([]);
    const confirmButtonRef = useRef<HTMLButtonElement | null>(null);

    const stateRef = useRef({ handleProcessSpecialSale: (_details: any) => { }, step, focusedButtonIndex });
    useEffect(() => { stateRef.current.step = step; stateRef.current.focusedButtonIndex = focusedButtonIndex; });

    const handleProcessSpecialSale = useCallback(async (details: { adminRut?: string, adminPassword?: string, adminBarcode?: string }) => {
        if (isProcessing || !specialSaleType || cart.length === 0) return;
        // Una Venta Rápida o algo escaneado sin ficha no es un producto del inventario.
        const sinFicha = cart.filter(esGenerico);
        if (sinFicha.length > 0) {
            showModal('No se puede registrar la salida',
                `${sinFicha.map(i => `«${i.name}»`).join(', ')} no ${sinFicha.length === 1 ? 'es un producto' : 'son productos'} del inventario. Quíte${sinFicha.length === 1 ? 'lo' : 'los'} del carro e intente de nuevo.`, 'error');
            return;
        }
        setIsProcessing(true);
        // Una variante sale del stock de su producto: su id del carrito es "producto_variante".
        const payload = { items: cart.map(item => ({ product_id: item.productId ?? item.id, quantity: item.quantity })), payment_method: specialSaleType, ...details };
        try {
            await apiService.post('/inventory/out', payload);
            onSalidaRegistrada?.();
            // Mostrar confirmación para salidas también
            setConfirmationData({ total: 0, paid: 0, change: 0 }); // En salidas el monto es irrelevante para el UI actual, o podríamos mostrar costo
            onClose(); // Por ahora mantenemos close para salidas ya que es un flujo distinto, o el usuario puede querer verlo. 
            // PREFERENCIA USUARIO: "venta de cualquier metodo". Salida no es venta. Mantenemos close para salidas.
            showModal('Éxito', `Salida de inventario por '${specialSaleType}' registrada.`, 'success');
        } catch (error: any) {
            showModal("Error en Salida", `No se pudo procesar la salida: ${error.message}`, 'error');
        } finally {
            setIsProcessing(false);
        }
    }, [isProcessing, specialSaleType, cart, showModal, onClose, onSalidaRegistrada]);

    useEffect(() => { stateRef.current.handleProcessSpecialSale = handleProcessSpecialSale; }, [handleProcessSpecialSale]);

    const handleProcessCard = async () => {
        setIsProcessing(true);
        try {
            await onProcessSale('tarjeta', { amountPaid: totalAmount });
            setSinRespuesta(false);
            setConfirmationData({ total: totalAmount, paid: totalAmount, change: 0 });
            setStep('sale_confirmed');
        } catch (error) {
            alFallar(error);
        } finally {
            setIsProcessing(false);
        }
    };

    const handleProcessTransfer = async () => {
        setIsProcessing(true);
        try {
            await onProcessSale('transferencia', { amountPaid: totalAmount });
            setSinRespuesta(false);
            setConfirmationData({ total: totalAmount, paid: totalAmount, change: 0 });
            setStep('sale_confirmed');
        } catch (error) {
            alFallar(error);
        } finally {
            setIsProcessing(false);
        }
    };

    const handleManualSpecialSaleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        const trimmedRut = adminRut.replace(/[*'\s]/g, '').trim();
        if (!adminPassword && (trimmedRut.startsWith('U') || trimmedRut.length >= 8)) {
            handleProcessSpecialSale({ adminBarcode: trimmedRut });
            return;
        }
        if (!adminRut || !adminPassword) return;
        handleProcessSpecialSale({ adminRut, adminPassword });
    };

    const handleCashSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        const paid = parseFloat(amountPaid);
        if (isProcessing || isNaN(paid) || paid < totalAmount) return;

        setIsProcessing(true);
        try {
            await onProcessSale('efectivo', { amountPaid: paid });
            setSinRespuesta(false);
            setConfirmationData({ total: totalAmount, paid: paid, change: paid - totalAmount });
            setStep('sale_confirmed');
        } catch (error) {
            alFallar(error);
        } finally {
            setIsProcessing(false);
        }
    };

    useEffect(() => {
        if (isOpen) {
            setStep('selection');
            setAmountPaid('');
            setAdminRut('');
            setAdminPassword('');
            setIsProcessing(false);
            setFocusedButtonIndex(0);
            setSpecialSaleType(null);
            setConfirmationData(null);
            setSinRespuesta(false);

            // Retry focus logic to handle animation/render delays
            let attempts = 0;
            const interval = setInterval(() => {
                const firstBtn = buttonRefs.current[0];
                if (firstBtn) {
                    firstBtn.focus();
                    if (document.activeElement === firstBtn) {
                        clearInterval(interval);
                    }
                }
                attempts++;
                if (attempts > 10) clearInterval(interval); // Stop after 500ms
            }, 50);

            return () => clearInterval(interval);
        }
    }, [isOpen]);
    useEffect(() => {
        if (!isOpen) return;
        const handleGlobalKeyDown = (e: KeyboardEvent) => {
            const { step: currentStep, focusedButtonIndex: currentFocusedIndex } = stateRef.current;
            const target = e.target as HTMLElement;
            if (['INPUT', 'TEXTAREA'].includes(target.tagName)) return;

            if (['selection', 'special_selection'].includes(currentStep)) {
                e.preventDefault();
                const buttons = buttonRefs.current.filter(Boolean);
                if (buttons.length === 0) return;

                // DOM-BASED NAVIGATION: Trust the browser's focus over internal state
                const activeEl = document.activeElement as HTMLButtonElement;
                const domIndex = buttons.indexOf(activeEl);

                // If focus is lost or not on a button, fallback to current state or 0
                const actualIndex = domIndex !== -1 ? domIndex : currentFocusedIndex;

                let nextIndex = actualIndex;

                if (e.key === 'ArrowUp') {
                    nextIndex = (actualIndex - 1 + buttons.length) % buttons.length;
                } else if (e.key === 'ArrowDown') {
                    nextIndex = (actualIndex + 1) % buttons.length;
                } else if (e.key === 'Enter') {
                    // Trigger click on the actually focused element (or the calculated one)
                    buttons[actualIndex]?.click();
                    return;
                }

                if (nextIndex !== actualIndex) {
                    // 1. Visual Focus (Instant)
                    buttons[nextIndex]?.focus();

                    // 2. State Sync (For styling/process)
                    setFocusedButtonIndex(nextIndex);
                    stateRef.current.focusedButtonIndex = nextIndex;
                }
            } else if (['confirm_card', 'sale_confirmed', 'transfer_payment'].includes(currentStep)) {
                if (e.key === 'Enter' && confirmButtonRef.current && !confirmButtonRef.current.disabled) {
                    e.preventDefault();
                    confirmButtonRef.current.click();
                }
            }
        };

        window.addEventListener('keydown', handleGlobalKeyDown);

        let barcodeHandler: ((e: KeyboardEvent) => void) | null = null;
        if (stateRef.current.step === 'special_sale_auth') {
            let barcodeBuffer = '';
            let scanTimer: NodeJS.Timeout | null = null;
            let lastCharTime = Date.now();

            barcodeHandler = (e: KeyboardEvent) => {
                const now = Date.now();
                const timeDiff = now - lastCharTime;
                lastCharTime = now;

                if (timeDiff > 100 && e.key !== 'Enter') {
                    barcodeBuffer = '';
                }

                if (e.key === 'Enter') {
                    if (scanTimer) clearTimeout(scanTimer);
                    const scanned = barcodeBuffer.replace(/[*'\s]/g, '').trim();
                    barcodeBuffer = '';
                    if (scanned.length >= 4) {
                        e.preventDefault();
                        stateRef.current.handleProcessSpecialSale({ adminBarcode: scanned });
                    }
                    return;
                }
                if (e.key.length > 1) return;
                barcodeBuffer += e.key;

                if (scanTimer) clearTimeout(scanTimer);
                scanTimer = setTimeout(() => {
                    const candidate = barcodeBuffer.replace(/[*'\s]/g, '').trim();
                    if (candidate.length >= 8 && (candidate.startsWith('U') || candidate.startsWith('175'))) {
                        stateRef.current.handleProcessSpecialSale({ adminBarcode: candidate });
                        barcodeBuffer = '';
                    }
                }, 120);
            };
            window.addEventListener('keydown', barcodeHandler);
        }

        return () => {
            window.removeEventListener('keydown', handleGlobalKeyDown);
            if (barcodeHandler) {
                window.removeEventListener('keydown', barcodeHandler);
            }
        };
    }, [isOpen]);

    const change = parseFloat(amountPaid) - totalAmount;

    const renderContent = () => {
        // DO NOT clear buttonRefs here. React handles updates via callbacks.
        // Clearing it manually causes loss of refs on re-renders where DOM doesn't change.
        switch (step) {
            case 'transfer_payment':
                return (<div className="text-center space-y-4"> <h3 className="text-xl font-bold text-gray-800">Pago por Transferencia</h3> <p className="text-gray-600">Monto a transferir:</p> <p className="text-5xl font-bold text-blue-600">${Math.round(totalAmount).toLocaleString('es-CL')}</p> <div className="text-left bg-gray-50 p-4 rounded-lg border"> <h4 className="font-semibold mb-2">Datos de Transferencia</h4> <p><strong>Banco:</strong> Banco Demo</p> <p><strong>Tipo de Cuenta:</strong> CuentaRUT/Cuenta Corriente</p> <p><strong>RUT:</strong> 11.111.111-1</p> <p><strong>Número:</strong> 00012345</p> <p><strong>Nombre:</strong> Panadería Demo SpA</p> </div> <p className="text-sm text-gray-500 pt-2"> Presione 'Confirmar' o la tecla 'Enter' una vez que el pago haya sido verificado. </p> <div className="flex gap-4 pt-2"> <Button ref={el => buttonRefs.current[0] = el} variant="secondary" onClick={() => setStep('selection')} className="w-full" size="lg"> <Icon icon={ArrowLeft} /> Volver </Button> <Button ref={confirmButtonRef} onClick={handleProcessTransfer} className="w-full bg-green-500 hover:bg-green-600" size="lg" disabled={isProcessing}> <Icon icon={CheckCircle} /> {isProcessing ? 'Procesando...' : sinRespuesta ? 'Reintentar' : 'Confirmar y Finalizar'} </Button> </div> </div>);
            case 'confirm_card':
                return (<div className="text-center space-y-6"> <p className="text-xl text-gray-700">Confirmar pago con tarjeta por</p> <p className="text-6xl font-bold text-sky-600">${Math.round(totalAmount).toLocaleString('es-CL')}</p> <div className="flex gap-4 pt-4"> <Button variant="secondary" onClick={() => setStep('selection')} className="w-full" size="lg"><Icon icon={ArrowLeft} /> Volver</Button> <Button ref={confirmButtonRef} onClick={handleProcessCard} className="w-full bg-green-500 hover:bg-green-600 text-white" size="lg" disabled={isProcessing}><Icon icon={CheckCircle} /> {isProcessing ? 'Procesando...' : sinRespuesta ? 'Reintentar' : 'Confirmar Venta'}</Button> </div> </div>);

            case 'sale_confirmed':
                if (!confirmationData) return null;
                return (
                    <div className="text-center space-y-4">
                        <div className="flex justify-center items-center gap-2">
                            <Icon icon={CheckCircle} className="w-12 h-12 text-green-500" />
                            <h3 className="text-3xl font-bold text-gray-800">¡Venta Exitosa!</h3>
                        </div>
                        <div className="grid grid-cols-2 gap-4">
                            <div className="bg-gray-100 p-4 rounded-lg"><p className="text-lg text-gray-600">Total Venta</p><p className="text-4xl font-bold text-blue-600">${Math.round(confirmationData.total).toLocaleString('es-CL')}</p></div>
                            <div className="bg-gray-100 p-4 rounded-lg"><p className="text-lg text-gray-600">Pagado con</p><p className="text-4xl font-bold text-gray-800">${Math.round(confirmationData.paid).toLocaleString('es-CL')}</p></div>
                        </div>

                        {confirmationData.change > 0 ? (
                            <div className="bg-green-100 p-6 rounded-lg border-2 border-green-400">
                                <p className="text-2xl text-green-800">Vuelto a Entregar</p>
                                <p className="text-7xl font-bold text-green-700">${Math.round(confirmationData.change).toLocaleString('es-CL')}</p>
                            </div>
                        ) : (
                            <div className="bg-gray-50 p-4 rounded-lg border border-gray-200">
                                <p className="text-xl text-gray-500">Pago Exacto / Sin Vuelto</p>
                            </div>
                        )}

                        <div className="flex gap-4 pt-4">
                            <Button ref={confirmButtonRef} onClick={onClose} className="w-full bg-blue-600 hover:bg-blue-700 text-white" size="lg">
                                <Icon icon={CheckCircle} /> Finalizar (Nueva Venta)
                            </Button>
                        </div>
                    </div>
                );
            case 'cash_payment':
                const roundedTotal = Math.round(totalAmount);
                const quickAmounts = [roundedTotal, 1000, 2000, 5000, 10000, 20000].filter((v, i, a) => v >= roundedTotal && a.indexOf(v) === i);

                return (
                    <form onSubmit={handleCashSubmit} className="space-y-3">
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
                            {/* COLUMNA IZQUIERDA: Totales, Entrada y Vuelto */}
                            <div className="space-y-3">
                                {/* Total a Pagar */}
                                <div className="bg-blue-50 border border-blue-200 p-2.5 rounded-xl text-center">
                                    <span className="text-xs font-semibold text-blue-700 uppercase tracking-wider block">Total a Pagar</span>
                                    <span className="text-3xl font-extrabold text-blue-700">${roundedTotal.toLocaleString('es-CL')}</span>
                                </div>

                                {/* Input Monto Recibido */}
                                <div>
                                    <label className="block text-xs font-semibold text-gray-700 mb-1">Monto Recibido</label>
                                    <Input
                                        type="text"
                                        value={amountPaid}
                                        readOnly
                                        placeholder="Ingrese o presione billete"
                                        className="text-center text-2xl font-bold bg-white text-gray-900 cursor-default py-2 border-2 border-blue-400 focus:ring-0"
                                    />
                                </div>

                                {/* Botones Rápidos de Billetes */}
                                <div className="grid grid-cols-3 gap-1.5">
                                    {quickAmounts.slice(0, 6).map((amt, idx) => (
                                        <button
                                            key={idx}
                                            type="button"
                                            onClick={() => setAmountPaid(amt.toString())}
                                            className={`py-1.5 px-1 rounded-lg text-xs font-bold border shadow-sm active:scale-95 transition-all cursor-pointer ${
                                                amt === roundedTotal
                                                    ? 'bg-green-600 text-white border-green-700 hover:bg-green-700'
                                                    : 'bg-gray-100 text-gray-800 border-gray-200 hover:bg-gray-200'
                                            }`}
                                        >
                                            {amt === roundedTotal ? 'Exacto' : `$${amt.toLocaleString('es-CL')}`}
                                        </button>
                                    ))}
                                </div>

                                {/* Vuelto a entregar */}
                                {change >= 0 ? (
                                    <div className="bg-green-50 border-2 border-green-400 p-2.5 rounded-xl text-center animate-in fade-in">
                                        <span className="text-xs font-bold text-green-800 uppercase tracking-wider block">Vuelto a Entregar</span>
                                        <span className="text-3xl font-black text-green-700">${Math.round(change).toLocaleString('es-CL')}</span>
                                    </div>
                                ) : (
                                    <div className="bg-gray-50 border border-gray-200 p-2 rounded-xl text-center">
                                        <span className="text-xs text-gray-500 italic">Ingrese un monto igual o mayor al total</span>
                                    </div>
                                )}
                            </div>

                            {/* COLUMNA DERECHA: Teclado Numérico */}
                            <div className="flex flex-col items-center justify-center">
                                <span className="text-xs text-gray-400 mb-1 block md:hidden">Teclado</span>
                                <Numpad value={amountPaid} onChange={setAmountPaid} />
                            </div>
                        </div>

                        {/* BOTONES DE ACCIÓN */}
                        <div className="flex gap-3 pt-2 border-t border-gray-200">
                            <Button
                                type="button"
                                variant="secondary"
                                onClick={() => setStep('selection')}
                                className="w-1/3 py-2.5 font-bold"
                            >
                                Volver
                            </Button>
                            <Button
                                type="submit"
                                className="w-2/3 bg-green-600 hover:bg-green-700 text-white font-bold py-2.5 shadow-md active:scale-[0.99] transition-all text-base"
                                disabled={isProcessing || parseFloat(amountPaid) < totalAmount || isNaN(parseFloat(amountPaid))}
                            >
                                {isProcessing ? 'Procesando...' : sinRespuesta ? 'Reintentar' : 'Realizar Venta'}
                            </Button>
                        </div>
                    </form>
                );

            /* ... inside renderContent switch ... */
            case 'special_selection':
                return (
                    <div className="text-center space-y-4">
                        <p className="text-gray-600">Seleccione el tipo de Salida de Inventario</p>
                        {hasGenericProduct && (
                            <div className="bg-yellow-50 border-l-4 border-yellow-400 p-4 mb-4 text-sm text-yellow-700">
                                <p>Al incluir un producto genérico, solo se permite la salida por <strong>Consumo Casa</strong>.</p>
                            </div>
                        )}
                        <div className="grid grid-cols-1 gap-3 pt-2">
                            <Button ref={el => buttonRefs.current[0] = el} onClick={() => { setSpecialSaleType('casa'); setStep('special_sale_auth'); }} className="w-full bg-emerald-500 hover:bg-emerald-600 text-white" size="lg"><Icon icon={Home} /> Consumo Casa</Button>

                            {!hasGenericProduct && (
                                <>
                                    <Button ref={el => buttonRefs.current[1] = el} onClick={() => { setSpecialSaleType('produccion'); setStep('special_sale_auth'); }} className="w-full bg-amber-500 hover:bg-amber-600 text-white" size="lg"><Icon icon={Package} /> Uso Producción</Button>
                                    <Button ref={el => buttonRefs.current[2] = el} onClick={() => { setSpecialSaleType('negocio'); setStep('special_sale_auth'); }} className="w-full bg-cyan-500 hover:bg-cyan-600 text-white" size="lg"><Icon icon={Briefcase} /> Uso Negocio</Button>
                                </>
                            )}
                        </div>
                        <Button ref={el => buttonRefs.current[3] = el} variant="secondary" onClick={() => setStep('selection')} className="w-full mt-4">Volver</Button>
                    </div>
                );
            case 'special_sale_auth':
                return (<form onSubmit={handleManualSpecialSaleSubmit} className="space-y-4"> <h4 className="text-center font-semibold text-gray-700">Autorización de Administrador</h4> <p className="text-center text-gray-500">Para registrar una salida de tipo <span className="font-bold">{specialSaleType}</span></p> <p className="text-xs text-center text-gray-500">Ingrese las credenciales o escanee el código de barras.</p> <Input label="RUT del Administrador" value={adminRut} onChange={e => setAdminRut(e.target.value)} required placeholder="12.345.678-9" /> <Input label="Contraseña del Administrador" type="password" value={adminPassword} onChange={e => setAdminPassword(e.target.value)} required /> <div className="flex gap-4"> <Button type="button" variant="secondary" onClick={() => setStep('special_selection')} className="w-full">Volver</Button> <Button type="submit" className="w-full" disabled={isProcessing || !adminRut || !adminPassword}> {isProcessing ? 'Procesando...' : 'Confirmar Salida'} </Button> </div> </form>);
            case 'selection':
            default:
                return (<div className="text-center space-y-4"> <div className="grid grid-cols-1 gap-3 pt-2"> <Button ref={el => buttonRefs.current[0] = el} onClick={() => setStep('cash_payment')} className="w-full bg-green-500 hover:bg-green-600 text-white" size="lg"><Icon icon={DollarSign} /> Efectivo</Button> <Button ref={el => buttonRefs.current[1] = el} onClick={() => setStep('confirm_card')} className="w-full bg-sky-500 hover:bg-sky-600 text-white" size="lg"><Icon icon={CreditCard} /> Tarjeta</Button> <Button ref={el => buttonRefs.current[2] = el} onClick={() => setStep('transfer_payment')} className="w-full bg-indigo-500 hover:bg-indigo-600 text-white" size="lg"><Icon icon={Wifi} /> Transferencia</Button> {!isOrderPayment && (<Button ref={el => buttonRefs.current[3] = el} onClick={() => setStep('special_selection')} className="w-full bg-purple-600 hover:bg-purple-700 text-white" size="lg"> <Icon icon={Star} /> Salida de Inventario</Button>)} </div> </div>);
        }
    };

    return (
        <Modal isOpen={isOpen} onClose={onClose} title="Proceso de Pago" wrapperClassName={wrapperClassName}>
            {sinRespuesta && step !== 'sale_confirmed' && (
                <div role="alert" className="mb-4 p-4 rounded-lg border-2 border-amber-400 bg-amber-50 text-amber-900 text-center">
                    <p className="text-lg font-bold">No se sabe si la venta entró.</p>
                    <p>Toque Reintentar: si ya entró, no se cobra dos veces.</p>
                </div>
            )}
            {renderContent()}
        </Modal>
    );
};