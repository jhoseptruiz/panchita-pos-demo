// src/components/features/CloseSessionModal.tsx

import React, { useState, useEffect } from 'react';
import { useCashSession } from '../../contexts/CashSessionContext';
import { useAuth } from '../../contexts/AuthContext';
import { useAppContext } from '../../contexts/AppContext';
import { apiService } from '../../services/apiService';
import { Modal } from '../ui/Modal';
import { Input } from '../ui/Input';
import { Button } from '../ui/Button';
import { Numpad } from '../ui/Numpad';
import type { CashSession } from '../../types/definitions';
import { formatThousands, parseThousands } from '../../utils/numberFormatters';

interface CloseSessionResponse {
    closedSession: CashSession;
    summary: any;
}

interface CloseSessionModalProps {
    isOpen: boolean;
    onClose: () => void;
    onSuccess: (response: CloseSessionResponse) => void;
}

export const CloseSessionModal: React.FC<CloseSessionModalProps> = ({ isOpen, onClose, onSuccess }) => {
    const { session } = useCashSession();
    // K4. Cierre ciego: la cajera cuenta sin ver el esperado. Antes veía el
    // "Saldo del Sistema" y una "Diferencia" que se ponía verde en 0 mientras
    // escribía: bastaba con teclear hasta que cuadrara.
    const { isAdmin } = useAuth();
    const { showModal } = useAppContext();

    const [cashCount, setCashCount] = useState('');
    const [isLoading, setIsLoading] = useState(false);

    useEffect(() => {
        if (isOpen) {
            setCashCount('');
            setIsLoading(false);
        }
    }, [isOpen]);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (isLoading) return;

        const countedAmount = parseThousands(cashCount);
        if (isNaN(countedAmount) || countedAmount < 0) {
            showModal("Monto Inválido", "Por favor ingrese un monto válido.", "error");
            return;
        }

        setIsLoading(true);
        try {
            const payload = { closingCashCount: countedAmount };
            if (!session?.id) throw new Error("No hay sesión activa para cerrar.");
            const response = await apiService.post<CloseSessionResponse>(`/cash-sessions/close/${session.id}`, payload);
            onSuccess(response);
        } catch (error: any) {
            showModal('Error al Cerrar Caja', error.message, 'error');
        } finally {
            setIsLoading(false);
        }
    };

    const expectedAmount = session ? session.currentBalance : 0;
    const countedAmount = parseThousands(cashCount) || 0;
    const difference = countedAmount - expectedAmount;
    const differenceColor = difference === 0 ? 'text-green-600' : (difference > 0 ? 'text-blue-600' : 'text-red-600');

    return (
        <Modal
            isOpen={isOpen}
            onClose={onClose}
            title="Paso 2: Conteo de Efectivo"
            footer={
                <div className="flex w-full justify-between">
                    <Button variant="secondary" onClick={onClose}>Cancelar</Button>
                    <Button type="submit" form="cash-count-form" disabled={isLoading} className="bg-blue-600 text-white font-bold">
                        {isLoading ? 'Procesando...' : 'Confirmar y Ver Resumen'}
                    </Button>
                </div>
            }
        >
            <form id="cash-count-form" onSubmit={handleSubmit} className="space-y-4">
                {!isAdmin && (
                    <p className="text-center text-gray-600 font-medium text-sm">
                        Cuente el efectivo de la caja e ingrese el total.
                    </p>
                )}
                {isAdmin && <div className="grid grid-cols-2 gap-4 text-center">
                    <div className="bg-blue-50 p-3 rounded-lg border border-blue-100">
                        <p className="text-xs font-bold text-blue-800 uppercase tracking-wide">Saldo del Sistema</p>
                        <p className="text-2xl font-black text-blue-900">${Math.round(expectedAmount).toLocaleString('es-CL')}</p>
                    </div>
                    <div className="bg-gray-100 p-3 rounded-lg border border-gray-200">
                        <p className="text-xs font-bold text-gray-700 uppercase tracking-wide">Diferencia</p>
                        <p className={`text-2xl font-black ${differenceColor}`}>{difference >= 0 ? '+' : ''}${Math.round(difference).toLocaleString('es-CL')}</p>
                    </div>
                </div>}
                <Input
                    id="cash-count-input"
                    label="Monto Contado en Caja ($)"
                    type="text"
                    value={formatThousands(cashCount)}
                    readOnly
                    placeholder="0"
                    className="text-center text-3xl sm:text-4xl font-extrabold tracking-wider text-blue-950 py-3 bg-blue-50/60 border-2 border-blue-300 rounded-xl shadow-sm cursor-default"
                />
                <Numpad value={cashCount} onChange={setCashCount} />
            </form>
        </Modal>
    );
};