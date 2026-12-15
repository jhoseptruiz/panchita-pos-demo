import React, { useState, useEffect } from 'react';
import type { Product } from '../../types/definitions';
import { Modal } from '../ui/Modal';
import { Input } from '../ui/Input';
import { Button } from '../ui/Button';
import { Package } from 'lucide-react';
import { Numpad } from '../ui/Numpad';

import { formatThousands } from '../../utils/numberFormatters';

interface QuantityInputModalProps {
    isOpen: boolean;
    onClose: () => void;
    product: Product | null;
    onConfirm: (product: Product, quantity: number) => void;
}

export const QuantityInputModal: React.FC<QuantityInputModalProps> = ({ isOpen, onClose, product, onConfirm }) => {
    const [quantity, setQuantity] = useState('');

    useEffect(() => {
        if (isOpen) {
            setQuantity('');
        }
    }, [isOpen]);

    if (!product) return null;

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        const quantityValue = parseInt(quantity, 10);
        if (isNaN(quantityValue) || quantityValue <= 0) return;
        onConfirm(product, quantityValue);
        onClose();
    };

    const footer = (
        <div className="flex w-full justify-between">
            <Button variant="secondary" onClick={onClose}>Cancelar</Button>
            <Button type="submit" form="quantity-form">Agregar al Carrito</Button>
        </div>
    );

    return (
        <Modal
            isOpen={isOpen}
            onClose={onClose}
            title={`Agregar Producto: ${product.name}`}
            footer={footer}
        >
            <form id="quantity-form" onSubmit={handleSubmit} className="space-y-4">
                <div className="text-center bg-gray-50 p-4 rounded-lg">
                    <p className="text-lg text-gray-600">Precio Unitario</p>
                    <p className="text-4xl font-bold text-blue-600">
                        ${Math.round(product.sellingPrice).toLocaleString('es-CL')}
                    </p>
                </div>
                <Input
                    label="Ingrese la Cantidad"
                    type="text"
                    value={formatThousands(quantity)}
                    readOnly
                    icon={Package}
                    className="text-center text-3xl font-extrabold tracking-wider text-blue-900 cursor-default py-3 bg-blue-50/50 border-2 border-blue-200"
                />
                <Numpad value={quantity} onChange={setQuantity} />
            </form>
        </Modal>
    );
};
