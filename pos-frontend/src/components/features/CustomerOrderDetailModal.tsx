// src/components/features/CustomerOrderDetailModal.tsx

import React from 'react';
import { Edit, CheckCircle, Trash2 } from 'lucide-react';
import type { CustomerOrder } from '../../types/definitions';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { StatusBadge } from '../ui/StatusBadge';

interface CustomerOrderDetailModalProps {
    isOpen: boolean;
    onClose: () => void;
    order: CustomerOrder | null;
    onEdit: (order: CustomerOrder) => void;
    onDeliver: (order: CustomerOrder) => void;
    onDelete: (order: CustomerOrder) => void;
}

export const CustomerOrderDetailModal: React.FC<CustomerOrderDetailModalProps> = ({ isOpen, onClose, order, onEdit, onDeliver, onDelete }) => {
    if (!order) return null;

    // --- LÓGICA DE CÁLCULO ACTUALIZADA AQUÍ ---
    // --- LÓGICA DE CÁLCULO ACTUALIZADA AQUÍ ---
    const totalAmount = Math.round(order.totalAmount);
    const downPayment = Math.round(order.downPayment);
    const pendingAmount = totalAmount - downPayment;

    const isFinalState = order.status === 'completado' || order.status === 'cancelado';

    const footer = !isFinalState ? (
        <div className="w-full flex justify-between items-center">
            <div className="flex gap-2">
                <Button variant="secondary" onClick={() => onEdit(order)}>
                    <Icon icon={Edit} /> Editar
                </Button>
                <Button className="bg-green-600 hover:bg-green-700 text-white" onClick={() => onDeliver(order)}>
                    <Icon icon={CheckCircle} /> Marcar como Entregado
                </Button>
                <Button variant="danger" onClick={() => onDelete(order)}>
                    <Icon icon={Trash2} /> Eliminar
                </Button>
            </div>
            <Button variant="secondary" onClick={onClose}>
                Cerrar
            </Button>
        </div>
    ) : (
        <div className="w-full flex justify-end">
            <Button variant="secondary" onClick={onClose}>
                Cerrar
            </Button>
        </div>
    );

    return (
        <Modal
            isOpen={isOpen}
            onClose={onClose}
            title={`Detalle del Pedido #${order.id.substring(0, 8)}`}
            size="3xl"
            footer={footer}
        >
            <div className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2 p-4 bg-gray-50 rounded-lg">
                    <div><strong>Cliente:</strong> {order.customerName}</div>
                    <div><strong>Contacto:</strong> {order.customerPhone || 'No especificado'}</div>
                    <div><strong>Fecha de Entrega:</strong> {new Date(order.deliveryDate).toLocaleString('es-CL', { dateStyle: 'long', timeStyle: 'short' })}</div>
                    <div><strong>Estado:</strong> <StatusBadge status={order.status} /></div>
                    <div><strong>Motivo:</strong> {order.motive || 'No especificado'}</div>
                    <div className="md:col-span-2"><strong>Sabores y Notas:</strong> {order.notes || 'Sin notas adicionales'}</div>
                </div>

                <div>
                    <h4 className="font-bold mb-2 text-gray-700">Productos del Pedido:</h4>
                    <ul className="space-y-2">
                        {order.items.map((item, index) => (
                            <li key={index} className="bg-blue-50 p-3 rounded-md flex justify-between items-center text-sm">
                                <span>{item.description}</span>
                                {/* --- VALOR DE SUBTOTAL REDONDEADO --- */}
                                <span className="font-semibold">${(Math.round(item.unitPrice * item.quantity)).toLocaleString('es-CL')}</span>
                            </li>
                        ))}
                    </ul>
                </div>

                <div className="border-t pt-4 mt-4 text-right space-y-1 text-lg">
                    {/* --- VALORES REDONDEADOS --- */}
                    <p>Total del Pedido: <span className="font-semibold">${totalAmount.toLocaleString('es-CL')}</span></p>
                    <p>Abono Realizado: <span className="font-semibold text-green-600">-${downPayment.toLocaleString('es-CL')}</span></p>
                    <p className="text-xl font-bold border-t pt-2 mt-2">Saldo Pendiente:
                        <span className="text-blue-600">${(isFinalState ? 0 : pendingAmount).toLocaleString('es-CL')}</span>
                    </p>
                </div>
            </div>
        </Modal>
    );
};