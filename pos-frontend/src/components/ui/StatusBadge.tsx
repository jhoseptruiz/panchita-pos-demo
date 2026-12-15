// src/components/ui/StatusBadge.tsx

import React from 'react';
import type { CustomerOrderStatus, PurchaseOrderStatus } from '../../types/definitions';

type Status = CustomerOrderStatus | PurchaseOrderStatus;

interface StatusBadgeProps {
    status: Status;
}

export const StatusBadge: React.FC<StatusBadgeProps> = ({ status }) => {

    // Mapeo de estilos y textos para todos los estados posibles
    const statusConfig: Record<Status, { style: string; text: string }> = {
        // Estados de Pedidos de Clientes
        pendiente: { style: 'bg-yellow-100 text-yellow-800 ring-yellow-600/20', text: 'Pendiente' },
        en_preparacion: { style: 'bg-blue-100 text-blue-800 ring-blue-600/20', text: 'En Preparación' },
        listo_para_entrega: { style: 'bg-purple-100 text-purple-800 ring-purple-600/20', text: 'Listo para Entrega' },
        completado: { style: 'bg-green-100 text-green-800 ring-green-600/20', text: 'Completado' },
        cancelado: { style: 'bg-red-100 text-red-800 ring-red-600/20', text: 'Cancelado' },

        // Estados de Pedidos a Proveedores
        ordenado: { style: 'bg-blue-100 text-blue-800 ring-blue-600/20', text: 'Ordenado' },
        recibido: { style: 'bg-yellow-100 text-yellow-800 ring-yellow-600/20', text: 'Recibido' },
        valorizado: { style: 'bg-orange-100 text-orange-800 ring-orange-600/20', text: 'Por Pagar' },
        pagado_parcial: { style: 'bg-purple-100 text-purple-800 ring-purple-600/20', text: 'Pago Parcial' },
        pagado: { style: 'bg-green-100 text-green-800 ring-green-600/20', text: 'Pagado' },
    };

    const config = statusConfig[status] || { style: 'bg-gray-100 text-gray-800 ring-gray-600/20', text: 'Desconocido' };

    return (
        <span className={`inline-flex items-center rounded-md px-2 py-1 text-xs font-medium ring-1 ring-inset ${config.style}`}>
            {config.text}
        </span>
    );
}