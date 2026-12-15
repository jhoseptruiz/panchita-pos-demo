// src/views/OrdersView.tsx
import React, { useState } from 'react';
import { CustomerOrdersView } from './CustomerOrdersView';
import { PurchaseOrdersView, type EtapaPedido } from './PurchaseOrdersView';

export interface OrdersViewProps {
    // Para abrir directo en una etapa, p. ej. desde el aviso de facturas por recibir.
    inicial?: { vista: 'customer' | 'purchase'; etapa?: EtapaPedido };
}

export const OrdersView: React.FC<OrdersViewProps> = ({ inicial }) => {
    const [view, setView] = useState<'customer' | 'purchase'>(inicial?.vista ?? 'customer');

    return (
        <div className="p-4 bg-gray-100 h-full flex flex-col">
            <div className="flex items-center gap-2 border-b border-gray-300 mb-4 bg-white px-2 pt-2 rounded-t-lg">
                <button
                    onClick={() => setView('customer')}
                    className={`px-4 py-2 text-sm font-semibold transition-colors border-b-2 ${
                        view === 'customer'
                            ? 'text-blue-600 border-blue-600'
                            : 'text-gray-500 border-transparent hover:text-gray-700'
                    }`}
                >
                    Pedidos de Clientes
                </button>
                <button
                    onClick={() => setView('purchase')}
                    className={`px-4 py-2 text-sm font-semibold transition-colors border-b-2 ${
                        view === 'purchase'
                            ? 'text-blue-600 border-blue-600'
                            : 'text-gray-500 border-transparent hover:text-gray-700'
                    }`}
                >
                    Pedidos a Proveedores
                </button>
            </div>
            <div className="flex-grow overflow-hidden">
                {view === 'customer' && <CustomerOrdersView />}
                {view === 'purchase' && <PurchaseOrdersView etapaInicial={inicial?.etapa} />}
            </div>
        </div>
    );
};
