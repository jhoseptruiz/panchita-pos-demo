// src/components/features/SetQuantityModal.tsx

import React, { useState, useEffect } from 'react';
import { Modal } from '../ui/Modal';
import { Input } from '../ui/Input';
import { Button } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { X } from 'lucide-react';
import { Numpad } from '../ui/Numpad';
import { formatThousands, parseThousands } from '../../utils/numberFormatters';

interface SetQuantityModalProps {
    isOpen: boolean;
    onClose: () => void;
    onConfirm: (quantity: number) => void;
}

export const SetQuantityModal: React.FC<SetQuantityModalProps> = ({ isOpen, onClose, onConfirm }) => {
    const [quantity, setQuantity] = useState('');

    useEffect(() => {
        if (isOpen) {
            setQuantity('');
        }
    }, [isOpen]);

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        const numQuantity = parseThousands(quantity);
        if (!isNaN(numQuantity) && numQuantity > 0) {
            onConfirm(numQuantity);
            onClose();
        }
    };

    return (
        <Modal
            isOpen={isOpen}
            onClose={onClose}
            title="Multiplicar / Cantidad por Defecto"
            footer={
                <div className="flex w-full justify-between">
                    <Button variant="secondary" onClick={onClose}><Icon icon={X} /> Cancelar</Button>
                    <Button type="submit" form="set-quantity-form" className="bg-blue-600 text-white font-bold">Confirmar Cantidad</Button>
                </div>
            }
        >
            <form id="set-quantity-form" onSubmit={handleSubmit} className="space-y-4">
                <p className="text-center text-gray-600 font-medium text-sm">
                    La cantidad que ingrese aquí se aplicará al próximo producto que escanee o seleccione.
                </p>
                <Input
                    label="Cantidad a Multiplicar"
                    type="text"
                    value={formatThousands(quantity)}
                    readOnly
                    placeholder="0"
                    className="text-center text-3xl sm:text-4xl font-extrabold tracking-wider text-blue-950 py-3 bg-blue-50/60 border-2 border-blue-300 rounded-xl shadow-sm cursor-default"
                />
                <Numpad value={quantity} onChange={setQuantity} />
            </form>
        </Modal>
    );
};