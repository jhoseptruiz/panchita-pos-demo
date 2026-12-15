// src/views/CustomerOrdersView.tsx

import React, { useState, useEffect } from 'react';
import { Eye, PlusCircle, Filter, Settings } from 'lucide-react';
import { apiService } from '../services/apiService';
import { useCambios } from '../hooks/useCambios';
import { useListaPorPartes } from '../hooks/useListaPorPartes';
import { useAppContext } from '../contexts/AppContext';
import { Button } from '../components/ui/Button';
import { Icon } from '../components/ui/Icon';
import { Input } from '../components/ui/Input';
import { Modal } from '../components/ui/Modal';
import { CustomerOrderFormModal } from '../components/features/CustomerOrderFormModal';
import { CustomerOrderDetailModal } from '../components/features/CustomerOrderDetailModal';
import { StatusBadge } from '../components/ui/StatusBadge';
import type { CustomerOrder } from '../types/definitions';
import { CompleteOrderModal } from '../components/features/CompleteOrderModal';
import { AdminAuthModal, type CredencialesAdmin } from '../components/features/AdminAuthModal';
// Importamos el modal de pago que ahora reutilizaremos
import { PaymentMethodModal } from '../components/features/PaymentMethodModal';
import { OrderCatalogView } from './OrderCatalogView';

export const CustomerOrdersView: React.FC = () => {
    const { showModal } = useAppContext();

    const [filterType, setFilterType] = useState<'pendientes' | 'entregados'>('pendientes');
    const [filterStartDate, setFilterStartDate] = useState('');
    const [filterEndDate, setFilterEndDate] = useState('');

    const [isFormModalOpen, setIsFormModalOpen] = useState(false);
    const [isDetailModalOpen, setIsDetailModalOpen] = useState(false);
    const [isCompleteModalOpen, setIsCompleteModalOpen] = useState(false);
    const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
    const [isAdminAuthModalOpen, setIsAdminAuthModalOpen] = useState(false);
    const [isCatalogModalOpen, setIsCatalogModalOpen] = useState(false);

    const [selectedOrder, setSelectedOrder] = useState<CustomerOrder | null>(null);

    // C6. Por partes y filtrado en el servidor: los pendientes todos (pocos, y
    // uno atrasado importa) y los entregados del rango, por defecto los últimos
    // 30 días. Antes bajaba todos los pedidos de la historia y filtraba acá.
    const lista = useListaPorPartes<CustomerOrder>('/customer-orders', {
        vista: filterType,
        desde: filterType === 'entregados' ? filterStartDate : '',
        hasta: filterType === 'entregados' ? filterEndDate : '',
    });
    const orders = lista.items;
    const isLoading = lista.cargando && lista.items.length === 0;
    const fetchOrders = lista.recargar;
    useEffect(() => { if (lista.error) showModal('Error', `No se pudieron cargar los pedidos: ${lista.error}`, 'error'); }, [lista.error, showModal]);

    // D5: un pedido tomado en el teléfono aparece al tiro, sin esperar a recargar.
    useCambios(['pedidos'], fetchOrders);

    useEffect(() => {
        if (filterType === 'entregados' && (!filterStartDate || !filterEndDate)) {
            const dia = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
            const hoy = new Date();
            setFilterStartDate(dia(new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() - 29)));
            setFilterEndDate(dia(hoy));
        }
    }, [filterType, filterStartDate, filterEndDate]);

    const handleOpenDetailModal = (order: CustomerOrder) => { setSelectedOrder(order); setIsDetailModalOpen(true); };
    const handleOpenCreateModal = () => { setSelectedOrder(null); setCredencialesEdicion(null); setIsFormModalOpen(true); };
    // Corregir un pedido pide la autorización de un administrador (como eliminar):
    // cambia lo que se cobra y lo que entra a la caja. Las credenciales viajan con
    // el guardado, que el servidor vuelve a validar.
    const [credencialesEdicion, setCredencialesEdicion] = useState<CredencialesAdmin | null>(null);
    const handleEditOrder = (order: CustomerOrder) => { setSelectedOrder(order); setIsDetailModalOpen(false); setIsAdminAuthModalOpen(true); };

    const handleDeliverOrder = (order: CustomerOrder) => {
        setSelectedOrder(order);
        setIsDetailModalOpen(false);
        const pendingAmount = order.totalAmount - order.downPayment;
        if (pendingAmount <= 0) {
            setIsCompleteModalOpen(true);
        } else {
            setIsPaymentModalOpen(true);
        }
    };

    const handleConfirmCompletion = async (orderId: string, paymentMethod: 'efectivo' | 'tarjeta' | 'transferencia' = 'tarjeta', amountPaid: number = 0) => {
        try {
            const response = await apiService.put(`/customer-orders/${orderId}/complete`, { paymentMethod: paymentMethod, amountPaid: amountPaid });

            if (response && typeof response === 'object' && 'receiptData' in response && response.receiptData && typeof response.receiptData === 'object' && 'saleId' in response.receiptData) {
                // Impresión automática deshabilitada.
                // Se conserva el código para futura reactivación o uso manual.
                /*
                apiService.post('/print/receipt', response.receiptData).catch(() => {
                    showModal("Error de Impresión", "El pedido se completó, pero no se pudo enviar la boleta a imprimir.", 'error');
                });
                */
            }

            showModal('Éxito', 'El pedido ha sido completado y pagado.', 'success');
            setIsCompleteModalOpen(false);
            setIsPaymentModalOpen(false);
            fetchOrders();
        } catch (error: any) {
            showModal('Error', `No se pudo completar el pedido: ${error.message}`, 'error');
        }
    };

    const handleProcessOrderPayment = async (paymentMethod: any, details?: { amountPaid?: number }) => {
        if (!selectedOrder) return;
        await handleConfirmCompletion(
            selectedOrder.id,
            paymentMethod,
            details?.amountPaid || 0
        );
    };

    // Eliminar pide autorización de un administrador, y si el pedido tenía un abono
    // en efectivo sin entregar, el abono se devuelve de la caja como un retiro registrado.
    const [pedidoAEliminar, setPedidoAEliminar] = useState<CustomerOrder | null>(null);
    const handleDeleteOrder = (order: CustomerOrder) => {
        // Sólo lo que del abono entró en efectivo sale de la caja (abonoEfectivo).
        const abono = Number(order.downPayment) || 0;
        const efectivo = Number(order.abonoEfectivo) || 0;
        const pesos = (n: number) => `$${Math.round(n).toLocaleString('es-CL')}`;
        const devolucion = abono > 0 && order.status !== 'completado'
            ? (efectivo >= abono
                ? ` El abono de ${pesos(abono)} en efectivo se devolverá de la caja.`
                : efectivo > 0
                    ? ` Del abono de ${pesos(abono)}, se devolverán de la caja los ${pesos(efectivo)} que fueron en efectivo; el resto no sale de la caja.`
                    : ` El abono de ${pesos(abono)} no fue en efectivo: no se devuelve desde la caja.`)
            : '';
        showModal('Confirmar eliminación', `¿Eliminar el pedido de «${order.customerName}»?${devolucion}`, 'confirm', () => setPedidoAEliminar(order));
    };
    const eliminarAutorizado = async (credenciales: CredencialesAdmin) => {
        const order = pedidoAEliminar;
        setPedidoAEliminar(null);
        if (!order) return;
        try {
            await apiService.post(`/customer-orders/${order.id}/eliminar`, credenciales);
            showModal('Pedido eliminado', 'El pedido se eliminó.', 'success');
            setIsDetailModalOpen(false);
            fetchOrders();
        } catch (error: any) {
            showModal('Error', `No se pudo eliminar: ${error.message}`, 'error');
        }
    };

    const handleFormSuccess = () => { fetchOrders(); setIsFormModalOpen(false); setCredencialesEdicion(null); }

    const handleAuthSuccess = (credenciales: CredencialesAdmin) => {
        setCredencialesEdicion(credenciales);
        setIsAdminAuthModalOpen(false);
        setIsFormModalOpen(true);
    };

    return (
        <>
            <CustomerOrderFormModal isOpen={isFormModalOpen} onClose={() => { setIsFormModalOpen(false); setCredencialesEdicion(null); }} onOrderCreated={handleFormSuccess} onOrderUpdated={handleFormSuccess} orderToEdit={selectedOrder} credencialesAdmin={credencialesEdicion} />
            <CustomerOrderDetailModal isOpen={isDetailModalOpen} onClose={() => setIsDetailModalOpen(false)} order={selectedOrder} onEdit={handleEditOrder} onDeliver={handleDeliverOrder} onDelete={handleDeleteOrder} />
            <CompleteOrderModal isOpen={isCompleteModalOpen} onClose={() => setIsCompleteModalOpen(false)} order={selectedOrder} onConfirm={(orderId) => handleConfirmCompletion(orderId)} />
            <PaymentMethodModal
                isOpen={isPaymentModalOpen}
                onClose={() => setIsPaymentModalOpen(false)}
                totalAmount={selectedOrder ? Math.round(selectedOrder.totalAmount - selectedOrder.downPayment) : 0}
                cart={[]}
                onProcessSale={handleProcessOrderPayment}
                isOrderPayment={true}
            />
            <AdminAuthModal isOpen={isAdminAuthModalOpen} onClose={() => setIsAdminAuthModalOpen(false)} onSuccess={handleAuthSuccess} title="Autorización Requerida" description="Solo un administrador puede corregir un pedido." />
            <AdminAuthModal isOpen={pedidoAEliminar !== null} onClose={() => setPedidoAEliminar(null)} onSuccess={eliminarAutorizado}
                title="Autorización para eliminar el pedido" description="Eliminar un pedido requiere autorización de un administrador." wrapperClassName="z-[60]" />

            <Modal
                isOpen={isCatalogModalOpen}
                onClose={() => setIsCatalogModalOpen(false)}
                title="Catálogo de Productos de Pedidos y Elaboración"
                size="5xl"
            >
                <div className="p-2 max-h-[75vh] overflow-y-auto">
                    <OrderCatalogView />
                </div>
            </Modal>

            <div className="h-full flex flex-col bg-white p-4 rounded-lg shadow">
                <div className="flex justify-between items-center mb-4 pb-4 border-b">
                    <div><h3 className="text-xl font-bold text-gray-800">Pedidos de Clientes</h3><div className="flex items-center gap-2 mt-2 p-1 bg-gray-200 rounded-lg w-fit"><Button size="sm" onClick={() => setFilterType('pendientes')} variant={filterType === 'pendientes' ? 'primary' : 'custom'} className={filterType === 'pendientes' ? '' : 'bg-white'}>Pendientes</Button><Button size="sm" onClick={() => setFilterType('entregados')} variant={filterType === 'entregados' ? 'primary' : 'custom'} className={filterType === 'entregados' ? '' : 'bg-white'}>Entregados</Button></div></div>
                    <div className="flex gap-2">
                        <Button onClick={() => setIsCatalogModalOpen(true)} variant="secondary"><Icon icon={Settings} /> Catálogo de Pedidos</Button>
                        <Button onClick={handleOpenCreateModal}><Icon icon={PlusCircle} /> Crear Pedido</Button>
                    </div>
                </div>

                {filterType === 'entregados' && (<div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-4 p-3 bg-gray-50 rounded-md items-end"><Input label="Fecha de Inicio" type="date" value={filterStartDate} onChange={e => setFilterStartDate(e.target.value)} /><Input label="Fecha de Fin" type="date" value={filterEndDate} onChange={e => setFilterEndDate(e.target.value)} /><Button onClick={fetchOrders} variant="secondary"><Icon icon={Filter} /> Aplicar Filtros</Button></div>)}

                <div className="flex-grow overflow-y-auto">
                    {isLoading ? <p className="text-center p-8">Cargando pedidos...</p> :
                        orders.length === 0 ? <p className="text-center p-8 text-gray-500">No se encontraron pedidos con los filtros actuales.</p> :
                            <table className="w-full text-sm text-left">
                                <thead className="text-xs text-gray-700 uppercase bg-gray-50">
                                    <tr>
                                        <th className="p-2">Cliente</th>
                                        <th className="p-2">Contacto</th>
                                        <th className="p-2">Fecha Entrega</th>
                                        <th className="p-2 text-center">Estado</th>
                                        <th className="p-2 text-right">Monto Total</th>
                                        <th className="p-2 text-right">Saldo Pendiente</th>
                                        <th className="p-2 text-center">Acciones</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {orders.map(order => {
                                        const pendingAmount = order.status === 'completado'
                                            ? 0
                                            : order.totalAmount - order.downPayment;

                                        return (
                                            <tr key={order.id} className="border-b hover:bg-gray-50">
                                                <td className="p-2 align-middle">{order.customerName}</td>
                                                <td className="p-2 align-middle">{order.customerPhone || 'N/A'}</td>
                                                <td className="p-2 align-middle">{new Date(order.deliveryDate).toLocaleString('es-CL', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}</td>
                                                <td className="p-2 text-center align-middle"><StatusBadge status={order.status} /></td>
                                                <td className="p-2 text-right align-middle font-semibold text-gray-800">
                                                    ${Math.round(order.totalAmount).toLocaleString('es-CL')}
                                                </td>
                                                <td className="p-2 text-right align-middle font-bold text-red-600">
                                                    ${Math.round(pendingAmount).toLocaleString('es-CL')}
                                                </td>
                                                <td className="p-2 text-center align-middle">
                                                    <Button variant="ghost" size="sm" onClick={() => handleOpenDetailModal(order)}>
                                                        <Icon icon={Eye} />
                                                    </Button>
                                                </td>
                                            </tr>
                                        )
                                    })}
                                </tbody>
                            </table>}
                    {/* Al llegar acá se piden los siguientes. */}
                    <div ref={lista.marcador} aria-hidden="true" className="h-6" />
                </div>
            </div>
        </>
    );
};