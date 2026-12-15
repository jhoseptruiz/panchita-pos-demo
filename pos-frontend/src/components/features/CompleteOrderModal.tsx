// src/components/features/CompleteOrderModal.tsx

import React, { useState } from 'react';
import { CheckCircle } from 'lucide-react';
import type { CustomerOrder } from '../../types/definitions';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { Icon } from '../ui/Icon';

interface CompleteOrderModalProps {
    isOpen: boolean;
    onClose: () => void;
    order: CustomerOrder | null;
    // La firma cambia: ya no necesita método de pago ni monto.
    onConfirm: (orderId: string) => Promise<void>;
}

// Este componente ahora solo maneja la confirmación de entrega de pedidos ya pagados.
export const CompleteOrderModal: React.FC<CompleteOrderModalProps> = ({ isOpen, onClose, order, onConfirm }) => {
    const [isProcessing, setIsProcessing] = useState(false);

    if (!order) return null;

    const handleConfirm = async () => {
        setIsProcessing(true);
        await onConfirm(order.id);
        setIsProcessing(false);
    };

    return (
        <Modal isOpen={isOpen} onClose={onClose} title="Confirmar Entrega">
            <div className="text-center space-y-4 p-4">
                <p className="text-lg">Este pedido ya ha sido pagado en su totalidad.</p>
                <p>¿Confirmas la entrega del pedido a <span className="font-semibold">{order.customerName}</span>?</p>
                <div className="flex gap-4 pt-4">
                    <Button variant="secondary" onClick={onClose} className="w-full" size="lg" disabled={isProcessing}>
                        Cancelar
                    </Button>
                    <Button onClick={handleConfirm} className="w-full" size="lg" disabled={isProcessing}>
                        <Icon icon={CheckCircle} /> {isProcessing ? 'Procesando...' : 'Sí, confirmar entrega'}
                    </Button>
                </div>
            </div>
        </Modal>
    );
};