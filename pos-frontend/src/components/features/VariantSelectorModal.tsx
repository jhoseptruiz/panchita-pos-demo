// src/components/features/VariantSelectorModal.tsx

import React from 'react';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import type { Product, ProductVariant } from '../../types/definitions';

interface VariantSelectorModalProps {
    isOpen: boolean;
    onClose: () => void;
    product: Product | null;
    onSelectVariant: (product: Product, variant: ProductVariant) => void;
}

export const VariantSelectorModal: React.FC<VariantSelectorModalProps> = ({ isOpen, onClose, product, onSelectVariant }) => {
    if (!product) return null;

    const activeVariants = product.variants?.filter(v => v.isActive) || [];

    if (activeVariants.length === 0) {
        return (
            <Modal isOpen={isOpen} onClose={onClose} title={`Variantes de ${product.name}`}>
                <div className="p-8 text-center text-gray-500">
                    <p>Este producto no tiene variantes activas.</p>
                </div>
            </Modal>
        );
    }

    return (
        <Modal isOpen={isOpen} onClose={onClose} title={`Seleccionar Variante: ${product.name}`}>
            <div className="p-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
                {activeVariants.map(variant => (
                    <Button
                        key={variant.id}
                        onClick={() => {
                            onSelectVariant(product, variant);
                            onClose();
                        }}
                        className="h-auto p-4 flex flex-col justify-center items-center gap-2 border-2 hover:border-blue-500 transition-colors bg-white hover:bg-blue-50 text-gray-800"
                        variant="custom"
                    >
                        <span className="text-lg font-semibold">{variant.variantName}</span>
                        <span className="text-xl font-bold text-blue-600">
                            ${variant.price.toLocaleString('es-CL')}
                        </span>
                    </Button>
                ))}
            </div>
        </Modal>
    );
};
