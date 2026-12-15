import React, { useState, useEffect } from 'react';
import type { Product } from '../../types/definitions';
import { Modal } from '../ui/Modal';
import { Input } from '../ui/Input';
import { Button } from '../ui/Button';
import { Scale } from 'lucide-react';
import { Numpad } from '../ui/Numpad';

interface WeightInputModalProps {
    isOpen: boolean;
    onClose: () => void;
    product: Product | null;
    onConfirm: (product: Product, weight: number) => void;
}

export const WeightInputModal: React.FC<WeightInputModalProps> = ({ isOpen, onClose, product, onConfirm }) => {
    const [weight, setWeight] = useState('');

    useEffect(() => {
        if (isOpen) {
            setWeight('');
        }
    }, [isOpen]);

    if (!product) return null;

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        const weightValue = parseFloat(weight.replace(',', '.'));
        if (isNaN(weightValue) || weightValue <= 0) return;
        onConfirm(product, weightValue);
        onClose();
    };

    const footer = (
        <div className="flex w-full justify-between">
            <Button variant="secondary" onClick={onClose}>Cancelar</Button>
            <Button type="submit" form="weight-form" className="bg-blue-600 text-white font-bold">Agregar al Carrito</Button>
        </div>
    );

    return (
        <Modal
            isOpen={isOpen}
            onClose={onClose}
            title={`Pesar Producto: ${product.name}`}
            footer={footer}
        >
            <form id="weight-form" onSubmit={handleSubmit} className="space-y-4">
                <div className="text-center bg-gray-50 p-4 rounded-lg">
                    <p className="text-lg text-gray-600">Precio por Kilo</p>
                    <p className="text-4xl font-bold text-blue-600">
                        ${Math.round(product.sellingPrice).toLocaleString('es-CL')}
                    </p>
                </div>
                <Input
                    label="Ingrese el Peso (en Kg)"
                    type="text"
                    value={weight}
                    readOnly
                    placeholder="Ej: 0.500"
                    icon={Scale}
                    className="text-center text-3xl sm:text-4xl font-extrabold tracking-wider text-blue-950 py-3 bg-blue-50/60 border-2 border-blue-300 rounded-xl shadow-sm cursor-default"
                />
                <Numpad value={weight} onChange={setWeight} allowDecimal />
            </form>
        </Modal>
    );
};