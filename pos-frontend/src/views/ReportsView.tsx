// src/views/ReportsView.tsx

import React, { useState, useEffect, useCallback } from 'react';
import { Filter, ChevronDown, ChevronUp, History, Search, FileText, Printer } from 'lucide-react';
import { useAppContext } from '../contexts/AppContext';
import { useAuth } from '../contexts/AuthContext';
import { apiService } from '../services/apiService';
import { useAlFondo } from '../hooks/useListaPorPartes';
import type { Activity, SaleLog, ActionLog, ClosingSummary } from '../types/definitions';
import { Input } from '../components/ui/Input';
import { Button } from '../components/ui/Button';
import { Icon } from '../components/ui/Icon';
import { Select } from '../components/ui/Select';
import { AdminAuthModal } from '../components/features/AdminAuthModal';
import { HistoricalSummaryModal } from '../components/features/HistoricalSummaryModal';

const ACTION_TYPES = {
    ALL: "Todas las Acciones",
    SALE_PROCESSED: "Ventas",
    CASHBOX_OPEN: "Aperturas de Caja",
    CASHBOX_CLOSE: "Cierres de Caja",
    CASH_ADD: "Ingresos de Dinero",
    CASH_REMOVE: "Retiros de Dinero",
    PRODUCT_CREATE: "Productos Creados",
    PRODUCT_UPDATE: "Productos Actualizados",
    INVENTORY_OUT: "Salidas de Inventario",
    CUSTOMER_ORDER_CREATE: "Pedidos de Cliente Creados",
    CUSTOMER_ORDER_UPDATE: "Pedidos de Cliente Actualizados",
    CUSTOMER_ORDER_COMPLETED: "Pedidos de Cliente Completados",
    ERROR_PANTALLA: "Errores de pantalla",
};

export const ReportsView: React.FC = () => {
    const { showModal } = useAppContext();
    const { isAdmin } = useAuth();

    const [viewMode, setViewMode] = useState<'current' | 'summaries' | 'historical'>('current');
    const [activities, setActivities] = useState<Activity[]>([]);
    const [closingSummaries, setClosingSummaries] = useState<ClosingSummary[]>([]);
    const [isLoading, setIsLoading] = useState(true);

    const [filterActionType, setFilterActionType] = useState<string>('ALL');
    const [expandedActivityId, setExpandedActivityId] = useState<string | null>(null);

    const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
    const [isSummaryModalOpen, setIsSummaryModalOpen] = useState(false);
    const [selectedSummary, setSelectedSummary] = useState<ClosingSummary | null>(null);

    const [historicalStartDate, setHistoricalStartDate] = useState('');
    const [historicalEndDate, setHistoricalEndDate] = useState('');
    const [historicalSearchTerm, setHistoricalSearchTerm] = useState('');

    const [summaryStartDate, setSummaryStartDate] = useState('');
    const [summaryEndDate, setSummaryEndDate] = useState('');
    const [summarySearchTerm, setSummarySearchTerm] = useState('');

    const fetchCurrentActivities = useCallback(async () => {
        setIsLoading(true);
        try {
            const params = new URLSearchParams();
            if (filterActionType && filterActionType !== 'ALL') {
                params.append('actionType', filterActionType);
            }
            // --- CORRECCIÓN AQUÍ: Se añade el tipo genérico <Activity[]> ---
            const data: Activity[] = await apiService.get<Activity[]>(`/reports/current?${params.toString()}`);
            const parsedActivities: Activity[] = data.map(activity => {
                if (activity.type === 'SALE') {
                    return {
                        ...activity, totalAmount: parseFloat((activity.totalAmount as any) || '0'),
                        items: (activity.items || []).map((item: any) => ({ ...item, priceAtSale: parseFloat(item.priceAtSale || '0'), subtotal: parseFloat(item.subtotal || '0') }))
                    };
                }
                return activity as ActionLog;
            });
            setActivities(parsedActivities);
        } catch (error: any) {
            showModal("Error de Red", `No se pudieron cargar los reportes: ${error.message}`, 'error');
        } finally {
            setIsLoading(false);
        }
    }, [showModal, filterActionType]);

    // C5. El histórico llega por partes: 100 por vez, de la más reciente hacia
    // atrás, y las siguientes al bajar (el servidor pagina por fecha).
    const [histSiguiente, setHistSiguiente] = useState<string | null>(null);
    const [histHayMas, setHistHayMas] = useState(false);
    const [histCargandoMas, setHistCargandoMas] = useState(false);
    const fetchHistoricalActivities = useCallback(async (antes: string | null = null) => {
        if (!historicalStartDate || !historicalEndDate) {
            showModal("Fechas requeridas", "Por favor, seleccione una fecha de inicio y de fin.", "info");
            return;
        }
        if (antes) setHistCargandoMas(true); else setIsLoading(true);
        try {
            const params = new URLSearchParams();
            const start = new Date(`${historicalStartDate}T00:00:00`);
            const end = new Date(`${historicalEndDate}T23:59:59.999`);
            params.append('startDate', start.toISOString());
            params.append('endDate', end.toISOString());
            params.append('limite', '100');
            if (antes) params.append('antes', antes);

            if (historicalSearchTerm) {
                params.append('searchTerm', historicalSearchTerm);
            }
            const pagina = await apiService.get<{ items: Activity[]; hayMas: boolean; siguiente: string | null }>(`/reports/historical?${params.toString()}`);
            const data: Activity[] = pagina.items;
            const parsedActivities: Activity[] = data.map(activity => {
                if (activity.type === 'SALE') {
                    return {
                        ...activity, totalAmount: parseFloat((activity.totalAmount as any) || '0'),
                        items: (activity.items || []).map((item: any) => ({ ...item, priceAtSale: parseFloat(item.priceAtSale || '0'), subtotal: parseFloat(item.subtotal || '0') }))
                    };
                }
                return activity as ActionLog;
            });
            setActivities(prev => antes ? [...prev, ...parsedActivities.filter(a => !prev.some(p => p.id === a.id))] : parsedActivities);
            setHistSiguiente(pagina.siguiente);
            setHistHayMas(pagina.hayMas);
        } catch (error: any) {
            showModal("Error de Búsqueda", `No se pudieron cargar los datos históricos: ${error.message}`, 'error');
        } finally {
            if (antes) setHistCargandoMas(false); else setIsLoading(false);
        }
    }, [showModal, historicalStartDate, historicalEndDate, historicalSearchTerm]);

    const marcadorHistorico = useAlFondo(() => {
        if (viewMode === 'historical' && histHayMas && !histCargandoMas && !isLoading && histSiguiente) fetchHistoricalActivities(histSiguiente);
    }, [activities.length, histHayMas, histCargandoMas, isLoading]);

    const fetchClosingSummaries = useCallback(async () => {
        setIsLoading(true);
        try {
            const params = new URLSearchParams();
            if (summaryStartDate) {
                const start = new Date(`${summaryStartDate}T00:00:00`);
                params.append('startDate', start.toISOString());
            }
            if (summaryEndDate) {
                const end = new Date(`${summaryEndDate}T23:59:59.999`);
                params.append('endDate', end.toISOString());
            }
            if (summarySearchTerm) {
                params.append('searchTerm', summarySearchTerm);
            }
            // --- CORRECCIÓN AQUÍ: Se añade el tipo genérico <ClosingSummary[]> ---
            const data = await apiService.get<ClosingSummary[]>(`/reports/summaries?${params.toString()}`);
            setClosingSummaries(data);
        } catch (error: any) {
            showModal("Error de Red", `No se pudieron cargar los resúmenes: ${error.message}`, 'error');
        } finally {
            setIsLoading(false);
        }
    }, [showModal, summaryStartDate, summaryEndDate, summarySearchTerm]);

    useEffect(() => {
        if (viewMode === 'current') {
            fetchCurrentActivities();
        } else if (viewMode === 'summaries') {
            const today = new Date();
            const firstDay = new Date(today.getFullYear(), today.getMonth(), 1).toISOString().split('T')[0];
            const lastDay = new Date(today.getFullYear(), today.getMonth() + 1, 0).toISOString().split('T')[0];
            setSummaryStartDate(firstDay);
            setSummaryEndDate(lastDay);
        } else if (viewMode === 'historical') {
            const today = new Date();
            const firstDay = new Date(today.getFullYear(), today.getMonth(), 1).toISOString().split('T')[0];
            const lastDay = new Date(today.getFullYear(), today.getMonth() + 1, 0).toISOString().split('T')[0];
            setHistoricalStartDate(firstDay);
            setHistoricalEndDate(lastDay);
        }
    }, [viewMode, fetchCurrentActivities]);

    useEffect(() => {
        if (viewMode === 'summaries' && summaryStartDate && summaryEndDate) {
            fetchClosingSummaries();
        }
    }, [viewMode, summaryStartDate, summaryEndDate, fetchClosingSummaries]);

    useEffect(() => {
        if (viewMode === 'historical' && historicalStartDate && historicalEndDate) {
            fetchHistoricalActivities();
        }
    }, [viewMode, historicalStartDate, historicalEndDate, fetchHistoricalActivities]);

    const onAuthSuccess = () => {
        setIsAuthModalOpen(false);
        // C5. Por defecto, los últimos 7 días.
        if (!historicalStartDate || !historicalEndDate) {
            const dia = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
            const hoy = new Date();
            setHistoricalStartDate(dia(new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() - 6)));
            setHistoricalEndDate(dia(hoy));
        }
        setViewMode('historical');
    };

    const handleAccessHistorical = () => {
        if (isAdmin) {
            onAuthSuccess();
        } else {
            setIsAuthModalOpen(true);
        }
    };

    const handleViewSummary = (summary: ClosingSummary) => {
        setSelectedSummary(summary);
        setIsSummaryModalOpen(true);
    };

    const handleReprint = async (saleId: string) => {
        try {
            await apiService.post('/print/reprint', { saleId });
            showModal('Éxito', 'La boleta ha sido enviada a la impresora.', 'success');
        } catch (error: any) {
            showModal('Error', `No se pudo reimprimir: ${error.message}`, 'error');
        }
    };

    const salesOnly = activities.filter(a => a.type === 'SALE') as SaleLog[];
    const totalRevenue = salesOnly.reduce((sum, sale) => sum + sale.totalAmount, 0);
    const totalSalesCount = salesOnly.length;
    const toggleExpand = (activityId: string) => setExpandedActivityId(prevId => (prevId === activityId ? null : activityId));

    const renderFilters = () => {
        if (viewMode === 'current') {
            return (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4 p-3 bg-gray-50 rounded-md items-end">
                    <div>
                        <label htmlFor="actionType" className="block text-sm font-medium text-gray-700 mb-1">Tipo de Acción</label>
                        <Select id="actionType" value={filterActionType} onChange={e => setFilterActionType(e.target.value)}>
                            {Object.entries(ACTION_TYPES).map(([key, value]) => (
                                <option key={key} value={key}>{value}</option>
                            ))}
                        </Select>
                    </div>
                    <Button onClick={fetchCurrentActivities} variant="primary" className="w-full">
                        <Icon icon={Filter} /> Actualizar Reporte
                    </Button>
                </div>
            )
        } else if (viewMode === 'summaries') {
            return (
                <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-4 p-3 bg-gray-50 rounded-md items-end">
                    <Input label="Fecha Inicio" type="date" value={summaryStartDate} onChange={e => setSummaryStartDate(e.target.value)} />
                    <Input label="Fecha Fin" type="date" value={summaryEndDate} onChange={e => setSummaryEndDate(e.target.value)} />
                    <Input label="Buscar por Cajero" value={summarySearchTerm} onChange={e => setSummarySearchTerm(e.target.value)} placeholder="Nombre del cajero..." />
                    <Button onClick={fetchClosingSummaries} variant="primary" className="w-full">
                        <Icon icon={Search} /> Buscar Resúmenes
                    </Button>
                </div>
            )
        }

        return (
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-4 p-3 bg-gray-50 rounded-md items-end">
                <Input label="Fecha Inicio" type="date" value={historicalStartDate} onChange={e => setHistoricalStartDate(e.target.value)} />
                <Input label="Fecha Fin" type="date" value={historicalEndDate} onChange={e => setHistoricalEndDate(e.target.value)} />
                <Input label="Búsqueda Opcional" value={historicalSearchTerm} onChange={e => setHistoricalSearchTerm(e.target.value)} placeholder="ID Venta/Pedido, cajero..." />
                <Button onClick={() => fetchHistoricalActivities()} variant="primary" className="w-full">
                    <Icon icon={Search} /> Buscar en Historial
                </Button>
            </div>
        )
    }

    return (
        <>
            <AdminAuthModal
                isOpen={isAuthModalOpen}
                onClose={() => setIsAuthModalOpen(false)}
                onSuccess={onAuthSuccess}
                title="Acceso a Historial"
                description="Se requiere permiso de administrador para acceder a los reportes históricos."
            />
            <HistoricalSummaryModal
                isOpen={isSummaryModalOpen}
                onClose={() => setIsSummaryModalOpen(false)}
                summary={selectedSummary?.closingSummary || null}
                sessionInfo={selectedSummary ? {
                    startAmount: selectedSummary.startAmount,
                    systemBalance: selectedSummary.systemBalance,
                    closingCashCount: selectedSummary.closingCashCount,
                    difference: selectedSummary.difference || 0,
                } : null}
                employeeName={selectedSummary?.employeeName || null}
            />
            <div className="p-4 bg-gray-100 h-full flex flex-col">
                <div className="bg-white p-4 rounded-lg shadow-md mb-4 shrink-0">
                    <div className="flex justify-between items-start mb-4">
                        <div>
                            <h3 className="text-xl font-semibold text-gray-700">Reporte de Actividad</h3>
                            <div className="flex items-center gap-2 mt-2 p-1 bg-gray-200 rounded-lg w-fit">
                                <Button size="sm" onClick={() => setViewMode('current')} variant={viewMode === 'current' ? 'primary' : 'custom'} className={viewMode === 'current' ? '' : 'bg-white'}>Turno Activo</Button>
                                <Button size="sm" onClick={() => setViewMode('summaries')} variant={viewMode === 'summaries' ? 'primary' : 'custom'} className={viewMode === 'summaries' ? '' : 'bg-white'}>
                                    <Icon icon={FileText} /> Resúmenes de Cierre
                                </Button>
                                <Button size="sm" onClick={handleAccessHistorical} variant={viewMode === 'historical' ? 'primary' : 'custom'} className={viewMode === 'historical' ? '' : 'bg-white'}>
                                    <Icon icon={History} /> Búsqueda Histórica
                                </Button>
                            </div>
                        </div>
                    </div>

                    {renderFilters()}

                    {viewMode !== 'summaries' && (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div className="bg-blue-500 text-white p-4 rounded-lg shadow"><h4 className="text-lg">Ingresos Totales (en vista)</h4><p className="text-3xl font-bold">${Math.round(totalRevenue).toLocaleString('es-CL')}</p></div>
                            <div className="bg-green-500 text-white p-4 rounded-lg shadow"><h4 className="text-lg">Número de Ventas (en vista)</h4><p className="text-3xl font-bold">{totalSalesCount}</p></div>
                        </div>
                    )}
                </div>
                <div className="flex-grow overflow-auto bg-white p-4 rounded-lg shadow-md">
                    {isLoading ? <p className="text-center text-gray-500 py-8">Cargando...</p> :
                        (viewMode === 'current' || viewMode === 'historical') && (
                            activities.length === 0 ? <p className="text-center text-gray-500 py-8">No hay actividad para mostrar con los filtros actuales.</p> : (
                                <>
                                <table className="w-full text-sm text-left">
                                    <thead className="text-xs text-gray-700 uppercase bg-gray-50">
                                        <tr>
                                            <th scope="col" className="p-3 w-1/6">Fecha y Hora</th>
                                            <th scope="col" className="p-3 w-1/6">Usuario</th>
                                            <th scope="col" className="p-3">Acción / Detalles</th>
                                            <th scope="col" className="p-3 text-right w-1/6">Monto</th>
                                            <th scope="col" className="p-3 text-center w-[50px]"></th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {activities.map(activity => (
                                            <React.Fragment key={activity.id}>
                                                <tr className="border-b hover:bg-gray-50 cursor-pointer" onClick={() => toggleExpand(activity.id)}>
                                                    <td className="p-3 whitespace-nowrap">{new Date(activity.createdAt).toLocaleString('es-CL')}</td>
                                                    <td className="p-3 font-medium">{activity.employeeName}</td>
                                                    {activity.type === 'SALE' ? (
                                                        <>
                                                            <td className="p-3">
                                                                <span className="font-semibold text-green-700">Venta ({activity.paymentMethod})</span>
                                                                <span className="text-gray-500 ml-2 font-mono text-xs">ID: {activity.id.substring(0, 8)}</span>
                                                            </td>
                                                            <td className="p-3 text-right font-semibold">${Math.round(activity.totalAmount).toLocaleString('es-CL')}</td>
                                                        </>
                                                    ) : (
                                                        <>
                                                            <td className="p-3">
                                                                <span className="font-semibold text-gray-600">{(ACTION_TYPES as any)[activity.actionType] || activity.actionType.replace(/_/g, ' ')}</span>
                                                                <p className="text-gray-500 truncate">{activity.details}</p>
                                                            </td>
                                                            <td className="p-3 text-right text-gray-400">--</td>
                                                        </>
                                                    )}
                                                    <td className="p-3 text-center">
                                                        <button className="text-blue-600 hover:text-blue-800">
                                                            <Icon icon={expandedActivityId === activity.id ? ChevronUp : ChevronDown} />
                                                        </button>
                                                    </td>
                                                </tr>
                                                {expandedActivityId === activity.id && (
                                                    <tr className="bg-gray-50">
                                                        <td colSpan={5} className="p-4">
                                                            {activity.type === 'SALE' ? (
                                                                <div>
                                                                    <div className="flex justify-between items-center mb-2">
                                                                        <h4 className="font-bold text-gray-700">Detalle de la Venta:</h4>
                                                                        <Button size="sm" variant="secondary" onClick={() => handleReprint(activity.id)}>
                                                                            <Icon icon={Printer} /> Imprimir Boleta
                                                                        </Button>
                                                                    </div>
                                                                    <table className="w-full text-xs bg-white rounded-md">
                                                                        <thead className="bg-gray-200">
                                                                            <tr>
                                                                                <th className="p-2 text-left">Producto</th>
                                                                                <th className="p-2 text-center">Cantidad</th>
                                                                                <th className="p-2 text-right">Precio Unit.</th>
                                                                                <th className="p-2 text-right">Subtotal</th>
                                                                            </tr>
                                                                        </thead>
                                                                        <tbody>
                                                                            {activity.items.map((item, index) => (
                                                                                <tr key={index} className="border-b">
                                                                                    <td className="p-2">{item.productName}</td>
                                                                                    <td className="p-2 text-center">{item.quantity}</td>
                                                                                    <td className="p-2 text-right">${Math.round(item.priceAtSale).toLocaleString('es-CL')}</td>
                                                                                    <td className="p-2 text-right font-medium">${Math.round(item.quantity * item.priceAtSale).toLocaleString('es-CL')}</td>
                                                                                </tr>
                                                                            ))}
                                                                        </tbody>
                                                                    </table>
                                                                </div>
                                                            ) : (
                                                                <div>
                                                                    <h4 className="font-bold mb-2 text-gray-700">Detalle de la Acción:</h4>
                                                                    <div className="bg-white p-3 rounded-md text-sm space-y-1">
                                                                        <p><strong>Tipo de Acción:</strong> {(ACTION_TYPES as any)[activity.actionType] || activity.actionType.replace(/_/g, ' ')}</p>
                                                                        <p><strong>Detalles:</strong> {activity.details}</p>
                                                                        <p className="text-xs text-gray-500 pt-2">ID del Registro: {activity.id}</p>
                                                                    </div>
                                                                </div>
                                                            )}
                                                        </td>
                                                    </tr>
                                                )}
                                            </React.Fragment>
                                        ))}
                                    </tbody>
                                </table>
                                {/* C5: al llegar acá, las 100 anteriores. */}
                                {viewMode === 'historical' && <div ref={marcadorHistorico} aria-hidden="true" className="h-6" />}
                                {histCargandoMas && <p className="text-center text-sm text-gray-500 py-2">Cargando más…</p>}
                                </>
                            ))}
                    {viewMode === 'summaries' && (
                        closingSummaries.length === 0 ? <p className="text-center text-gray-500 py-8">No hay resúmenes para mostrar con los filtros actuales.</p> : (
                            <table className="w-full text-sm text-left">
                                <thead className="text-xs text-gray-700 uppercase bg-gray-50">
                                    <tr>
                                        <th scope="col" className="p-3">Fecha de Cierre</th>
                                        <th scope="col" className="p-3">Empleado</th>
                                        <th scope="col" className="p-3 text-right">Monto Contado</th>
                                        <th scope="col" className="p-3 text-right">Diferencia</th>
                                        <th scope="col" className="p-3 text-center"></th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {closingSummaries.map(summary => (
                                        <tr key={summary.id} className="border-b hover:bg-gray-50 cursor-pointer" onClick={() => handleViewSummary(summary)}>
                                            <td className="p-3 whitespace-nowrap">{new Date(summary.endTime || summary.startTime).toLocaleString('es-CL')}</td>
                                            <td className="p-3 font-medium">{summary.employeeName}</td>
                                            <td className="p-3 text-right font-semibold">${Math.round(summary.closingCashCount).toLocaleString('es-CL')}</td>
                                            <td className={`p-3 text-right font-bold ${summary.difference === 0 ? 'text-gray-800' : (summary.difference > 0 ? 'text-green-600' : 'text-red-600')}`}>
                                                ${Math.round(summary.difference || 0).toLocaleString('es-CL')}
                                            </td>
                                            <td className="p-3 text-center">
                                                <Button size="sm" variant="ghost">Ver Detalle</Button>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        ))}
                </div>
            </div>
        </>
    );
};