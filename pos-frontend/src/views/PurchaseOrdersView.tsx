// src/views/PurchaseOrdersView.tsx
//
// La vida completa de un pedido a proveedor, en un solo lugar (D6):
//
//   Pedidos  →  Por recibir  →  (Por valorizar)  →  Por pagar  →  Historial
//
// "Por recibir" es la recepción de facturas que antes era una pestaña aparte:
// cuando llega la factura de un proveedor con un pedido abierto, recibirla va
// cubriendo ese pedido (D4), y lo que falta sigue en "Pedidos".

import React, { useState, useEffect, useCallback } from 'react';
import { FilePlus, Eye, Users, ClipboardList, Inbox, FileText, Wallet, History, ChevronRight } from 'lucide-react';
import { useAppContext } from '../contexts/AppContext';
import { useAuth } from '../contexts/AuthContext';
import { apiService } from '../services/apiService';
import type { PurchaseOrder, Supplier, Product, PurchaseOrderStatus } from '../types/definitions';
import { Button } from '../components/ui/Button';
import { Icon } from '../components/ui/Icon';
import { Input } from '../components/ui/Input';
import { CreatePurchaseOrderModal } from '../components/features/CreatePurchaseOrderModal';
import { PurchaseOrderDetailModal } from '../components/features/PurchaseOrderDetailModal';
import { SuppliersModal } from '../components/features/SuppliersModal';
import { RecepcionView } from './RecepcionView';

export type EtapaPedido = 'pedidos' | 'por_recibir' | 'por_valorizar' | 'por_pagar' | 'historial';

interface Ciclo { pedidos: number; por_recibir: number; por_valorizar: number; por_pagar: number }

const ETAPAS: { id: EtapaPedido; label: string; icono: any; ayuda: string }[] = [
    {
        id: 'pedidos', label: 'Pedidos', icono: ClipboardList,
        ayuda: 'Lo que se le pidió a cada proveedor y todavía no termina de llegar. Cuando llega su factura, se recibe en «Por recibir» y el pedido se va cubriendo solo.',
    },
    {
        id: 'por_recibir', label: 'Por recibir', icono: Inbox,
        ayuda: 'Facturas que ya llegaron. Se confirma lo que llegó; si hay un pedido abierto a ese proveedor, la factura lo cubre.',
    },
    {
        id: 'por_valorizar', label: 'Por valorizar', icono: FileText,
        ayuda: 'Pedidos recibidos a mano, sin factura todavía. Cuando llega la factura se valorizan solos; si no hay factura, se valorizan a mano.',
    },
    {
        id: 'por_pagar', label: 'Por pagar', icono: Wallet,
        ayuda: 'Recibido y con el costo real de la factura: falta pagarle al proveedor.',
    },
];

const StatusBadge: React.FC<{ status: PurchaseOrderStatus }> = ({ status }) => {
    const styles = {
        ordenado: 'bg-blue-100 text-blue-800',
        recibido: 'bg-yellow-100 text-yellow-800',
        valorizado: 'bg-orange-100 text-orange-800 border border-orange-200',
        pagado_parcial: 'bg-purple-100 text-purple-800',
        pagado: 'bg-green-100 text-green-800',
        cancelado: 'bg-red-100 text-red-800',
    };
    const text = {
        ordenado: 'Pedido',
        recibido: 'Recibido',
        valorizado: 'Por Pagar',
        pagado_parcial: 'Pago Parcial',
        pagado: 'Pagado',
        cancelado: 'Cancelado',
    };
    return <span className={`px-2 py-1 text-xs font-medium rounded-full ${styles[status]}`}>{text[status]}</span>;
}

const plata = (v: number | string | null | undefined) => `$${Math.round(Number(v) || 0).toLocaleString('es-CL')}`;

/** Cuánto del pedido llegó: "Nada todavía", "2 de 3 productos · 1 factura". */
const Avance: React.FC<{ order: PurchaseOrder }> = ({ order }) => {
    const a = order.avance;
    if (!a || a.con_algo === 0) return <span className="text-gray-400 text-xs italic">Nada todavía</span>;
    return (
        <span className="text-xs">
            <span className="font-semibold text-amber-700">{a.completas} de {a.lineas}</span>
            <span className="text-gray-500"> productos{a.facturas > 0 ? ` · ${a.facturas} factura${a.facturas > 1 ? 's' : ''}` : ''}</span>
        </span>
    );
};

const diasDeAtraso = (fecha?: string | null) => {
    if (!fecha) return 0;
    const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
    return Math.floor((hoy.getTime() - new Date(fecha + 'T00:00:00').getTime()) / 86_400_000);
};

export const PurchaseOrdersView: React.FC<{ etapaInicial?: EtapaPedido }> = ({ etapaInicial }) => {
    const { showModal } = useAppContext();
    const { canManageSuppliers } = useAuth();
    const [orders, setOrders] = useState<PurchaseOrder[]>([]);
    const [suppliers, setSuppliers] = useState<Supplier[]>([]);
    const [lowStockProductIds, setLowStockProductIds] = useState<Set<string>>(new Set());
    const [onOrderProductIds, setOnOrderProductIds] = useState<Set<string>>(new Set());
    const [isLoading, setIsLoading] = useState(true);
    const [ciclo, setCiclo] = useState<Ciclo | null>(null);

    const [etapa, setEtapa] = useState<EtapaPedido>(etapaInicial ?? 'pedidos');
    const [filterStartDate, setFilterStartDate] = useState(() => {
        const today = new Date();
        return new Date(today.getFullYear(), today.getMonth(), 1).toISOString().split('T')[0];
    });
    const [filterEndDate, setFilterEndDate] = useState(() => {
        const today = new Date();
        return new Date(today.getFullYear(), today.getMonth() + 1, 0).toISOString().split('T')[0];
    });

    const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
    const [isDetailModalOpen, setIsDetailModalOpen] = useState(false);
    const [isSuppliersModalOpen, setIsSuppliersModalOpen] = useState(false);
    const [selectedOrder, setSelectedOrder] = useState<PurchaseOrder | null>(null);
    // D7: la factura que se abre al pasar de un pedido a "Por recibir".
    const [abrirFactura, setAbrirFactura] = useState<string | null>(null);

    const cargarCiclo = useCallback(async () => {
        try { setCiclo(await apiService.get<Ciclo>('/purchase-orders/ciclo')); } catch { /* la barra queda sin números */ }
    }, []);

    const fetchData = useCallback(async () => {
        cargarCiclo();
        // La recepción carga lo suyo.
        if (etapa === 'por_recibir') { setIsLoading(false); return; }
        setIsLoading(true);
        try {
            const params = new URLSearchParams();
            if (etapa === 'pedidos') params.append('status', 'ordenado');
            else if (etapa === 'por_valorizar') params.append('status', 'recibido');
            else if (etapa === 'historial') {
                if (filterStartDate) params.append('startDate', new Date(`${filterStartDate}T00:00:00`).toISOString());
                if (filterEndDate) params.append('endDate', new Date(`${filterEndDate}T23:59:59.999`).toISOString());
            }
            // "Por pagar" junta dos estados; el backend filtra por uno, así que se filtra acá.

            // C4: sin el catálogo entero: el cuadro de nueva orden busca el suyo.
            const [ordersData, suppliersData, lowStockData, onOrderData] = await Promise.all([
                apiService.get<PurchaseOrder[]>(`/purchase-orders?${params.toString()}`),
                apiService.get<Supplier[]>('/suppliers'),
                apiService.get<Product[]>('/products/low-stock'),
                apiService.get<string[]>('/products/on-order')
            ]);

            setOrders(etapa === 'por_pagar'
                ? ordersData.filter(o => o.status === 'valorizado' || o.status === 'pagado_parcial')
                : ordersData);
            setSuppliers(suppliersData);
            setLowStockProductIds(new Set(lowStockData.map((p: Product) => p.id)));
            setOnOrderProductIds(new Set(onOrderData));
        } catch (error: any) {
            showModal('Error', `No se pudieron cargar los datos necesarios: ${error.message}`, 'error');
        } finally {
            setIsLoading(false);
        }
    }, [showModal, etapa, filterStartDate, filterEndDate, cargarCiclo]);

    useEffect(() => {
        fetchData();
    }, [fetchData]);

    const handleOpenDetailModal = (order: PurchaseOrder) => {
        setSelectedOrder(order);
        setIsDetailModalOpen(true);
    };

    // Agrupar los pedidos por fecha de entrega
    const groupOrdersByDelivery = (orders: PurchaseOrder[]) => {
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const tomorrow = new Date(today);
        tomorrow.setDate(tomorrow.getDate() + 1);
        const endOfWeek = new Date(today);
        endOfWeek.setDate(endOfWeek.getDate() + 7);

        const groups: { label: string; punto: string; color: string; orders: PurchaseOrder[] }[] = [
            { label: 'Para hoy o atrasados', punto: 'bg-red-500', color: 'border-red-400 bg-red-50', orders: [] },
            { label: 'Mañana', punto: 'bg-yellow-400', color: 'border-yellow-400 bg-yellow-50', orders: [] },
            { label: 'Esta semana', punto: 'bg-blue-500', color: 'border-blue-400 bg-blue-50', orders: [] },
            { label: 'Próximamente', punto: 'bg-gray-300', color: 'border-gray-300 bg-gray-50', orders: [] },
        ];

        for (const order of orders) {
            if (!order.expectedDeliveryDate) {
                groups[3].orders.push(order); // Sin fecha → Próximamente
                continue;
            }
            const deliveryDate = new Date(order.expectedDeliveryDate + 'T00:00:00');
            if (deliveryDate <= today) {
                groups[0].orders.push(order); // Hoy o atrasado
            } else if (deliveryDate <= tomorrow) {
                groups[1].orders.push(order); // Mañana
            } else if (deliveryDate <= endOfWeek) {
                groups[2].orders.push(order); // Esta semana
            } else {
                groups[3].orders.push(order); // Más adelante
            }
        }

        return groups.filter(g => g.orders.length > 0);
    };

    const verDetalles = (order: PurchaseOrder) => (
        <Button variant="ghost" size="sm" onClick={() => handleOpenDetailModal(order)}>
            <Icon icon={Eye} /> Ver Detalles
        </Button>
    );

    const renderPedidos = () => {
        // D7. El pedido al que ya le llegó la factura no espera: se recibe en "Por recibir".
        const conFactura = orders.filter(o => (o.facturasPorRecibir?.length ?? 0) > 0);
        const groups = groupOrdersByDelivery(orders.filter(o => !(o.facturasPorRecibir?.length)));
        const llegaron = conFactura.length > 0 && (
            <div className="rounded-lg border border-green-200 bg-green-50 p-3 space-y-2">
                <p className="text-sm font-semibold text-green-900 flex items-center gap-2">
                    <Icon icon={Inbox} className="w-4 h-4" />
                    {conFactura.length === 1 ? '1 pedido tiene su factura lista para recibir' : `${conFactura.length} pedidos tienen su factura lista para recibir`}
                </p>
                {conFactura.map(o => (
                    <div key={o.id} className="flex flex-wrap items-center justify-between gap-2 bg-white rounded-md px-3 py-2 border border-green-100">
                        <span className="text-sm text-gray-800">
                            <strong>{o.supplierName || 'Sin proveedor'}</strong>
                            <span className="text-gray-500"> · pedido del {new Date(o.orderDate).toLocaleDateString('es-CL')} · factura #{o.facturasPorRecibir![0].folio}</span>
                        </span>
                        <Button size="sm" onClick={() => { setAbrirFactura(o.facturasPorRecibir![0].id); setEtapa('por_recibir'); }}>
                            <Icon icon={Inbox} className="w-4 h-4 mr-1.5" /> Recibir
                        </Button>
                    </div>
                ))}
            </div>
        );
        if (groups.length === 0) {
            return (
                <div className="space-y-4">
                    {llegaron}
                    <p className="text-center p-8 text-gray-500">
                        {conFactura.length ? 'No hay otros pedidos esperando.' : 'No hay pedidos esperando. Los nuevos se crean con «Nueva Orden».'}
                    </p>
                </div>
            );
        }
        return (
            <div className="space-y-4">
                {llegaron}
                {groups.map(group => (
                    <div key={group.label} className={`rounded-lg border-l-4 ${group.color} overflow-hidden`}>
                        <div className="px-4 py-2 font-bold text-sm flex items-center gap-2">
                            <span className={`inline-block w-2.5 h-2.5 rounded-full ${group.punto}`} />
                            <span>{group.label}</span>
                            <span className="text-gray-400 font-normal">({group.orders.length})</span>
                        </div>
                        <div className="overflow-x-auto">
                            <table className="w-full min-w-[640px] text-sm text-left bg-white/40">
                                <thead className="text-xs text-gray-600 uppercase bg-white/60">
                                    <tr>
                                        <th className="p-3">Proveedor</th>
                                        <th className="p-3">Entrega</th>
                                        <th className="p-3">Llegó</th>
                                        <th className="p-3 text-right">Costo</th>
                                        <th className="p-3">Notas</th>
                                        <th className="p-3 text-center">Acciones</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {group.orders.map(order => {
                                        const atraso = diasDeAtraso(order.expectedDeliveryDate);
                                        return (
                                            <tr key={order.id} className="border-b hover:bg-white/60 transition-colors">
                                                <td className="p-3 font-medium align-middle">{order.supplierName || 'Sin Proveedor'}</td>
                                                <td className="p-3 align-middle">
                                                    {order.expectedDeliveryDate
                                                        ? new Date(order.expectedDeliveryDate + 'T00:00:00').toLocaleDateString('es-CL')
                                                        : <span className="text-gray-400 italic">Sin fecha</span>}
                                                    {atraso > 0 && (
                                                        <div className="text-[11px] font-semibold text-red-700">atrasado {atraso} día{atraso > 1 ? 's' : ''}</div>
                                                    )}
                                                </td>
                                                <td className="p-3 align-middle"><Avance order={order} /></td>
                                                <td className="p-3 text-right align-middle">
                                                    {/* D7: con factura, el real; antes, el estimado del pedido. */}
                                                    {Number(order.actualCost) > 0 ? plata(order.actualCost) : plata(order.totalCost)}
                                                    <div className="text-[10px] text-gray-500">{Number(order.actualCost) > 0 ? 'Real (facturas)' : 'Estimado'}</div>
                                                </td>
                                                <td className="p-3 align-middle text-gray-500 text-xs truncate max-w-[220px]">{order.notes || '—'}</td>
                                                <td className="p-3 text-center align-middle">{verDetalles(order)}</td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    </div>
                ))}
            </div>
        );
    };

    const renderPorValorizar = () => {
        if (orders.length === 0) {
            return <p className="text-center p-8 text-gray-500">No hay pedidos por valorizar.</p>;
        }
        return (
            <div className="overflow-x-auto">
                <table className="w-full min-w-[560px] text-sm text-left">
                    <thead className="text-xs text-gray-700 uppercase bg-gray-50">
                        <tr>
                            <th className="p-3">Proveedor</th>
                            <th className="p-3">Pedido el</th>
                            <th className="p-3">Pedido por</th>
                            <th className="p-3 text-center">Estado</th>
                            <th className="p-3 text-center">Acciones</th>
                        </tr>
                    </thead>
                    <tbody>
                        {orders.map(order => (
                            <tr key={order.id} className="border-b hover:bg-gray-50 transition-colors">
                                <td className="p-3 font-medium align-middle">{order.supplierName || 'Sin Proveedor'}</td>
                                <td className="p-3 align-middle">{new Date(order.orderDate).toLocaleDateString('es-CL')}</td>
                                <td className="p-3 align-middle">{(order as any).createdByName || '—'}</td>
                                <td className="p-3 text-center align-middle"><StatusBadge status={order.status} /></td>
                                <td className="p-3 text-center align-middle">{verDetalles(order)}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        );
    };

    /** "Por pagar" e historial: la orden con su origen (pedido o sólo factura). */
    const renderLista = (vacio: string) => {
        if (orders.length === 0) return <p className="text-center p-8 text-gray-500">{vacio}</p>;
        return (
            <div className="overflow-x-auto">
                <table className="w-full min-w-[680px] text-sm text-left">
                    <thead className="text-xs text-gray-700 uppercase bg-gray-50">
                        <tr>
                            <th className="p-3">Proveedor</th>
                            <th className="p-3">Fecha</th>
                            <th className="p-3">Origen</th>
                            <th className="p-3 text-right">Costo</th>
                            <th className="p-3 text-right">Saldo</th>
                            <th className="p-3 text-center">Estado</th>
                            <th className="p-3 text-center">Acciones</th>
                        </tr>
                    </thead>
                    <tbody>
                        {orders.map(order => {
                            const costo = Number(order.actualCost ?? order.totalCost) || 0;
                            const facturas = order.avance?.facturas ?? 0;
                            return (
                                <tr key={order.id} className="border-b hover:bg-gray-50 transition-colors">
                                    <td className="p-3 font-medium align-middle">{order.supplierName || 'Sin Proveedor'}</td>
                                    <td className="p-3 align-middle">{new Date(order.orderDate).toLocaleDateString('es-CL')}</td>
                                    <td className="p-3 align-middle text-xs text-gray-600">
                                        {order.source === 'dte'
                                            ? 'Factura, sin pedido'
                                            : `Pedido${facturas > 0 ? ` + ${facturas} factura${facturas > 1 ? 's' : ''}` : ''}`}
                                    </td>
                                    <td className="p-3 text-right align-middle">{plata(costo)}</td>
                                    <td className="p-3 text-right align-middle font-semibold text-red-600">{plata(costo - (Number(order.amountPaid) || 0))}</td>
                                    <td className="p-3 text-center align-middle"><StatusBadge status={order.status} /></td>
                                    <td className="p-3 text-center align-middle">{verDetalles(order)}</td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>
        );
    };

    const etapasVisibles = ETAPAS.filter(e => e.id !== 'por_valorizar' || etapa === 'por_valorizar' || (ciclo?.por_valorizar ?? 0) > 0);
    const ayuda = ETAPAS.find(e => e.id === etapa)?.ayuda;

    return (
        <>
            <CreatePurchaseOrderModal
                isOpen={isCreateModalOpen}
                onClose={() => setIsCreateModalOpen(false)}
                onOrderCreated={fetchData}
                suppliers={suppliers}
                lowStockProductIds={lowStockProductIds}
                onOrderProductIds={onOrderProductIds}
            />
            <PurchaseOrderDetailModal isOpen={isDetailModalOpen} onClose={() => setIsDetailModalOpen(false)} order={selectedOrder} onOrderUpdated={fetchData} />
            <SuppliersModal isOpen={isSuppliersModalOpen} onClose={() => setIsSuppliersModalOpen(false)} />

            <div className="h-full flex flex-col bg-white p-4 rounded-lg shadow">
                <div className="flex flex-wrap justify-between items-start gap-3 mb-3 pb-3 border-b">
                    {/* La vida del pedido, de izquierda a derecha. */}
                    <div className="flex flex-wrap items-center gap-1">
                        {etapasVisibles.map((e, i) => {
                            const n = ciclo ? (ciclo as any)[e.id] as number : null;
                            const activa = etapa === e.id;
                            return (
                                <React.Fragment key={e.id}>
                                    {i > 0 && <Icon icon={ChevronRight} className="w-4 h-4 text-gray-300" />}
                                    <button
                                        onClick={() => { setAbrirFactura(null); setEtapa(e.id); }}
                                        className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-semibold transition-colors ${
                                            activa ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}`}
                                    >
                                        <Icon icon={e.icono} className="w-4 h-4" />
                                        {e.label}
                                        {n !== null && n > 0 && (
                                            <span className={`ml-0.5 px-1.5 rounded-full text-xs tabular-nums ${activa ? 'bg-white/25' : 'bg-white text-gray-600'}`}>{n}</span>
                                        )}
                                    </button>
                                </React.Fragment>
                            );
                        })}
                        <span className="mx-2 h-5 w-px bg-gray-200" />
                        <button
                            onClick={() => { setAbrirFactura(null); setEtapa('historial'); }}
                            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-semibold transition-colors ${
                                etapa === 'historial' ? 'bg-gray-700 text-white' : 'text-gray-600 hover:bg-gray-100'}`}
                        >
                            <Icon icon={History} className="w-4 h-4" /> Historial
                        </button>
                    </div>
                    <div className="flex gap-2">
                        <Button onClick={() => setIsSuppliersModalOpen(true)} variant="secondary" disabled={!canManageSuppliers}>
                            <Icon icon={Users} /> Proveedores
                        </Button>
                        <Button onClick={() => setIsCreateModalOpen(true)}>
                            <Icon icon={FilePlus} /> Nueva Orden
                        </Button>
                    </div>
                </div>
                {ayuda && <p className="text-xs text-gray-500 mb-3">{ayuda}</p>}

                {etapa === 'historial' && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4 p-3 bg-gray-50 rounded-md items-end">
                        <Input label="Fecha de Inicio" type="date" value={filterStartDate} onChange={e => setFilterStartDate(e.target.value)} />
                        <Input label="Fecha de Fin" type="date" value={filterEndDate} onChange={e => setFilterEndDate(e.target.value)} />
                    </div>
                )}

                <div className="flex-grow overflow-y-auto min-h-0 flex flex-col">
                    {etapa === 'por_recibir' ? <RecepcionView embebida onCambio={cargarCiclo} abrirId={abrirFactura ?? undefined} /> :
                        isLoading ? <p className="text-center p-8">Cargando…</p> :
                            etapa === 'pedidos' ? renderPedidos() :
                                etapa === 'por_valorizar' ? renderPorValorizar() :
                                    etapa === 'por_pagar' ? renderLista('No hay nada por pagar.') :
                                        renderLista('No hay órdenes en esas fechas.')
                    }
                </div>
            </div>
        </>
    );
}
