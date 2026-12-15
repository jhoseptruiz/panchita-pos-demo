// src/components/features/CreatePurchaseOrderModal.tsx

import React, { useState, useEffect, useRef } from 'react';
import { useDiferido } from '../../hooks/useListaPorPartes';
import { ArrowLeft, ChevronRight, Trash2, Search, FilePlus, Save, Package, Printer } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { Select } from '../ui/Select';
import { Icon } from '../ui/Icon';
import { useAppContext } from '../../contexts/AppContext';
import { apiService } from '../../services/apiService';
import type { PurchaseOrderItem, Supplier, Product } from '../../types/definitions';

interface CreatePurchaseOrderModalProps {
    isOpen: boolean;
    onClose: () => void;
    onOrderCreated: () => void;
    suppliers?: Supplier[];
    products?: Product[];
    lowStockProductIds?: Set<string>;
    onOrderProductIds?: Set<string>;
}

export const CreatePurchaseOrderModal: React.FC<CreatePurchaseOrderModalProps> = ({
    isOpen, onClose, onOrderCreated
}) => {
    const { showModal } = useAppContext();
    const [step, setStep] = useState(1);
    const [selectedSupplierId, setSelectedSupplierId] = useState<string>('');
    // Enhanced item state
    const [items, setItems] = useState<Array<Omit<PurchaseOrderItem, 'id' | 'quantityReceived' | 'quantityReceived'> & {
        productName: string,
        soldByWeight: boolean,
        currentStock: number
    }>>([]);
    const [notes, setNotes] = useState('');
    const [expectedDeliveryDate, setExpectedDeliveryDate] = useState('');
    const [advancePayment, setAdvancePayment] = useState('');
    const [productSearchTerm, setProductSearchTerm] = useState('');

    // Local state for fresh DB data
    // C4. Un buscador (20 resultados, como el de Consultas) en vez del catálogo entero.
    const [availableProducts, setAvailableProducts] = useState<Product[]>([]);
    const [totalBusqueda, setTotalBusqueda] = useState(0);
    const [buscando, setBuscando] = useState(false);
    const [localSuppliers, setLocalSuppliers] = useState<Supplier[]>([]);
    const [localLowStock, setLocalLowStock] = useState<Set<string>>(new Set());
    const [localOnOrder, setLocalOnOrder] = useState<Set<string>>(new Set());
    const [isLoadingData, setIsLoadingData] = useState(false);

    // UI Helpers
    const scrollRef = useRef<HTMLDivElement>(null);

    const resetForm = () => {
        setStep(1);
        setSelectedSupplierId('');
        setItems([]);
        setNotes('');
        setExpectedDeliveryDate('');
        setAdvancePayment('');
        setProductSearchTerm('');
    }

    useEffect(() => {
        if (isOpen) {
            resetForm();
            const fetchFreshData = async () => {
                setIsLoadingData(true);
                try {
                    const [supData, lowStock, onOrderData] = await Promise.all([
                        apiService.get<Supplier[]>('/suppliers'),
                        apiService.get<Product[]>('/products/low-stock'),
                        apiService.get<string[]>('/products/on-order')
                    ]);
                    setLocalSuppliers(supData);
                    setLocalLowStock(new Set(lowStock.map(p => p.id)));
                    setLocalOnOrder(new Set(onOrderData));
                } catch (e) {
                    showModal('Aviso', 'No se pudieron cargar los datos frescos del inventario.', 'error');
                } finally {
                    setIsLoadingData(false);
                }
            };
            fetchFreshData();
        }
    }, [isOpen]);

    // Scroll to bottom when items added (optional UX tweak)
    useEffect(() => {
        if (scrollRef.current) {
            scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
        }
    }, [items.length]);

    const handleAddItem = (product: Product, quantity: number) => {
        if (quantity < 0) return;
        setItems(prev => {
            const existingIndex = prev.findIndex(i => i.productId === product.id);
            if (existingIndex > -1) {
                // If exists, highlight or scroll to it? For now just update qty
                const newItems = [...prev];
                // Don't auto-add current stock logic here, just cumulative add
                newItems[existingIndex].quantityOrdered += quantity;
                return newItems;
            } else {
                return [...prev, {
                    productId: product.id,
                    productName: product.name,
                    quantityOrdered: quantity,
                    costPriceAtPurchase: product.costPrice || 0,
                    soldByWeight: product.soldByWeight,
                    currentStock: product.stock
                }];
            }
        });
    };

    const handleUpdateItem = (productId: string, field: 'quantityOrdered' | 'costPriceAtPurchase', value: string) => {
        // Allow empty string for better typing experience
        if (value === '') {
            // We need to handle this carefully as the types expect numbers.
            // Usually inputs are controlled strings, but here we are mapping to objects.
            // Let's assume 0 for now
        }

        const numericValue = parseFloat(value.replace(',', '.')) || 0;
        setItems(prev => {
            return prev.map(i => i.productId === productId ? { ...i, [field]: numericValue } : i);
        });
    };

    const handlePrintOrderList = () => {
        if (items.length === 0) {
            showModal('Error', 'No hay productos en la orden para imprimir.', 'error');
            return;
        }

        const supplierName = selectedSupplierId
            ? localSuppliers.find(s => s.id === selectedSupplierId)?.name || 'Sin Proveedor'
            : 'Sin Proveedor';

        const printWindow = window.open('', '', 'width=800,height=600');
        if (!printWindow) {
            showModal('Error', 'No se pudo abrir la ventana de impresión. Verifica los permisos del navegador.', 'error');
            return;
        }

        printWindow.document.write(`
            <!DOCTYPE html>
            <html>
            <head>
                <title>Lista de Pedido - ${supplierName}</title>
                <style>
                    body {
                        font-family: Arial, sans-serif;
                        padding: 20px;
                        max-width: 800px;
                        margin: 0 auto;
                    }
                    h1 {
                        text-align: center;
                        color: #333;
                        border-bottom: 2px solid #4F46E5;
                        padding-bottom: 10px;
                    }
                    .header-info {
                        margin: 20px 0;
                        display: flex;
                        justify-content: space-between;
                    }
                    table {
                        width: 100%;
                        border-collapse: collapse;
                        margin: 20px 0;
                    }
                    th, td {
                        border: 1px solid #ddd;
                        padding: 12px;
                        text-align: left;
                    }
                    th {
                        background-color: #4F46E5;
                        color: white;
                        font-weight: bold;
                    }
                    tr:nth-child(even) {
                        background-color: #f9f9f9;
                    }
                    .total {
                        text-align: right;
                        font-size: 18px;
                        font-weight: bold;
                        margin: 20px 0;
                        padding: 10px;
                        background-color: #f0f0f0;
                        border-radius: 5px;
                    }
                    .signature {
                        margin-top: 60px;
                        padding-top: 10px;
                        border-top: 2px solid #000;
                        width: 250px;
                        text-align: center;
                    }
                    .checkbox {
                        width: 20px;
                        height: 20px;
                        border: 2px solid #333;
                        display: inline-block;
                    }
                    @media print {
                        body { padding: 10px; }
                    }
                </style>
            </head>
            <body>
                <h1>Lista de Pedido</h1>
                <div class="header-info">
                    <div><strong>Proveedor:</strong> ${supplierName}</div>
                    <div><strong>Fecha:</strong> ${new Date().toLocaleDateString('es-CL')}</div>
                </div>
                <table>
                    <thead>
                        <tr>
                            <th style="width: 50%">Producto</th>
                            <th style="width: 20%; text-align: center">Cantidad Sugerida</th>
                            <th style="width: 15%; text-align: right">Precio Unit.</th>
                            <th style="width: 15%; text-align: center">Trae</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${items.map(item => `
                            <tr>
                                <td>${item.productName}</td>
                                <td style="text-align: center; font-weight: bold">${item.quantityOrdered}</td>
                                <td style="text-align: right">$${Math.round(item.costPriceAtPurchase).toLocaleString('es-CL')}</td>
                                <td style="text-align: center"><span class="checkbox"></span></td>
                            </tr>
                        `).join('')}
                    </tbody>
                </table>
                <div class="total">
                    Total Estimado: $${Math.round(totalCost).toLocaleString('es-CL')}
                </div>
                <div class="signature">
                    Firma y Sello del Proveedor
                </div>
            </body>
            </html>
        `);

        printWindow.document.close();
        setTimeout(() => {
            printWindow.print();
        }, 250);
    };

    const handleRemoveItem = (productId: string) => {
        setItems(prev => prev.filter(i => i.productId !== productId));
    };

    const totalCost = items.reduce((sum, item) => sum + (item.costPriceAtPurchase * item.quantityOrdered), 0);

    const handleSubmit = async () => {
        // Validation moved to button or here
        if (items.length === 0) {
            showModal('Error', 'La orden está vacía.', 'error');
            return;
        }

        const payload = {
            supplierId: selectedSupplierId || null,
            items: items.map(({ productId, quantityOrdered, costPriceAtPurchase }) => ({
                productId,
                quantity: quantityOrdered,
                costPrice: costPriceAtPurchase
            })),
            totalCost: totalCost,
            notes,
            expectedDeliveryDate: expectedDeliveryDate || null,
            amountPaid: parseFloat(advancePayment) || 0,
        }

        try {
            await apiService.post('/purchase-orders', payload);
            showModal('Éxito', 'Orden creada exitosamente.', 'success');
            onOrderCreated();
            onClose();
        } catch (error: any) {
            showModal('Error', error.message, 'error');
        }
    }

    // Lo filtra el servidor: el proveedor elegido y lo que se escribe (sin tildes).
    const buscarProducto = useDiferido(productSearchTerm, 250);
    useEffect(() => {
        if (!isOpen) return;
        let vigente = true;
        const params = new URLSearchParams({ page: '1', limit: '20', include_inactive: 'true' });
        if (buscarProducto.trim()) params.set('buscar', buscarProducto.trim());
        if (selectedSupplierId) params.set('proveedor', selectedSupplierId);
        setBuscando(true);
        apiService.get<{ products: Product[]; total: number }>(`/products?${params.toString()}`)
            .then((r) => { if (vigente) { setAvailableProducts(r.products || []); setTotalBusqueda(r.total ?? 0); } })
            .catch(() => { if (vigente) setAvailableProducts([]); })
            .finally(() => { if (vigente) setBuscando(false); });
        return () => { vigente = false; };
    }, [isOpen, buscarProducto, selectedSupplierId]);

    // --- SMART RECOMMENDATION LOGIC ---
    const handleSmartRecommend = async () => {
        try {
            let url = '/products/recommendations';
            if (selectedSupplierId) url += `?supplierId=${selectedSupplierId}`;

            const recommendations: any[] = await apiService.get(url);

            if (!recommendations || recommendations.length === 0) {
                showModal('Info', 'Todo en orden. No hay sugerencias de reposición automática.', 'info');
                return;
            }

            let addedCount = 0;
            const itemsToAdd: any[] = [];

            recommendations.forEach(rec => {
                const existingIdx = items.findIndex(i => i.productId === rec.productId);
                if (existingIdx === -1) {
                    itemsToAdd.push({
                        productId: rec.productId,
                        productName: rec.product.name,
                        quantityOrdered: rec.quantityToOrder,
                        costPriceAtPurchase: rec.product.costPrice || 0,
                        soldByWeight: rec.product.soldByWeight,
                        currentStock: rec.currentStock
                    });
                    addedCount++;
                }
            });

            if (addedCount > 0) {
                setItems(prev => [...prev, ...itemsToAdd]);
                showModal('Sugerencias Agregadas', `Se añadieron ${addedCount} productos que necesitan stock.`, 'success');
            } else if (items.length > 0) {
                showModal('Info', 'Las sugerencias ya estaban en tu lista.', 'info');
            } else {
                showModal('Info', 'Todo en orden, no hay alerta de quiebre para agregar.', 'info');
            }
        } catch (error: any) {
            showModal('Error', 'Fallo al obtener recomendaciones.', 'error');
        }
    };

    return (
        <Modal isOpen={isOpen} onClose={onClose} title="Nueva Orden de Compra" size="5xl" scrollable={false}
            footer={
                <div className="w-full flex justify-between items-center bg-gray-50 p-4 rounded-b-lg">
                    <div className="flex gap-4 items-center">
                        <div className="text-right">
                            <span className="block text-xs text-gray-500 uppercase font-bold">Total Estimado</span>
                            <span className="block text-2xl font-bold text-gray-800">${Math.round(totalCost).toLocaleString('es-CL')}</span>
                        </div>
                    </div>
                    <div className="flex gap-3">
                        <Button variant="secondary" onClick={onClose}>Cancelar</Button>
                        {step === 1 ? (
                            <Button onClick={() => setStep(2)} disabled={items.length === 0} className="px-6">
                                Revisar y Finalizar <Icon icon={ChevronRight} className="ml-2 w-4 h-4" />
                            </Button>
                        ) : (
                            <>
                                <Button variant="secondary" onClick={() => setStep(1)}><Icon icon={ArrowLeft} /> Volver</Button>
                                <Button variant="primary" onClick={handleSubmit} className="px-8 bg-green-600 hover:bg-green-700">
                                    <Icon icon={Save} className="mr-2" /> Confirmar Pedido
                                </Button>
                            </>
                        )}
                    </div>
                </div>
            }
        >
            {step === 1 && (
                <div className="flex flex-col h-full">
                    {/* Header: Global Settings (Fixed, non-scrolling) */}
                    <div className="flex-none p-5 pb-2">
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 bg-blue-50 p-4 rounded-lg border border-blue-100">
                            <div className="md:col-span-1">
                                <label className="block text-xs font-bold text-gray-700 uppercase mb-1">Proveedor Principal</label>
                                <Select value={selectedSupplierId} onChange={e => setSelectedSupplierId(e.target.value)} className="bg-white">
                                    <option value="">-- Todos los productos --</option>
                                    {localSuppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                                </Select>
                            </div>
                            <div className="md:col-span-2 flex items-end gap-2">
                                {selectedSupplierId && (
                                    <Button variant="custom" className="bg-indigo-100 text-indigo-700 hover:bg-indigo-200 border border-indigo-200 w-full md:w-auto animate-in fade-in" onClick={handleSmartRecommend}>
                                        <Icon icon={FilePlus} className="w-4 h-4 mr-2" />
                                        Rellenar Faltantes (Smart Replenish)
                                    </Button>
                                )}
                                {items.length > 0 && (
                                    <Button variant="custom" className="bg-green-100 text-green-700 hover:bg-green-200 border border-green-200 w-full md:w-auto animate-in fade-in" onClick={handlePrintOrderList}>
                                        <Icon icon={Printer} className="w-4 h-4 mr-2" />
                                        Imprimir Lista
                                    </Button>
                                )}
                            </div>
                        </div>
                    </div>

                    {/* Content: Split View (Scrolling Areas) */}
                    <div className="flex-1 min-h-0 flex flex-col md:flex-row gap-6 p-5 pt-2">
                        {/* LEFT: Catalog / Search */}
                        <div className="w-full md:w-1/3 flex flex-col border rounded-lg bg-gray-50 overflow-hidden h-full">
                            <div className="p-3 border-b bg-white flex-none">
                                <h3 className="font-bold text-gray-700 flex items-center gap-2 mb-2">
                                    <Icon icon={Search} className="w-4 h-4" /> Catálogo
                                </h3>
                                <Input
                                    placeholder="Buscar producto..."
                                    value={productSearchTerm}
                                    onChange={e => setProductSearchTerm(e.target.value)}
                                    className="text-sm"
                                />
                            </div>
                            <div className="flex-1 overflow-y-auto p-2 space-y-2">
                                {(isLoadingData || buscando) && availableProducts.length === 0 ? (
                                    <div className="flex justify-center items-center h-32 text-gray-500 animate-pulse">
                                        Cargando productos...
                                    </div>
                                ) : availableProducts.map(p => {
                                    const isLow = localLowStock.has(p.id);
                                    const onOrder = localOnOrder.has(p.id);
                                    return (
                                        <div key={p.id} className="bg-white p-3 rounded border hover:shadow-sm transition-shadow flex justify-between items-center group">
                                            <div className="overflow-hidden">
                                                <div className="font-medium text-gray-800 truncate" title={p.name}>{p.name}</div>
                                                <div className="flex gap-2 text-xs mt-1">
                                                    <span className={`px-1.5 rounded ${isLow ? 'bg-red-100 text-red-700 font-bold' : 'bg-gray-100 text-gray-600'}`}>
                                                        Stock: {p.stock}
                                                    </span>
                                                    <span className="text-gray-400">${Math.round(p.costPrice || 0).toLocaleString()}</span>
                                                </div>
                                                {onOrder && <span className="text-[10px] text-blue-600 block mt-0.5">Ya pedido</span>}
                                            </div>
                                            <Button size="sm" variant="secondary" onClick={() => handleAddItem(p, 0)} className="opacity-0 group-hover:opacity-100 transition-opacity">
                                                +
                                            </Button>
                                        </div>
                                    );
                                })}
                                {!buscando && availableProducts.length === 0 && (
                                    <div className="text-center p-8 text-gray-400 text-sm">No se encontraron productos.</div>
                                )}
                                {totalBusqueda > availableProducts.length && (
                                    <div className="text-center p-2 text-gray-500 text-xs">
                                        {availableProducts.length} de {totalBusqueda}: escriba para encontrar el que busca.
                                    </div>
                                )}
                            </div>
                        </div>

                        {/* RIGHT: Order Sheet (Table) */}
                        <div className="w-full md:w-2/3 flex flex-col border rounded-lg bg-white overflow-hidden shadow-sm h-full">
                            <div className="p-3 border-b bg-gray-50 flex justify-between items-center flex-none">
                                <h3 className="font-bold text-gray-800 flex items-center gap-2">
                                    <Icon icon={Package} className="w-4 h-4" /> Detalle del Pedido
                                </h3>
                                <span className="text-xs bg-blue-100 text-blue-800 px-2 py-1 rounded-full">{items.length} items</span>
                            </div>

                            <div className="flex-1 overflow-y-auto" ref={scrollRef}>
                                {items.length === 0 ? (
                                    <div className="h-full flex flex-col items-center justify-center text-gray-400">
                                        <Icon icon={Package} className="w-12 h-12 mb-2 opacity-20" />
                                        <p>Selecciona productos del catálogo para comenzar.</p>
                                    </div>
                                ) : (
                                    <table className="w-full text-sm">
                                        <thead className="bg-gray-50 text-gray-500 uppercase text-xs sticky top-0 z-10">
                                            <tr>
                                                <th className="p-3 text-left">Producto</th>
                                                <th className="p-3 text-center w-24">Stock Actual</th>
                                                <th className="p-3 text-center w-32">Cantidad</th>
                                                <th className="p-3 text-right w-32">Costo Unit.</th>
                                                <th className="p-3 text-right w-32">Subtotal</th>
                                                <th className="p-3 w-10"></th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y">
                                            {items.map((item) => (
                                                <tr key={item.productId} className="hover:bg-blue-50/30 transition-colors">
                                                    <td className="p-3 font-medium text-gray-800">
                                                        {item.productName}
                                                    </td>
                                                    <td className="p-3 text-center text-gray-500">
                                                        {item.currentStock}
                                                    </td>
                                                    <td className="p-2">
                                                        <Input
                                                            type="number"
                                                            value={item.quantityOrdered || ''}
                                                            onChange={e => handleUpdateItem(item.productId, 'quantityOrdered', e.target.value)}
                                                            className="text-center font-bold"
                                                            min={0}
                                                        />
                                                    </td>
                                                    <td className="p-2">
                                                        <div className="relative">
                                                            <span className="absolute left-2 top-1.5 text-gray-400">$</span>
                                                            <Input
                                                                type="number"
                                                                value={item.costPriceAtPurchase}
                                                                onChange={e => handleUpdateItem(item.productId, 'costPriceAtPurchase', e.target.value)}
                                                                className="pl-5 text-right text-gray-600"
                                                            />
                                                        </div>
                                                    </td>
                                                    <td className="p-3 text-right font-medium text-gray-800">
                                                        ${Math.round(item.quantityOrdered * item.costPriceAtPurchase).toLocaleString('es-CL')}
                                                    </td>
                                                    <td className="p-3 text-center">
                                                        <button onClick={() => handleRemoveItem(item.productId)} className="text-gray-400 hover:text-red-500 transition-colors">
                                                            <Icon icon={Trash2} className="w-4 h-4" />
                                                        </button>
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                )}
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {step === 2 && (
                <div className="max-w-2xl mx-auto py-8 overflow-y-auto">
                    <h3 className="text-xl font-bold mb-6 text-center">Detalles Finales</h3>

                    <div className="bg-white p-6 rounded-lg border shadow-sm space-y-6">
                        <div className="grid grid-cols-1 gap-4">
                            <Input
                                label="Fecha de Entrega Estimada"
                                type="date"
                                value={expectedDeliveryDate}
                                onChange={e => setExpectedDeliveryDate(e.target.value)}
                            />

                            <div>
                                <label className="block text-sm font-medium text-gray-700 mb-1">Notas / Instrucciones</label>
                                <textarea
                                    className="w-full p-2 border rounded-md focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition-all"
                                    rows={3}
                                    placeholder="Ej: Llamar al llegar, dejar en recepción..."
                                    value={notes}
                                    onChange={e => setNotes(e.target.value)}
                                />
                            </div>

                            <div>
                                <label className="block text-sm font-medium text-gray-700 mb-1">Abono (opcional)</label>
                                <div className="relative">
                                    <span className="absolute left-3 top-2 text-gray-400">$</span>
                                    <input
                                        type="number"
                                        className="w-full pl-7 p-2 border rounded-md focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition-all"
                                        placeholder="0"
                                        value={advancePayment}
                                        onChange={e => setAdvancePayment(e.target.value)}
                                        min={0}
                                    />
                                </div>
                                <p className="text-xs text-gray-400 mt-1">Si pagas un adelanto al proveedor, ingrésalo aquí.</p>
                            </div>
                        </div>

                        <div className="bg-yellow-50 p-4 rounded-md border border-yellow-100 flex gap-3">
                            <Icon icon={Package} className="text-yellow-600 w-5 h-5 flex-shrink-0 mt-0.5" />
                            <div>
                                <h4 className="font-bold text-yellow-800 text-sm">Resumen</h4>
                                <p className="text-sm text-yellow-700 mt-1">
                                    Estás ordenando <strong>{items.length} productos</strong> por un total estimado de <strong>${Math.round(totalCost).toLocaleString('es-CL')}</strong>.
                                    {parseFloat(advancePayment) > 0 && (
                                        <> Abono: <strong>${Math.round(parseFloat(advancePayment)).toLocaleString('es-CL')}</strong></>)}
                                </p>
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </Modal>
    );
}