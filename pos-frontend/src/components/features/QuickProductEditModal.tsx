import React, { useState, useEffect } from 'react';
import { Modal } from './../ui/Modal';
import { Button } from './../ui/Button';
import { Input } from './../ui/Input';
import { apiService } from '../../services/apiService';
import { useAppContext } from '../../contexts/AppContext';
import { useAuth } from '../../contexts/AuthContext';
import type { Product } from '../../types/definitions';
import { formatThousands, parseThousands } from '../../utils/numberFormatters';

interface QuickProductEditModalProps {
    isOpen: boolean;
    onClose: () => void;
    product: Product | null;
    onSuccess: () => void;
}

export const QuickProductEditModal: React.FC<QuickProductEditModalProps> = ({ isOpen, onClose, product, onSuccess }) => {
    const { showModal } = useAppContext();
    const { canManageInventory } = useAuth();
    const [isLoading, setIsLoading] = useState(false);
    const [stock, setStock] = useState<string>('');
    const [expiryDate, setExpiryDate] = useState<string>('');

    useEffect(() => {
        if (product && isOpen) {
            setStock(product.stock.toString());
            setExpiryDate(product.expiryDate ? product.expiryDate.split('T')[0] : '');
        }
    }, [product, isOpen]);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!product) return;

        setIsLoading(true);
        try {
            await apiService.put(`/products/${product.id}`, {
                ...product,
                // stock ya está normalizado ("2.5"): parseThousands le borraba el punto.
                stock: parseFloat(stock) || 0,
                expiryDate: expiryDate ? new Date(expiryDate).toISOString() : null
            });
            showModal('Éxito', 'Inventario actualizado correctamente.', 'success');
            onSuccess();
            onClose();
        } catch (error: any) {
            showModal('Error', `No se pudo actualizar el producto: ${error.message}`, 'error');
        } finally {
            setIsLoading(false);
        }
    };

    if (!product) return null;

    return (
        <Modal
            isOpen={isOpen}
            onClose={onClose}
            title={`Editar Inventario Rápido: ${product.name}`}
            size="lg"
            footer={
                <div className="flex w-full justify-end gap-3">
                    <Button variant="secondary" onClick={onClose} disabled={isLoading}>Cancelar</Button>
                    <Button type="submit" form="quick-edit-form" disabled={isLoading || !canManageInventory} className="bg-green-600 hover:bg-green-700">
                        {isLoading ? 'Guardando...' : 'Guardar Cambios'}
                    </Button>
                </div>
            }
        >
            <form id="quick-edit-form" onSubmit={handleSubmit} className="space-y-4">
                <Input
                    label="Stock Actual"
                    type="text"
                    inputMode="decimal"
                    value={formatThousands(stock)}
                    onChange={e => {
                        const raw = e.target.value;
                        const num = parseThousands(raw);
                        setStock(num > 0 ? num.toString() : (raw === '' ? '' : stock));
                    }}
                    required
                    disabled={!canManageInventory}
                    className="text-2xl font-extrabold text-blue-950 tracking-wide"
                />
                <Input
                    label="Fecha de Vencimiento"
                    type="date"
                    value={expiryDate}
                    onChange={e => setExpiryDate(e.target.value)}
                    disabled={!canManageInventory}
                />
            </form>
        </Modal>
    );
};
