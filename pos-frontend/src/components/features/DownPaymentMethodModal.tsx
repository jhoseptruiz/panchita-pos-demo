// src/components/features/DownPaymentMethodModal.tsx

import React from 'react';
import { CreditCard, DollarSign } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { Icon } from '../ui/Icon';

interface DownPaymentMethodModalProps {
    isOpen: boolean;
    onClose: () => void;
    downPaymentAmount: number;
    onConfirm: (method: 'efectivo' | 'tarjeta') => void;
}

export const DownPaymentMethodModal: React.FC<DownPaymentMethodModalProps> = ({
    isOpen,
    onClose,
    downPaymentAmount,
    onConfirm,
}) => {
    return (
        <Modal
            isOpen={isOpen}
            onClose={onClose}
            title="Registrar Abono"
            wrapperClassName="z-[70]" // z-index alto para que aparezca sobre el otro modal
        >
            <div className="text-center space-y-4">
                <p className="text-gray-600">Se registrará un abono de:</p>
                <p className="text-4xl font-bold text-blue-600">
                    ${Math.round(downPaymentAmount).toLocaleString('es-CL')}
                </p>
                <p className="font-semibold text-gray-800 pt-4">
                    ¿Cómo se realizó el pago de este abono?
                </p>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
                    <Button
                        onClick={() => onConfirm('efectivo')}
                        className="bg-green-500 hover:bg-green-600 text-white"
                        size="lg"
                    >
                        <Icon icon={DollarSign} /> Efectivo
                    </Button>
                    <Button
                        onClick={() => onConfirm('tarjeta')}
                        className="bg-sky-500 hover:bg-sky-600 text-white"
                        size="lg"
                    >
                        <Icon icon={CreditCard} /> Tarjeta
                    </Button>
                </div>
            </div>
        </Modal>
    );
};