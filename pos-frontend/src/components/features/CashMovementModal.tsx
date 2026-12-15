import React, { useState, useEffect, useCallback } from 'react';
import { useAppContext } from '../../contexts/AppContext';
import { useCashSession } from '../../contexts/CashSessionContext';
import type { CashSession } from '../../types/definitions';
import { apiService } from '../../services/apiService';
import { Modal } from '../ui/Modal';
import { Input } from '../ui/Input';
import { Select } from '../ui/Select';
import { Button } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { ScanLine, ArrowLeft } from 'lucide-react';
import { Numpad } from '../ui/Numpad';
import { formatThousands, parseThousands } from '../../utils/numberFormatters';

interface CashMovementModalProps {
    isOpen: boolean;
    onClose: () => void;
}

export const CashMovementModal: React.FC<CashMovementModalProps> = ({ isOpen, onClose }) => {
    const { showModal } = useAppContext();
    const { setSession } = useCashSession();

    const [step, setStep] = useState<'DETAILS' | 'AUTHORIZE'>('DETAILS');
    const [type, setType] = useState<'ADD' | 'REMOVE'>('ADD');
    const [amount, setAmount] = useState('');
    const [reasonSelect, setReasonSelect] = useState('Cambio de Monedas / Sencillo');
    const [customReason, setCustomReason] = useState('');
    const [adminRut, setAdminRut] = useState('');
    const [adminPassword, setAdminPassword] = useState('');
    const [isLoading, setIsLoading] = useState(false);

    const reason = reasonSelect === 'Otro' ? customReason : reasonSelect;

    useEffect(() => {
        if (isOpen) {
            setStep('DETAILS');
            setType('ADD');
            setAmount('');
            setReasonSelect('Cambio de Monedas / Sencillo');
            setCustomReason('');
            setAdminRut('');
            setAdminPassword('');
            setIsLoading(false);
        }
    }, [isOpen]);

    const performSubmit = useCallback(async (payload: any) => {
        if (isLoading) return;
        setIsLoading(true);
        try {
            const newSessionState = await apiService.post<CashSession>('/cash-sessions/movements', payload);
            if (setSession) setSession(newSessionState);

            // Si el movimiento se procesó correctamente, intentar abrir la gaveta físicamente
            try {
                await apiService.openCashDrawer('movimiento');
            } catch (printerError) {
                console.warn('Movimiento registrado pero no se pudo abrir la gaveta:', printerError);
            }

            showModal('Éxito', 'El movimiento de caja se ha registrado correctamente.', 'success');
            onClose();
        } catch (error: any) {
            showModal('Error en Movimiento', error.message, 'error');
        } finally {
            setIsLoading(false);
        }
    }, [isLoading, onClose, setSession, showModal]);

    // Listener de código de barras embebido (solo activo en el paso AUTHORIZE)
    useEffect(() => {
        if (!isOpen || step !== 'AUTHORIZE') return;

        let barcodeBuffer = '';
        let scanTimer: NodeJS.Timeout | null = null;
        let lastCharTime = Date.now();

        const handleKeyDown = (e: KeyboardEvent) => {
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
                    setAdminRut('');
                    setAdminPassword('');
                    performSubmit({ type, amount: parseThousands(amount), reason, adminBarcode: scanned });
                }
                return;
            }

            if (e.key.length > 1) return;

            barcodeBuffer += e.key;
            if (scanTimer) clearTimeout(scanTimer);
            scanTimer = setTimeout(() => {
                const candidate = barcodeBuffer.replace(/[*'\s]/g, '').trim();
                if (candidate.length >= 8 && (candidate.startsWith('U') || candidate.startsWith('175'))) {
                    setAdminRut('');
                    setAdminPassword('');
                    performSubmit({ type, amount: parseThousands(amount), reason, adminBarcode: candidate });
                    barcodeBuffer = '';
                }
            }, 120);
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => {
            window.removeEventListener('keydown', handleKeyDown);
            if (scanTimer) clearTimeout(scanTimer);
        };

    }, [isOpen, step, type, amount, reason, performSubmit]);

    const handleNextStep = (e: React.FormEvent) => {
        e.preventDefault();
        const numAmount = parseThousands(amount);
        if (!amount || numAmount <= 0) {
            showModal('Monto Inválido', 'Por favor ingrese un monto mayor a 0', 'error');
            return;
        }
        setStep('AUTHORIZE');
    };

    const handleManualSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        const trimmedRut = adminRut.replace(/[*'\s]/g, '').trim();
        if (!adminPassword && (trimmedRut.startsWith('U') || trimmedRut.length >= 8)) {
            performSubmit({ type, amount: parseThousands(amount), reason, adminBarcode: trimmedRut });
            return;
        }
        performSubmit({ type, amount: parseThousands(amount), reason, adminRut, adminPassword });
    };

    return (
        <Modal
            isOpen={isOpen}
            onClose={onClose}
            title="Gestionar Efectivo de Caja"
            footer={
                <div className="flex w-full gap-3">
                    {step === 'DETAILS' ? (
                        <>
                            <Button variant="secondary" onClick={onClose} className="w-1/2">Cancelar</Button>
                            <Button type="submit" form="cash-details-form" className="w-1/2 bg-blue-600 hover:bg-blue-700 text-white font-bold">Siguiente</Button>
                        </>
                    ) : (
                        <>
                            <Button variant="secondary" onClick={() => setStep('DETAILS')} className="w-1/2">
                                <Icon icon={ArrowLeft} /> Volver
                            </Button>
                            <Button type="submit" form="cash-auth-form" disabled={isLoading} className="w-1/2 bg-green-600 hover:bg-green-700 font-bold text-white">
                                {isLoading ? 'Procesando...' : 'Confirmar'}
                            </Button>
                        </>
                    )}
                </div>
            }
        >
            {step === 'DETAILS' ? (
                <form id="cash-details-form" onSubmit={handleNextStep} className="space-y-4">
                    <div className="flex gap-2 p-1 bg-gray-200 rounded-lg">
                        <button type="button" onClick={() => setType('ADD')} className={`flex-1 p-2 rounded-md font-semibold text-sm cursor-pointer ${type === 'ADD' ? 'bg-green-600 text-white shadow' : 'text-gray-600 hover:bg-gray-300'}`}>Agregar Dinero</button>
                        <button type="button" onClick={() => setType('REMOVE')} className={`flex-1 p-2 rounded-md font-semibold text-sm cursor-pointer ${type === 'REMOVE' ? 'bg-red-600 text-white shadow' : 'text-gray-600 hover:bg-gray-300'}`}>Retirar Dinero</button>
                    </div>
                    <Input
                        label="Monto ($)"
                        type="text"
                        value={formatThousands(amount)}
                        readOnly
                        placeholder="0"
                        className="text-center text-3xl sm:text-4xl font-extrabold tracking-wider text-blue-950 py-3 bg-blue-50/60 border-2 border-blue-300 rounded-xl shadow-sm cursor-default"
                    />
                    <Numpad value={amount} onChange={setAmount} />
                    <Select label="Motivo del Movimiento" value={reasonSelect} onChange={e => setReasonSelect(e.target.value)}>
                        <option value="Cambio de Monedas / Sencillo">Cambio de Monedas / Sencillo</option>
                        <option value="Pago a Proveedor Directo">Pago a Proveedor Directo</option>
                        <option value="Retiro Parcial de Ganancias">Retiro Parcial de Ganancias</option>
                        <option value="Gastos Menores / Caja Chica">Gastos Menores / Caja Chica</option>
                        <option value="Otro">Otro (Especificar)</option>
                    </Select>
                    {reasonSelect === 'Otro' && (
                        <Input label="Escriba el Motivo" value={customReason} onChange={e => setCustomReason(e.target.value)} placeholder="Ej: Pago de flete" required />
                    )}
                </form>
            ) : (
                <form id="cash-auth-form" onSubmit={handleManualSubmit} className="space-y-4">
                    <div className="p-3 bg-gray-50 rounded-lg space-y-3">
                        <h4 className="font-semibold text-gray-700 text-center">Aprobación de Administrador Requerida</h4>
                        <p className="text-xs text-center text-gray-500">Autorice este movimiento escaneando su credencial (código de barras) o ingrese sus datos:</p>
                        <div className="mt-4 p-4 border-2 border-dashed border-gray-300 rounded-lg flex flex-col items-center justify-center bg-white">
                            <Icon icon={ScanLine} className="w-8 h-8 text-gray-400 mb-2 animate-pulse" />
                            <span className="text-sm text-gray-500">Esperando escáner...</span>
                        </div>
                        <div className="relative flex items-center py-2">
                            <div className="flex-grow border-t border-gray-300"></div>
                            <span className="flex-shrink-0 mx-4 text-gray-400 text-xs">O ingrese manual</span>
                            <div className="flex-grow border-t border-gray-300"></div>
                        </div>
                        <Input label="RUT del Administrador" value={adminRut} onChange={e => setAdminRut(e.target.value)} />
                        <Input label="Contraseña del Administrador" type="password" value={adminPassword} onChange={e => setAdminPassword(e.target.value)} />
                    </div>
                </form>
            )}
        </Modal>
    );
};