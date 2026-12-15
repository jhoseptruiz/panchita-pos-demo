// src/components/features/PurchaseOrderDetailModal.tsx

import React, { useState, useEffect } from 'react';
import type { PurchaseOrder, PurchaseOrderItem } from '../../types/definitions';
import { useAppContext } from '../../contexts/AppContext';
import { apiService } from '../../services/apiService';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { StatusBadge } from '../ui/StatusBadge';
import { AdminAuthModal, type CredencialesAdmin } from './AdminAuthModal';
import { Icon } from '../ui/Icon';
import { AlertTriangle, Banknote, FileText } from 'lucide-react';

interface ReceptionItem extends PurchaseOrderItem {
    productName: string;
    receptionQty: string; // Used in Receive Mode
    finalCost: string;    // Used in Valuation Mode
    soldByWeight: boolean;
}

interface PurchaseOrderDetailModalProps {
    isOpen: boolean;
    onClose: () => void;
    order: PurchaseOrder | null;
    onOrderUpdated: () => void;
}

export const PurchaseOrderDetailModal: React.FC<PurchaseOrderDetailModalProps> = ({ isOpen, onClose, order, onOrderUpdated }) => {
    const { showModal } = useAppContext();
    const [mode, setMode] = useState<'view' | 'receive' | 'valuation' | 'cancel' | 'cerrar' | 'pagar'>('view');
    // D7: el pago al proveedor. Con efectivo de la caja pide el código de admin, como un retiro.
    const [pago, setPago] = useState<{ monto: string; medio: string; nota: string }>({ monto: '', medio: 'transferencia', nota: '' });
    // Pagar, cancelar y cerrar piden la autorización de administrador de siempre:
    // la acción espera acá hasta que se autoriza.
    const [porAutorizar, setPorAutorizar] = useState<{ titulo: string; accion: (c: CredencialesAdmin) => void } | null>(null);
    const [receptionItems, setReceptionItems] = useState<ReceptionItem[]>([]);
    const [isLoading, setIsLoading] = useState(false);
    const [fullOrder, setFullOrder] = useState<PurchaseOrder | null>(null);
    const [invoiceMatchesReceived, setInvoiceMatchesReceived] = useState<boolean>(true);
    const [hasQuantityDiff, setHasQuantityDiff] = useState<boolean>(false);


    useEffect(() => {
        if (isOpen && order) {
            loadOrderDetails();
        }
    }, [isOpen, order]);

    const loadOrderDetails = async () => {
        setIsLoading(true);
        setMode('view');
        try {
            const detailedOrderData = await apiService.get<PurchaseOrder>(`/purchase-orders/${order!.id}`);
            setFullOrder(detailedOrderData);
        } catch (error: any) {
            showModal('Error', `No se pudieron cargar los detalles: ${error.message}`, 'error');
        } finally {
            setIsLoading(false);
        }
    };

    // --- MODO RECEPCIÓN (ETAPA 1) ---
    const handleStartReception = () => {
        if (!fullOrder) return;
        const itemsToReceive = fullOrder.items.map(item => ({
            ...item,
            // Dejamos vacío si no hay cantidad recibida, para facilitar el ingreso
            receptionQty: item.quantityReceived > 0 ? Math.round(parseFloat(item.quantityReceived as any)).toString() : '',
            finalCost: item.costPriceAtPurchase.toString(), // No se usa en este modo, pero se inicializa
        }));
        setReceptionItems(itemsToReceive as ReceptionItem[]);
        setMode('receive');
    };

    // --- MODO VALORIZACIÓN (ETAPA 2) ---
    const handleStartValuation = () => {
        if (!fullOrder) return;
        const itemsToValue = fullOrder.items.map(item => ({
            ...item,
            receptionQty: item.quantityReceived.toString(), // Read-only in this mode
            finalCost: item.costPriceAtPurchase.toString() // Editable
        }));

        const hasDiff = fullOrder.items.some(item =>
            parseFloat(item.quantityReceived as any) !== parseFloat(item.quantityOrdered as any)
        );

        setHasQuantityDiff(hasDiff);
        setInvoiceMatchesReceived(true); // por defecto asumimos que la factura refleja lo que llegó
        setReceptionItems(itemsToValue as ReceptionItem[]);
        setMode('valuation');
    };

    const handleItemChange = (itemId: string, field: 'receptionQty' | 'finalCost', value: string) => {
        setReceptionItems(prev => prev.map(item => item.id === itemId ? { ...item, [field]: value } : item));
    };

    // Confirmar ETAPA 1
    const handleConfirmReception = async () => {
        if (!fullOrder) return;
        const payload = {
            items: receptionItems.map(item => ({
                itemId: item.id,
                quantityReceivedNow: item.receptionQty
            }))
        };

        setIsLoading(true);
        try {
            await apiService.post(`/purchase-orders/${fullOrder.id}/receive`, payload);
            showModal('Recepción Exitosa', 'Mercadería ingresada al inventario. Recuerda valorizar la orden luego.', 'success');
            onOrderUpdated();
            onClose();
        } catch (error: any) {
            showModal('Error', `Fallo al recibir: ${error.message}`, 'error');
        } finally {
            setIsLoading(false);
        }
    };

    // Confirmar ETAPA 2
    const handleConfirmValuation = async () => {
        if (!fullOrder) return;
        const payload = {
            invoiceMatchesReceived,
            costUpdates: receptionItems.map(item => ({
                itemId: item.id,
                finalCost: item.finalCost
            }))
        };

        setIsLoading(true);
        try {
            await apiService.post(`/purchase-orders/${fullOrder.id}/finalize-costs`, payload);
            showModal('Orden Finalizada', 'Costos actualizados y orden cerrada correctamente.', 'success');
            onOrderUpdated();
            onClose();
        } catch (error: any) {
            showModal('Error', `Fallo al valorizar: ${error.message}`, 'error');
        } finally {
            setIsLoading(false);
        }
    };

    const renderViewMode = () => {
        if (!fullOrder) return null;
        // D4: un pedido abierto puede haber recibido parte con sus facturas.
        const muestraRecibido = fullOrder.status !== 'ordenado' ||
            fullOrder.items.some(item => parseFloat(item.quantityReceived as any) > 0);
        const facturas = fullOrder.facturas ?? [];
        return (
            <div className="space-y-4">
                <div className="grid grid-cols-2 gap-4 p-2 bg-gray-50 rounded">
                    <p><strong>Proveedor:</strong> {fullOrder.supplierName || 'Sin Proveedor'}</p>
                    <p><strong>Estado:</strong> <StatusBadge status={fullOrder.status} /></p>
                    {/* Solo mostramos costos si NO estamos en etapa de recepción ciega, aunque ViewMode muestra todo */}
                    {fullOrder.status !== 'recibido' && (
                        <>
                            {/* D7: llegada la factura, sólo el costo real. */}
                            {Number(fullOrder.actualCost) > 0
                                ? <p><strong>Costo real:</strong> ${Math.round(Number(fullOrder.actualCost)).toLocaleString('es-CL')} <span className="text-xs text-gray-500">(facturas)</span></p>
                                : <p><strong>Costo estimado:</strong> ${Math.round(fullOrder.totalCost).toLocaleString('es-CL')}</p>}
                            <p>
                                <strong>Pagado:</strong> ${Math.round(Number(fullOrder.amountPaid) || 0).toLocaleString('es-CL')}
                                {(fullOrder.status === 'valorizado' || fullOrder.status === 'pagado_parcial') && (
                                    <span className="ml-2 text-red-600 font-semibold">· Saldo: ${Math.round(saldoDe(fullOrder)).toLocaleString('es-CL')}</span>
                                )}
                            </p>
                        </>
                    )}
                </div>
                <table className="w-full text-sm border-collapse">
                    <thead className="bg-gray-100">
                        <tr>
                            <th className="p-2 text-left">Producto</th>
                            <th className="p-2 text-center">Pedido</th>
                            {muestraRecibido && (
                                <th className="p-2 text-center">Recibido</th>
                            )}
                            <th className="p-2 text-right">
                                {fullOrder.status === 'recibido' ? 'Costo Unit. Anterior' : 'Costo Unit.'}
                            </th>
                            {fullOrder.status !== 'recibido' && (
                                <th className="p-2 text-right">Costo Total</th>
                            )}
                        </tr>
                    </thead>
                    <tbody>
                        {fullOrder.items.map(item => {
                            const ordered = parseFloat(item.quantityOrdered as any);
                            const received = parseFloat(item.quantityReceived as any);
                            const isDiff = muestraRecibido && received !== ordered;
                            return (
                                <tr key={item.id} className="border-b">
                                    <td className="p-2 font-medium">{(item as any).productName}</td>
                                    <td className="p-2 text-center">{ordered}</td>
                                    {muestraRecibido && (
                                        <td className={`p-2 text-center font-semibold ${isDiff ? 'text-orange-600' : 'text-green-600'}`}>
                                            {Math.round(received)}
                                        </td>
                                    )}
                                    {(() => {
                                        // D7: con factura, el costo real de lo que llegó; sin ella, el estimado de lo pedido.
                                        const real = item.costUnitFinal != null && Number(item.costUnitFinal) > 0 ? Number(item.costUnitFinal) : null;
                                        const unit = real ?? parseFloat(item.costPriceAtPurchase as any);
                                        return (<>
                                            <td className="p-2 text-right text-gray-600">
                                                ${Math.round(unit).toLocaleString('es-CL')}
                                                <div className="text-[10px] text-gray-400">{real !== null ? 'Real' : 'Estimado'}</div>
                                            </td>
                                            {fullOrder.status !== 'recibido' && (
                                                <td className="p-2 text-right font-semibold">${Math.round((real !== null ? received : ordered) * unit).toLocaleString('es-CL')}</td>
                                            )}
                                        </>);
                                    })()}
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
                {fullOrder.source !== 'dte' && (
                    <div className="border rounded p-3">
                        <p className="text-sm font-semibold text-gray-700 mb-1">Facturas que llegaron para este pedido</p>
                        {facturas.length === 0 ? (
                            <p className="text-xs text-gray-500">
                                Ninguna todavía. Cuando llegue la factura del proveedor, se recibe en «Por recibir» y
                                lo que traiga se descuenta de este pedido.
                            </p>
                        ) : (
                            <ul className="text-sm divide-y">
                                {facturas.map(f => (
                                    <li key={f.id} className="py-1.5 flex justify-between gap-2">
                                        <span>{f.doc_type === 52 ? 'Guía' : 'Factura'} #{f.folio} · {String(f.issue_date).slice(0, 10)}
                                            {f.status === 'anulado' && <span className="ml-2 text-xs text-red-600">anulada</span>}
                                        </span>
                                        <span className="tabular-nums font-medium">${Math.round(Number(f.total_amount)).toLocaleString('es-CL')}</span>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </div>
                )}
            </div>
        );
    };

    const renderReceiveMode = () => (
        <div className="space-y-4">
            <div className="p-3 bg-blue-50 border border-blue-200 rounded text-blue-800 text-sm">
                <strong>Modo Recepción:</strong> Ingresa la cantidad recibida de cada producto.
            </div>
            <table className="w-full text-sm">
                <thead className="bg-gray-100">
                    <tr>
                        <th className="p-2 text-left">Producto</th>
                        <th className="p-2 text-center w-24">Pedido</th>
                        <th className="p-2 text-center w-32">Cantidad Recibida</th>
                    </tr>
                </thead>
                <tbody>
                    {receptionItems.map(item => (
                        <tr key={item.id} className="border-b">
                            <td className="p-2 font-medium">{(item as any).productName || 'Sin nombre'}</td>
                            <td className="p-2 text-center text-gray-600">{parseFloat(item.quantityOrdered as any)}</td>
                            <td className="p-2">
                                <Input
                                    type="number"
                                    step="1"
                                    min="0"
                                    className="text-center font-bold text-lg"
                                    value={item.receptionQty}
                                    onChange={e => handleItemChange(item.id, 'receptionQty', e.target.value)}
                                />
                            </td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );

    const renderValuationMode = () => (
        <div className="space-y-4">
            {hasQuantityDiff && (
                <div className="p-4 bg-yellow-50 border border-yellow-300 rounded-lg shadow-sm">
                    <h4 className="font-bold text-yellow-800 flex items-center gap-2 mb-3">
                        <Icon icon={AlertTriangle} className="w-5 h-5 text-amber-600" /> Diferencias detectadas. ¿Qué te cobra la factura?
                    </h4>
                    <div className="flex gap-4">
                        <label className={`flex items-center gap-3 text-sm cursor-pointer p-3 border rounded-lg flex-1 transition-all ${invoiceMatchesReceived ? 'bg-orange-50 border-orange-400 ring-2 ring-orange-200' : 'bg-white hover:bg-gray-50'}`}>
                            <input
                                type="radio"
                                name="invoiceMatches"
                                checked={invoiceMatchesReceived}
                                onChange={() => setInvoiceMatchesReceived(true)}
                                className="w-5 h-5 text-orange-600 focus:ring-orange-500"
                            />
                            <span className="font-bold text-gray-900 flex-1">Lo que llegó (recibido)</span>
                        </label>
                        <label className={`flex items-center gap-3 text-sm cursor-pointer p-3 border rounded-lg flex-1 transition-all ${!invoiceMatchesReceived ? 'bg-orange-50 border-orange-400 ring-2 ring-orange-200' : 'bg-white hover:bg-gray-50'}`}>
                            <input
                                type="radio"
                                name="invoiceMatches"
                                checked={!invoiceMatchesReceived}
                                onChange={() => setInvoiceMatchesReceived(false)}
                                className="w-5 h-5 text-orange-600 focus:ring-orange-500"
                            />
                            <span className="font-bold text-gray-900 flex-1">Todo lo pedido (original)</span>
                        </label>
                    </div>
                </div>
            )}

            <div className="p-3 bg-orange-50 border border-orange-200 rounded text-orange-800 text-sm">
                <strong>Modo Valorización:</strong> Ajusta los costos unitarios según la factura final. Esto actualizará el costo maestro del producto.
            </div>
            <table className="w-full text-sm">
                <thead className="bg-gray-100">
                    <tr>
                        <th className="p-2 text-left">Producto</th>
                        <th className="p-2 text-center" title="Cantidad que se usará para calcular el subtotal">Cant. Facturada</th>
                        <th className="p-2 text-center">Costo Unit. Anterior</th>
                        <th className="p-2 text-center w-32">Costo Unit. Nuevo</th>
                        <th className="p-2 text-right">Subtotal Real</th>
                    </tr>
                </thead>
                <tbody>
                    {receptionItems.map(item => {
                        const qtyOriginal = parseFloat((item as any).quantityOrdered || '0');
                        const qtyReceived = parseFloat(item.receptionQty || '0');
                        const qtyToUse = invoiceMatchesReceived ? qtyReceived : qtyOriginal;
                        const qtyLabel = invoiceMatchesReceived ? 'recibido' : 'pedido';
                        const currentCost = parseFloat(item.finalCost) || 0;

                        return (
                            <tr key={item.id} className="border-b">
                                <td className="p-2 font-medium">
                                    {(item as any).productName || 'Sin nombre'}
                                    {hasQuantityDiff && qtyReceived !== qtyOriginal && (
                                        <span className="ml-2 px-2 py-0.5 text-xs rounded-full bg-gray-100 text-gray-600 block sm:inline-block">
                                            (Ped: {qtyOriginal} | Rec: {qtyReceived})
                                        </span>
                                    )}
                                </td>
                                <td className="p-2 text-center font-bold text-gray-700">
                                    {qtyToUse} <span className="text-xs font-normal text-gray-500">({qtyLabel})</span>
                                </td>
                                <td className="p-2 text-center text-gray-400">
                                    ${Math.round(parseFloat((item as any).costPriceAtPurchase || 0)).toLocaleString('es-CL')}
                                </td>
                                <td className="p-2">
                                    <Input
                                        type="number"
                                        step="0.01"
                                        min="0"
                                        className="text-center font-bold text-orange-700 border-orange-300"
                                        value={item.finalCost}
                                        onChange={e => handleItemChange(item.id, 'finalCost', e.target.value)}
                                        prefix="$"
                                    />
                                </td>
                                <td className="p-2 text-right font-bold text-green-700">
                                    ${Math.round(qtyToUse * currentCost).toLocaleString('es-CL')}
                                </td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </div>
    );

    // D7: lo que se debe, contra el costo real (facturas) si ya llegó; si no, el estimado.
    const saldoDe = (o: PurchaseOrder) =>
        (Number(o.actualCost) > 0 ? Number(o.actualCost) : Number(o.totalCost)) - (Number(o.amountPaid) || 0);

    const empezarPago = () => {
        if (!fullOrder) return;
        setPago({ monto: String(Math.round(saldoDe(fullOrder))), medio: 'transferencia', nota: '' });
        setMode('pagar');
    };

    const executePagar = async (credenciales?: CredencialesAdmin) => {
        if (!fullOrder) return;
        if (!credenciales) { setPorAutorizar({ titulo: 'Autorización de pago', accion: executePagar }); return; }
        setIsLoading(true);
        try {
            await apiService.post(`/purchase-orders/${fullOrder.id}/register-payment`, {
                amount: Number(pago.monto), paymentMethod: pago.medio, notes: pago.nota || undefined, ...credenciales,
            });
            const completo = Number(pago.monto) >= Math.round(saldoDe(fullOrder)) - 1;
            showModal('Pago registrado',
                (completo ? 'El pedido quedó pagado.' : 'Pago parcial registrado; el saldo sigue en Por pagar.') +
                (pago.medio === 'efectivo_caja' ? ' La salida de efectivo quedó registrada en la caja.' : ''), 'success');
            onOrderUpdated();
            onClose();
        } catch (error: any) {
            showModal('No se pudo registrar el pago', error.message, 'error');
        } finally {
            setIsLoading(false);
        }
    };

    const renderPagarMode = () => {
        if (!fullOrder) return null;
        const saldo = Math.round(saldoDe(fullOrder));
        const monto = Number(pago.monto) || 0;
        const deCaja = pago.medio === 'efectivo_caja';
        return (
            <div className="py-4 px-4 max-w-md mx-auto space-y-4">
                <div className="text-center">
                    <p className="text-gray-500">{fullOrder.supplierName}</p>
                    <p className="text-3xl font-bold text-gray-800 mt-1">${saldo.toLocaleString('es-CL')}</p>
                    <p className="text-xs text-gray-500">por pagar{Number(fullOrder.amountPaid) > 0 ? ` (ya se pagaron $${Math.round(Number(fullOrder.amountPaid)).toLocaleString('es-CL')})` : ''}</p>
                </div>
                <label className="block">
                    <span className="text-sm font-medium text-gray-700">Monto a pagar</span>
                    <input type="number" min={1} max={saldo}
                        className="mt-1 w-full border border-gray-300 rounded-lg px-3 py-2 text-lg text-right tabular-nums"
                        value={pago.monto} onChange={(e) => setPago(p => ({ ...p, monto: e.target.value }))} />
                    {monto > 0 && monto < saldo - 1 && <span className="text-xs text-amber-700">Pago parcial: quedará un saldo de ${(saldo - monto).toLocaleString('es-CL')}</span>}
                </label>
                <label className="block">
                    <span className="text-sm font-medium text-gray-700">Medio de pago</span>
                    <select className="mt-1 w-full border border-gray-300 rounded-lg px-3 py-2 bg-white"
                        value={pago.medio} onChange={(e) => setPago(p => ({ ...p, medio: e.target.value }))}>
                        <option value="transferencia">Transferencia</option>
                        <option value="efectivo_caja">Efectivo de la caja</option>
                        <option value="cheque">Cheque</option>
                        <option value="otro">Otro</option>
                    </select>
                </label>
                {deCaja && (
                    <p className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-xs text-amber-900">
                        Quedará como «Pago a proveedor» en el turno abierto, para que el cuadre de caja coincida.
                    </p>
                )}
                <label className="block">
                    <span className="text-sm font-medium text-gray-700">Nota (opcional)</span>
                    <input className="mt-1 w-full border border-gray-300 rounded-lg px-3 py-2" placeholder="N° de transferencia, quién recibió…"
                        value={pago.nota} onChange={(e) => setPago(p => ({ ...p, nota: e.target.value }))} />
                </label>
                <p className="text-xs text-gray-500 text-center">Al registrar el pago se pedirá la autorización de un administrador.</p>
                <div className="text-center pt-1">
                    <button onClick={() => executePagar()}
                        disabled={isLoading || !(monto > 0) || monto > saldo + 1}
                        className="px-8 py-3 bg-green-600 text-white font-bold rounded-lg hover:bg-green-700 disabled:opacity-50 transition-colors">
                        Registrar pago
                    </button>
                </div>
            </div>
        );
    };

    // D7: lo que llegó con factura queda por pagar; lo que falta se anota para reclamarlo.
    const executeCerrar = async (credenciales?: CredencialesAdmin) => {
        if (!credenciales) { setPorAutorizar({ titulo: 'Autorización para cerrar el pedido', accion: executeCerrar }); return; }
        setIsLoading(true);
        try {
            await apiService.post(`/purchase-orders/${fullOrder!.id}/cerrar`, credenciales);
            showModal('Pedido cerrado', 'Lo recibido pasa a Por pagar y el faltante quedó registrado para el reclamo al proveedor.', 'success');
            onOrderUpdated();
            onClose();
        } catch (error: any) {
            showModal('Error', `No se pudo cerrar: ${error.message}`, 'error');
        } finally {
            setIsLoading(false);
        }
    };

    const renderCerrarMode = () => {
        if (!fullOrder) return null;
        const faltan = fullOrder.items.filter(i => parseFloat(i.quantityReceived as any) < parseFloat(i.quantityOrdered as any) * 0.98);
        return (
            <div className="py-6 px-4 max-w-lg mx-auto space-y-5">
                <div className="text-center">
                    <h3 className="text-xl font-bold text-gray-800">¿Cerrar con lo que llegó?</h3>
                    <p className="text-gray-500 mt-2">Proveedor: <strong>{fullOrder.supplierName}</strong></p>
                </div>
                {faltan.length > 0 && (
                    <div className="bg-amber-50 border border-amber-200 rounded-lg p-4">
                        <p className="font-semibold text-amber-900 mb-2">Productos que no llegaron y dejarán de esperarse:</p>
                        <ul className="text-sm text-amber-900 list-disc pl-5">
                            {faltan.map(i => (
                                <li key={i.id}>{(i as any).productName}: {Math.round((parseFloat(i.quantityOrdered as any) - parseFloat(i.quantityReceived as any)) * 100) / 100}</li>
                            ))}
                        </ul>
                        <p className="text-xs text-amber-800 mt-2">Quedarán registrados en el pedido para el reclamo al proveedor.</p>
                    </div>
                )}
                <p className="text-sm text-gray-600 text-center">
                    Lo recibido, con su factura, pasa a <strong>Por pagar</strong>.
                </p>
                <div className="text-center">
                    <button
                        onClick={() => executeCerrar()}
                        disabled={isLoading}
                        className="px-8 py-3 bg-blue-600 text-white font-bold rounded-lg hover:bg-blue-700 transition-colors"
                    >
                        Cerrar pedido
                    </button>
                </div>
            </div>
        );
    };

    const executeCancelOrder = async (refundType: string | null, credenciales?: CredencialesAdmin) => {
        if (!credenciales) {
            setPorAutorizar({ titulo: 'Autorización para cancelar el pedido', accion: (c) => executeCancelOrder(refundType, c) });
            return;
        }
        setIsLoading(true);
        try {
            await apiService.post(`/purchase-orders/${fullOrder!.id}/cancel`, { refundType, ...credenciales });
            showModal('Éxito', 'Orden cancelada correctamente.', 'success');
            onOrderUpdated();
            onClose();
        } catch (error: any) {
            showModal('Error', `No se pudo cancelar: ${error.message}`, 'error');
        } finally {
            setIsLoading(false);
        }
    };

    const renderCancelMode = () => {
        if (!fullOrder) return null;
        const hasAbono = fullOrder.amountPaid > 0;

        return (
            <div className="py-6 px-4 max-w-lg mx-auto space-y-6">
                <div className="text-center">
                    <div className="w-16 h-16 bg-red-100 rounded-full flex items-center justify-center mx-auto mb-4">
                        <Icon icon={AlertTriangle} className="w-8 h-8 text-red-600" />
                    </div>
                    <h3 className="text-xl font-bold text-gray-800">¿Cancelar este pedido?</h3>
                    <p className="text-gray-500 mt-2">Proveedor: <strong>{fullOrder.supplierName}</strong></p>
                    <p className="text-gray-500">Total: <strong>${Math.round(fullOrder.totalCost).toLocaleString('es-CL')}</strong></p>
                </div>

                {hasAbono && (
                    <div className="bg-yellow-50 border border-yellow-200 rounded-lg p-4">
                        <p className="font-semibold text-yellow-800 text-center mb-4">
                            Esta orden tiene un abono de <span className="text-lg">${Math.round(fullOrder.amountPaid).toLocaleString('es-CL')}</span>
                        </p>
                        <p className="text-sm text-yellow-700 text-center mb-4">¿Qué pasó con el abono?</p>
                        <div className="grid grid-cols-2 gap-3">
                            <button
                                onClick={() => executeCancelOrder('devuelto')}
                                disabled={isLoading}
                                className="p-4 rounded-lg border-2 border-red-300 bg-red-50 hover:bg-red-100 transition-colors text-center"
                            >
                                <Icon icon={Banknote} className="w-7 h-7 mx-auto mb-1 text-red-600" />
                                <span className="font-bold text-red-700 block">Se devolvió</span>
                                <span className="text-xs text-red-600">El dinero fue devuelto</span>
                            </button>
                            <button
                                onClick={() => executeCancelOrder('credito')}
                                disabled={isLoading}
                                className="p-4 rounded-lg border-2 border-blue-300 bg-blue-50 hover:bg-blue-100 transition-colors text-center"
                            >
                                <Icon icon={FileText} className="w-7 h-7 mx-auto mb-1 text-blue-600" />
                                <span className="font-bold text-blue-700 block">Queda como crédito</span>
                                <span className="text-xs text-blue-600">A favor para otra compra</span>
                            </button>
                        </div>
                    </div>
                )}

                {!hasAbono && (
                    <div className="text-center">
                        <p className="text-gray-500 mb-4">Esta acción no se puede deshacer.</p>
                        <button
                            onClick={() => executeCancelOrder(null)}
                            disabled={isLoading}
                            className="px-8 py-3 bg-red-600 text-white font-bold rounded-lg hover:bg-red-700 transition-colors"
                        >
                            Sí, cancelar pedido
                        </button>
                    </div>
                )}
            </div>
        );
    };

    const renderFooter = () => {
        if (!fullOrder) return null;

        if (mode === 'cancel' || mode === 'cerrar' || mode === 'pagar') {
            return (
                <div className="flex justify-center w-full">
                    <Button variant="secondary" onClick={() => setMode('view')}>← Volver</Button>
                </div>
            );
        }

        if (mode === 'receive') {
            return (
                <div className="flex justify-between w-full">
                    <Button variant="secondary" onClick={() => setMode('view')}>Cancelar</Button>
                    <Button onClick={handleConfirmReception} disabled={isLoading}>Confirmar Ingreso Stock</Button>
                </div>
            );
        }

        if (mode === 'valuation') {
            return (
                <div className="flex justify-between w-full">
                    <Button variant="secondary" onClick={() => setMode('view')}>Cancelar</Button>
                    <Button onClick={handleConfirmValuation} disabled={isLoading} variant="primary">Finalizar Costos</Button>
                </div>
            );
        }

        // View Mode Actions
        return (
            <div className="flex justify-between w-full">
                <div className="flex gap-2">
                    <Button variant="secondary" onClick={onClose}>Cerrar</Button>
                    {fullOrder.status === 'ordenado' && (
                        // D7: si ya llegó parte, se cierra con lo que llegó (queda por pagar);
                        // cancelar lo sacaba de "Por pagar" junto con su factura.
                        fullOrder.items.some(item => parseFloat(item.quantityReceived as any) > 0) ? (
                            <Button variant="secondary" onClick={() => setMode('cerrar')} disabled={isLoading}>
                                Cerrar con lo que llegó
                            </Button>
                        ) : (
                            <Button variant="custom" className="bg-red-100 text-red-700 hover:bg-red-200 border border-red-300" onClick={() => setMode('cancel')} disabled={isLoading}>
                                Cancelar Pedido
                            </Button>
                        )
                    )}
                </div>
                <div className="flex gap-2">
                    {fullOrder.status === 'ordenado' && (
                        <Button onClick={handleStartReception} variant="secondary">
                            {/* Lo normal es recibir con la factura, en «Por recibir»: esto es para lo que llega sin factura. */}
                            Recibir sin factura
                        </Button>
                    )}
                    {fullOrder.status === 'recibido' && (() => {
                        const hasChanges = fullOrder.items.some(item =>
                            parseFloat(item.quantityReceived as any) !== parseFloat(item.quantityOrdered as any)
                        );
                        return hasChanges ? (
                            <Button onClick={handleStartReception} variant="custom" className="bg-yellow-500 text-white hover:bg-yellow-600">
                                Editar mercadería
                            </Button>
                        ) : null;
                    })()}
                    {fullOrder.status === 'recibido' && (
                        <Button onClick={handleStartValuation} variant="custom" className="bg-orange-600 text-white hover:bg-orange-700">
                            Valorizar Orden
                        </Button>
                    )}
                    {(fullOrder.status === 'valorizado' || fullOrder.status === 'pagado_parcial') && (
                        <Button onClick={empezarPago} variant="custom" className="bg-green-600 text-white hover:bg-green-700">
                            Registrar pago
                        </Button>
                    )}
                </div>
            </div>
        );
    };

    return (
        <>
        <AdminAuthModal
            isOpen={porAutorizar !== null}
            onClose={() => setPorAutorizar(null)}
            onSuccess={(credenciales) => { const p = porAutorizar; setPorAutorizar(null); p?.accion(credenciales); }}
            title={porAutorizar?.titulo ?? 'Autorización'}
            description="Esta acción requiere autorización de un administrador."
            wrapperClassName="z-[60]"
        />
        <Modal
            isOpen={isOpen}
            onClose={onClose}
            title={mode === 'cancel' ? 'Cancelar Pedido' : mode === 'cerrar' ? 'Cerrar con lo que llegó' : mode === 'pagar' ? 'Registrar pago' : mode === 'receive' ? 'Recepción de Mercadería' : mode === 'valuation' ? 'Valorización de Costos' : `Orden #${order?.id.substring(0, 8)}`}
            size="4xl"
            footer={renderFooter()}
        >
            {isLoading ? <p className="p-8 text-center">Cargando...</p> :
                mode === 'cancel' ? renderCancelMode() :
                mode === 'cerrar' ? renderCerrarMode() :
                mode === 'pagar' ? renderPagarMode() :
                    mode === 'receive' ? renderReceiveMode() :
                        mode === 'valuation' ? renderValuationMode() :
                            renderViewMode()
            }
        </Modal>
        </>
    );
};