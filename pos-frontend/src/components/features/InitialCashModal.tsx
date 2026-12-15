import React, { useState } from 'react';
import { useCashSession } from '../../contexts/CashSessionContext';
import { useAuth } from '../../contexts/AuthContext';
import { useAppContext } from '../../contexts/AppContext';
import { apiService } from '../../services/apiService';
import { Input } from '../ui/Input';
import { Button } from '../ui/Button';
import { Numpad } from '../ui/Numpad';
import type { CashSession } from '../../types/definitions';
import { formatThousands, parseThousands } from '../../utils/numberFormatters';

export const InitialCashModal: React.FC = () => {
    const { setSession } = useCashSession();
    const { showModal } = useAppContext();
    const [amount, setAmount] = useState('');
    const [isLoading, setIsLoading] = useState(false);

    const { user } = useAuth(); // Needed for employeeId

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        const startAmount = parseThousands(amount);
        if (isNaN(startAmount) || startAmount < 0) {
            showModal('Monto Inválido', 'Por favor, ingrese un número válido para el fondo de caja inicial.', 'error');
            return;
        }

        if (!user || !user.id) {
            showModal('Error de Usuario', 'No se ha podido identificar al usuario logueado.', 'error');
            return;
        }

        setIsLoading(true);
        try {
            const newSession = await apiService.post<CashSession>('/cash-sessions/open', {
                employeeId: user.id,
                startAmount
            });
            if (setSession) setSession(newSession);
        } catch (error: any) {
            showModal('Error al Iniciar Caja', error.message, 'error');
        } finally {
            setIsLoading(false);
        }
    };

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-gray-200">
            <div className="bg-white rounded-xl shadow-xl w-full max-w-sm m-4 p-6">
                <h3 className="text-xl font-bold text-gray-900 mb-4 text-center">Iniciar Sesión de Caja</h3>
                <form onSubmit={handleSubmit} className="space-y-4">
                    <p className="text-gray-600 text-center text-sm font-medium">No hay una sesión de caja activa. Ingrese el monto inicial para continuar.</p>
                    <Input
                        label="Monto Inicial en Caja ($)"
                        type="text"
                        value={formatThousands(amount)}
                        readOnly
                        placeholder="0"
                        className="text-center text-3xl sm:text-4xl font-extrabold tracking-wider text-blue-950 py-3 bg-blue-50/60 border-2 border-blue-300 rounded-xl shadow-sm cursor-default"
                    />
                    <Numpad value={amount} onChange={setAmount} />
                    <Button type="submit" className="w-full mt-2 bg-blue-600 text-white font-bold py-3 text-base" size="lg" disabled={isLoading || !amount || parseThousands(amount) < 0}>
                        {isLoading ? 'Iniciando...' : 'Iniciar Caja'}
                    </Button>
                </form>
            </div>
        </div>
    );
};