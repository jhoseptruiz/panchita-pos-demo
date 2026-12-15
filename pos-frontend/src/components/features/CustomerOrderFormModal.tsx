// src/components/features/CustomerOrderFormModal.tsx

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Trash2, PlusCircle, ArrowLeft, ChevronRight, Cake, Croissant, Hash } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { Icon } from '../ui/Icon';
import { Select } from '../ui/Select';
import { Numpad } from '../ui/Numpad';
import { useAppContext } from '../../contexts/AppContext';
import { apiService } from '../../services/apiService';
import type { CustomerOrder, CustomerOrderItem, Category, CompositionRule, Product } from '../../types/definitions';
import { useOrderItems } from '../../hooks/useOrderItems';
import type { OrderItemConfig, OrderItemWithMeta } from '../../hooks/useOrderItems';
import { useCashSession } from '../../contexts/CashSessionContext';
import { PaymentMethodModal } from './PaymentMethodModal';
import type { CredencialesAdmin } from './AdminAuthModal';
import { formatThousands, parseThousands } from '../../utils/numberFormatters';

const QuantityInputModal: React.FC<{
    isOpen: boolean;
    onClose: () => void;
    productInfo: { name: string; price: number; soldByWeight: boolean; } | null;
    onConfirm: (quantity: number, config: OrderItemConfig) => void;
    config: OrderItemConfig;
}> = ({ isOpen, onClose, productInfo, onConfirm, config }) => {
    const [quantity, setQuantity] = useState('1');
    const [error, setError] = useState<string | null>(null);
    // El 1 de partida está como seleccionado: la primera tecla lo reemplaza.
    // Antes se le pegaba: teclear 12 dejaba 112 empanadas.
    const [inicial, setInicial] = useState(true);

    useEffect(() => {
        if (isOpen) {
            setQuantity('1');
            setInicial(true);
            setError(null);
        }
    }, [isOpen]);

    const cambiarCantidad = (v: string) => {
        if (inicial) {
            // El Numpad armó el valor sobre el 1: se toma sólo lo tecleado (o nada, si borró).
            const tecleado = v.length > quantity.length && v.startsWith(quantity) ? v.slice(quantity.length) : '';
            setQuantity(tecleado === '.' ? '0.' : tecleado);
            setInicial(false);
        } else setQuantity(v);
    };

    if (!productInfo) return null;

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        const numQuantity = parseFloat(quantity.replace(',', '.'));

        setError(null);

        if (isNaN(numQuantity) || numQuantity <= 0) {
            setError("Por favor, ingrese una cantidad válida y mayor a cero.");
            return;
        }

        if (!productInfo.soldByWeight && !Number.isInteger(numQuantity)) {
            setError("Este producto se vende por unidades. Ingrese un número entero.");
            return;
        }

        onConfirm(numQuantity, config);
        onClose();
    };

    const currentPrice = productInfo.price;
    const currentQuantity = parseFloat(quantity.replace(',', '.')) || 0;
    const totalAmount = currentPrice * currentQuantity;

    return (
        <Modal isOpen={isOpen} onClose={onClose} title={`Agregar: ${productInfo.name}`} wrapperClassName="z-[70]">
            <form id="quantity-form" onSubmit={handleSubmit} className="space-y-4">
                <Input
                    label={`Cantidad ${productInfo.soldByWeight ? '(Kg)' : '(Unidades)'}`}
                    type="text"
                    value={quantity}
                    readOnly
                    icon={Hash}
                    className={`text-center text-2xl font-bold cursor-default ${inicial ? 'bg-blue-100' : ''}`}
                />
                <Numpad value={quantity} onChange={cambiarCantidad} allowDecimal={productInfo.soldByWeight} />

                {error && <p className="text-red-600 text-sm text-center">{error}</p>}

                <div className="text-center bg-blue-50 p-4 rounded-lg border border-blue-200">
                    <p className="text-xl text-blue-800">Monto Total</p>
                    <p className="text-5xl font-bold text-blue-600">${Math.round(totalAmount).toLocaleString('es-CL')}</p>
                </div>

                <div className="flex w-full justify-end gap-3 pt-4">
                    <Button type="button" variant="secondary" onClick={onClose}>Cancelar</Button>
                    <Button type="submit">Agregar al Pedido</Button>
                </div>
            </form>
        </Modal>
    );
};

// credencialesAdmin: la autorización que pidió la vista antes de abrir la corrección.
interface CustomerOrderFormModalProps { isOpen: boolean; onClose: () => void; onOrderCreated: () => void; onOrderUpdated: () => void; orderToEdit?: CustomerOrder | null; credencialesAdmin?: CredencialesAdmin | null; }

export const CustomerOrderFormModal: React.FC<CustomerOrderFormModalProps> = ({ isOpen, onClose, onOrderCreated, onOrderUpdated, orderToEdit, credencialesAdmin }) => {
    const { showModal } = useAppContext();
    const { setSession } = useCashSession();
    const isEditMode = !!orderToEdit;

    const [step, setStep] = useState(1);
    const [customerName, setCustomerName] = useState('');
    const [customerPhone, setCustomerPhone] = useState('');
    const [deliveryDate, setDeliveryDate] = useState('');
    const [deliveryTime, setDeliveryTime] = useState('12:00');
    const [motiveSelect, setMotiveSelect] = useState('Cumpleaños');
    const [customMotive, setCustomMotive] = useState('');
    const motive = motiveSelect === 'Otro' ? customMotive : motiveSelect;
    const [notes, setNotes] = useState('');
    const [originalDownPayment] = useState(0);
    const [newDownPayment, setNewDownPayment] = useState('');
    const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
    const [isLoading, setIsLoading] = useState(true);

    const [categories, setCategories] = useState<Category[]>([]);
    const [rules, setRules] = useState<CompositionRule[]>([]);
    const [products, setProducts] = useState<Product[]>([]);

    const [currentView, setCurrentView] = useState<'selection' | 'elaborado' | 'otros'>('selection');
    const [isQuantityModalOpen, setIsQuantityModalOpen] = useState(false);
    const [productToAdd, setProductToAdd] = useState<any>(null);
    const [generalSearchTerm, setGeneralSearchTerm] = useState('');

    // Dynamic builder state
    const [selectedBaseCategory, setSelectedBaseCategory] = useState<string>('');
    const [selectedBaseProduct, setSelectedBaseProduct] = useState<string>('');
    const [selectedBaseVariant, setSelectedBaseVariant] = useState<string>('');
    // Store selections for rules: Record<ruleId, string[]>
    const [ruleSelections, setRuleSelections] = useState<Record<string, {productId: string, variantId?: string}[]>>({});

    const { items, addItem, removeItem, totalAmount, resetItems } = useOrderItems();

    const fetchMetadata = useCallback(async () => {
        if (!isOpen) return;
        setIsLoading(true);
        try {
            const [cats, compRules, prodsResponse] = await Promise.all([
                apiService.get<Category[]>('/categories'),
                apiService.get<CompositionRule[]>('/composition-rules'),
                // C4. Sólo el catálogo de pedidos (bases, sabores y lo con variantes,
                // ~40): las reglas de composición no usan otra cosa. Antes eran
                // los ~1.000 productos.
                apiService.get<{products: Product[]}>('/products?catalog_only=true')
            ]);
            setCategories(cats);
            setRules(compRules);
            setProducts(prodsResponse.products || []);
        } catch (error: any) {
            showModal('Error', 'No se pudo cargar la lista de productos para pedidos.', 'error');
        } finally {
            setIsLoading(false);
        }
    }, [isOpen, showModal]);
    
    useEffect(() => { fetchMetadata(); }, [fetchMetadata]);

    const totalAbono = useMemo(() => { const original = originalDownPayment || 0; const nuevo = parseFloat(newDownPayment) || 0; return original + nuevo; }, [originalDownPayment, newDownPayment]);
    const saldoPendiente = useMemo(() => { return totalAmount - totalAbono; }, [totalAmount, totalAbono]);

    const resetForm = useCallback(() => {
        const delDate = new Date(orderToEdit?.deliveryDate || Date.now() + 24 * 60 * 60 * 1000);
        setStep(1); setCustomerName(orderToEdit?.customerName || ''); setCustomerPhone(orderToEdit?.customerPhone || '');
        setDeliveryDate(delDate.toISOString().split('T')[0]); setDeliveryTime(delDate.toTimeString().split(' ')[0].substring(0, 5));
        
        if (orderToEdit?.motive) {
            const commonMotives = ['Cumpleaños', 'Matrimonio', 'Bautizo', 'Baby Shower', 'Aniversario', 'Graduación', 'Sin motivo especial'];
            if (commonMotives.includes(orderToEdit.motive)) {
                setMotiveSelect(orderToEdit.motive);
                setCustomMotive('');
            } else {
                setMotiveSelect('Otro');
                setCustomMotive(orderToEdit.motive);
            }
        } else {
            setMotiveSelect('Cumpleaños');
            setCustomMotive('');
        }
        
        setNotes(orderToEdit?.notes || '');
        setNewDownPayment(''); setCurrentView('selection');

        setSelectedBaseCategory('');
        setSelectedBaseProduct('');
        setSelectedBaseVariant('');
        setRuleSelections({});

        // Map existing items
        const initialItems: OrderItemWithMeta[] = (orderToEdit?.items || []).map((item: CustomerOrderItem) => {
            return {
                ...item,
                soldByWeight: item.description.includes("(Kg)"),
                config: (item as any).config || { itemType: 'otro' }
            };
        });
        resetItems(initialItems);

    }, [orderToEdit, resetItems]);
    useEffect(() => { if (isOpen) resetForm() }, [isOpen, resetForm]);

    const baseCategories = useMemo(() => categories.filter(c => (c.name === 'Torta Normal' || c.name === 'Torta Novios') && c.isActive), [categories]);
    
    // Available products for the selected base category
    const baseProducts = useMemo(() => {
        if (!selectedBaseCategory) return [];
        return products.filter(p => (p.categoryRef?.id === selectedBaseCategory || p.categoryRef?.name === selectedBaseCategory) && p.isActive);
    }, [selectedBaseCategory, products]);

    const selectedProductObj = useMemo(() => products.find(p => p.id === selectedBaseProduct), [selectedBaseProduct, products]);
    const selectedVariantObj = useMemo(() => selectedProductObj?.variants?.find(v => v.id === selectedBaseVariant), [selectedBaseVariant, selectedProductObj]);

    // Active rules for the selected base category
    const activeRules = useMemo(() => {
        if (!selectedBaseCategory) return [];
        return rules.filter(r => r.baseCategory?.id === selectedBaseCategory);
    }, [selectedBaseCategory, rules]);

    // Derived total price for the dynamic item
    const dynamicPrice = useMemo(() => {
        let price = 0;
        if (selectedVariantObj) {
            price += Number(selectedVariantObj.price || 0);
        } else if (selectedProductObj) {
            price += Number(selectedProductObj.sellingPrice || 0);
        }

        // Add prices from selected allowed items if any
        Object.values(ruleSelections).flat().forEach(sel => {
            const prod = products.find(p => p.id === sel.productId);
            if (prod) {
                if (sel.variantId) {
                    const variant = prod.variants?.find(v => v.id === sel.variantId);
                    if (variant) price += Number(variant.price || 0);
                } else {
                    price += Number(prod.sellingPrice || 0);
                }
            }
        });

        return price;
    }, [selectedProductObj, selectedVariantObj, ruleSelections, products]);


    const handleRuleSelectionChange = (ruleId: string, selection: {productId: string, variantId?: string}[]) => {
        setRuleSelections(prev => ({ ...prev, [ruleId]: selection }));
    };

    const validateDynamicSelection = (): boolean => {
        if (!selectedBaseProduct) {
            showModal('Atención', 'Debe seleccionar un producto base.', 'info');
            return false;
        }
        if (selectedProductObj?.variants && selectedProductObj.variants.length > 0 && !selectedBaseVariant) {
            showModal('Atención', 'Debe seleccionar una variante del producto base.', 'info');
            return false;
        }

        for (const rule of activeRules) {
            const selections = ruleSelections[rule.id] || [];
            if (rule.minItems > 0 && selections.length < rule.minItems) {
                showModal('Atención', `Debe seleccionar al menos ${rule.minItems} ${rule.allowedCategory?.name}`, 'info');
                return false;
            }
            if (rule.maxItems > 0 && selections.length > rule.maxItems) {
                showModal('Atención', `Puede seleccionar máximo ${rule.maxItems} ${rule.allowedCategory?.name}`, 'info');
                return false;
            }
        }
        return true;
    };

    const handleAddOrUpdateDynamic = () => {
        if (!validateDynamicSelection()) return;

        const baseCategoryObj = categories.find(c => c.id === selectedBaseCategory);
        
        let baseDescription = `${baseCategoryObj?.name || 'Producto'} - ${selectedProductObj?.name}`;
        if (selectedVariantObj) {
            baseDescription += ` (${selectedVariantObj.variantName})`;
        }

        const groupId = crypto.randomUUID();
        
        // Add the base item
        const baseItem: OrderItemWithMeta = {
            description: baseDescription,
            quantity: 1,
            unitPrice: selectedVariantObj ? Number(selectedVariantObj.price) : Number(selectedProductObj!.sellingPrice),
            soldByWeight: selectedProductObj!.soldByWeight,
            group_id: groupId,
            product_variant_id: selectedVariantObj?.id,
            role: 'base',
            product_name_snapshot: selectedProductObj!.name,
            variant_name_snapshot: selectedVariantObj?.variantName,
            category_behavior_snapshot: 'base',
            config: { itemType: 'dynamic_base', categoryId: selectedBaseCategory }
        };

        const newItemsToAdd: OrderItemWithMeta[] = [baseItem];

        // Add the child items
        for (const rule of activeRules) {
            const selections = ruleSelections[rule.id] || [];
            for (const sel of selections) {
                const prod = products.find(p => p.id === sel.productId);
                if (prod) {
                    const variant = prod.variants?.find(v => v.id === sel.variantId);
                    const price = variant ? Number(variant.price) : Number(prod.sellingPrice);
                    let childDesc = `+ ${prod.name}`;
                    if (variant) childDesc += ` (${variant.variantName})`;

                    newItemsToAdd.push({
                        description: childDesc,
                        quantity: 1,
                        unitPrice: price,
                        soldByWeight: prod.soldByWeight,
                        group_id: groupId,
                        product_variant_id: variant?.id,
                        role: 'ingredient',
                        product_name_snapshot: prod.name,
                        variant_name_snapshot: variant?.variantName,
                        category_behavior_snapshot: prod.categoryRef?.behavior || 'ingredient',
                        config: { itemType: 'dynamic_ingredient', ruleId: rule.id }
                    });
                }
            }
        }

        // In edit mode (for order form, currently we just append, full editing of groups is complex)
        // Since editing groups is complex, we just add for now.
        newItemsToAdd.forEach(item => addItem(item));
        setCurrentView('selection');
    };

    const handleOpenQuantityModal = (product: Product, type: 'normal' | 'cocktail' = 'normal') => { 
        // For simple standalone items
        const price = type === 'cocktail' ? 0 : Number(product.sellingPrice); // Assuming no cocktail in new model unless it's a variant
        if (price <= 0 && product.variants?.length === 0) { 
            showModal('Precio no definido', `'${product.name}' no tiene un precio válido.`, 'error'); 
            return; 
        } 
        setProductToAdd({ product, type }); 
        setIsQuantityModalOpen(true); 
    };

    const handleAddQuantifiedItem = (quantity: number, config: OrderItemConfig) => { 
        if (!productToAdd) return; 
        const { product } = productToAdd; 
        const price = Number(product.sellingPrice) || 0; 
        const description = product.name; 
        
        addItem({ 
            description, 
            quantity, 
            unitPrice: price, 
            soldByWeight: product.soldByWeight, 
            role: 'standalone',
            product_name_snapshot: product.name,
            category_behavior_snapshot: product.categoryRef?.behavior || 'standalone',
            config 
        }); 
        setProductToAdd(null); 
    };

    const executeSaveOrder = async (downPaymentMethod?: 'efectivo' | 'tarjeta' | 'transferencia') => {
        if (!customerName || !deliveryDate || items.length === 0) { showModal("Datos Incompletos", "Nombre, fecha y al menos un producto son requeridos.", "error"); return Promise.reject(new Error("Datos incompletos")); }
        const newDownPaymentAmount = parseFloat(newDownPayment) || 0;
        const combinedDeliveryDateTime = new Date(`${deliveryDate}T${deliveryTime || '00:00:00'}`);
        
        // Ensure backend expects items with snake_case since that's what API likely maps, OR we send as is and backend handles it.
        const itemsPayload = items.map(i => ({
            description: i.description,
            quantity: i.quantity,
            unit_price: i.unitPrice,
            group_id: i.group_id,
            product_variant_id: i.product_variant_id,
            role: i.role,
            product_name_snapshot: i.product_name_snapshot,
            variant_name_snapshot: i.variant_name_snapshot,
            category_behavior_snapshot: i.category_behavior_snapshot
        }));

        const payload = { customer_name: customerName, customer_phone: customerPhone, delivery_date: combinedDeliveryDateTime.toISOString(), down_payment: totalAbono, down_payment_method: downPaymentMethod, newDownPaymentAmount: newDownPaymentAmount, notes, motive, items: itemsPayload };
        try {
            const response = isEditMode
                ? await apiService.put(`/customer-orders/${orderToEdit.id}`, { ...payload, ...(credencialesAdmin ?? {}) })
                : await apiService.post('/customer-orders', payload);
            if (response && typeof response === 'object' && 'updatedSession' in response && response.updatedSession && setSession) {
                setSession(response.updatedSession as any);
            }
            // El servidor devuelve el pedido tal cual (customerOrder.controller):
            // se buscaba en `savedOrder`, que nunca venía, y el ticket de
            // producción de lo tomado en la caja no salía nunca.
            const guardado = response && typeof response === 'object'
                ? ((response as any).savedOrder ?? ((response as any).id ? response : null)) : null;
            if (guardado) {
                const orderForTicket = { ...(guardado as any), items: payload.items };
                apiService.post('/print/production-ticket', { order: orderForTicket }).catch(() => showModal('Aviso', 'Pedido guardado, pero no se pudo imprimir ticket.', 'info'));
            }
            return Promise.resolve();
        } catch (error: any) { showModal('Error', `No se pudo guardar: ${error.message}`, 'error'); return Promise.reject(error); }
    };

    const handleSaveInitiation = () => {
        const newDownPaymentAmount = parseFloat(newDownPayment) || 0;
        if (newDownPaymentAmount > 0) {
            setIsPaymentModalOpen(true);
        } else {
            executeSaveOrder().then(() => {
                showModal('Éxito', `Pedido ${isEditMode ? 'actualizado' : 'creado'}.`, 'success');
                isEditMode ? onOrderUpdated() : onOrderCreated();
                onClose();
            });
        }
    };

    const handleProcessAbonoPayment = async (paymentMethod: any) => {
        try {
            await executeSaveOrder(paymentMethod);
            if (paymentMethod !== 'efectivo') {
                setIsPaymentModalOpen(false);
                showModal('Éxito', `Pedido ${isEditMode ? 'actualizado' : 'creado'} y abono registrado.`, 'success');
                isEditMode ? onOrderUpdated() : onOrderCreated();
                onClose();
            }
        } catch (error) {
            setIsPaymentModalOpen(false);
        }
    };

    const handlePaymentModalClose = () => {
        setIsPaymentModalOpen(false);
        showModal('Éxito', `Pedido ${isEditMode ? 'actualizado' : 'creado'} y abono registrado.`, 'success');
        isEditMode ? onOrderUpdated() : onOrderCreated();
        onClose();
    };

    const handleRemoveItem = (index: number) => {
        const itemToRemove = items[index];
        if (itemToRemove.group_id) {
            // Remove all items with the same group_id
            const indicesToRemove = items.map((it, i) => it.group_id === itemToRemove.group_id ? i : -1).filter(i => i !== -1).reverse();
            indicesToRemove.forEach(i => removeItem(i));
        } else {
            removeItem(index);
        }
    };

    const renderStep1 = () => {
        if (isLoading) return <p className="text-center">Cargando...</p>;

        const renderDynamicBuilder = () => {
            return (
                <div>
                    <Button variant="secondary" size="sm" onClick={() => { setCurrentView('selection'); }} className="mb-4">
                        <Icon icon={ArrowLeft} /> Volver
                    </Button>
                    <div className="p-4 bg-gray-50 rounded-lg border space-y-4">
                        <Select label="1. Categoría Base" value={selectedBaseCategory} onChange={e => {
                            setSelectedBaseCategory(e.target.value);
                            setSelectedBaseProduct('');
                            setSelectedBaseVariant('');
                            setRuleSelections({});
                        }}>
                            <option value="">-- Seleccionar --</option>
                            {baseCategories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                        </Select>

                        {selectedBaseCategory && (
                            <div className="md:col-span-2">
                                <Select label="2. Producto" value={selectedBaseProduct} onChange={e => {
                                    setSelectedBaseProduct(e.target.value);
                                    setSelectedBaseVariant('');
                                }}>
                                    <option value="">-- Seleccionar --</option>
                                    {baseProducts.map(p => (
                                        <option key={p.id} value={p.id}>{p.name} {(!p.variants || p.variants.length === 0) ? `($${Math.round(Number(p.sellingPrice)).toLocaleString('es-CL')})` : ''}</option>
                                    ))}
                                </Select>
                            </div>
                        )}

                        {selectedProductObj && selectedProductObj.variants && selectedProductObj.variants.length > 0 && (
                            <div className="md:col-span-2">
                                <Select label="3. Variante / Tamaño / Forma" value={selectedBaseVariant} onChange={e => setSelectedBaseVariant(e.target.value)}>
                                    <option value="">-- Seleccionar --</option>
                                    {selectedProductObj.variants.filter(v => v.isActive).map(v => (
                                        <option key={v.id} value={v.id}>{v.variantName} ($${Math.round(Number(v.price)).toLocaleString('es-CL')})</option>
                                    ))}
                                </Select>
                            </div>
                        )}

                        {activeRules.map((rule, idx) => {
                            const allowedProducts = products.filter(p => p.categoryRef?.id === rule.allowedCategory?.id && p.isActive);
                            if (allowedProducts.length === 0) return null;

                            return (
                                <div key={rule.id} className="p-3 bg-white rounded-md border space-y-2">
                                    <label className="block text-sm font-medium text-gray-700">
                                        {idx + 4}. {rule.allowedCategory?.name} {rule.minItems > 0 ? `(Obligatorio: ${rule.minItems})` : '(Opcional)'}
                                    </label>
                                    
                                    {/* Simplification for UI: just show a list of selects or checkboxes based on maxItems. For simplicity, we just render selects */}
                                    {Array.from({ length: Math.max(rule.minItems, ruleSelections[rule.id]?.length || 0, 1) }).map((_, i) => (
                                        <div key={i} className="flex gap-2">
                                            <Select 
                                                value={ruleSelections[rule.id]?.[i]?.productId ? JSON.stringify(ruleSelections[rule.id][i]) : ''}
                                                onChange={e => {
                                                    const val = e.target.value;
                                                    const newSelections = [...(ruleSelections[rule.id] || [])];
                                                    if (val) {
                                                        newSelections[i] = JSON.parse(val);
                                                    } else {
                                                        newSelections.splice(i, 1);
                                                    }
                                                    handleRuleSelectionChange(rule.id, newSelections);
                                                }}
                                            >
                                                <option value="">-- Ninguno --</option>
                                                {allowedProducts.map(p => {
                                                    if (p.variants && p.variants.length > 0) {
                                                        return p.variants.filter(v=>v.isActive).map(v => (
                                                            <option key={`${p.id}-${v.id}`} value={JSON.stringify({productId: p.id, variantId: v.id})}>
                                                                {p.name} - {v.variantName} {Number(v.price) > 0 ? `(+$${Math.round(Number(v.price)).toLocaleString('es-CL')})` : ''}
                                                            </option>
                                                        ));
                                                    }
                                                    return (
                                                        <option key={p.id} value={JSON.stringify({productId: p.id})}>
                                                            {p.name} {Number(p.sellingPrice) > 0 ? `(+$${Math.round(Number(p.sellingPrice)).toLocaleString('es-CL')})` : ''}
                                                        </option>
                                                    );
                                                })}
                                            </Select>
                                        </div>
                                    ))}
                                    {rule.maxItems > (ruleSelections[rule.id]?.length || 0) && (
                                        <Button 
                                            variant="ghost" size="sm" 
                                            onClick={() => {
                                                const current = ruleSelections[rule.id] || [];
                                                handleRuleSelectionChange(rule.id, [...current, {productId: ''}]);
                                            }}
                                        >
                                            <Icon icon={PlusCircle} className="w-4 h-4 mr-1"/> Agregar {rule.allowedCategory?.name}
                                        </Button>
                                    )}
                                </div>
                            );
                        })}

                        <div className="text-center bg-blue-50 p-3 mt-2 rounded-lg border border-blue-200">
                            <p className="text-lg text-blue-800">Subtotal del Grupo</p>
                            <p className="text-4xl font-bold text-blue-600">${Math.round(dynamicPrice).toLocaleString('es-CL')}</p>
                        </div>
                        <Button onClick={handleAddOrUpdateDynamic} className="w-full mt-3">
                            <Icon icon={PlusCircle} /> Agregar al Pedido
                        </Button>
                    </div>
                </div>
            );
        };

        const renderOtrosBuilder = () => {
            const ORDER_DIRECT_CATEGORIES = ['Empanadas', 'Churrascos Pizzas', 'Dulces', 'Salados'];
            const generalOrderCategories = categories.filter(c => c.isActive && ORDER_DIRECT_CATEGORIES.includes(c.name));
            return (
                <div>
                    <div className="flex justify-between items-center mb-4">
                        <Button variant="secondary" size="sm" onClick={() => setCurrentView('selection')}><Icon icon={ArrowLeft} /> Volver</Button>
                        <Input
                            placeholder="Buscar producto a pedido..."
                            value={generalSearchTerm}
                            onChange={e => setGeneralSearchTerm(e.target.value)}
                            className="w-64 text-sm"
                        />
                    </div>
                    <div className="space-y-4">
                        {generalOrderCategories.map(cat => {
                            let catProducts = products.filter(p => (p.categoryRef?.id === cat.id || p.category === cat.name || p.categoryRef?.name === cat.name) && p.isActive);
                            if (generalSearchTerm.trim()) {
                                const term = generalSearchTerm.toLowerCase();
                                catProducts = catProducts.filter(p => p.name.toLowerCase().includes(term));
                            }
                            if (catProducts.length === 0) return null;
                            return (
                                <div key={cat.id} className="p-3 bg-gray-50 rounded-lg border">
                                    <h5 className="font-bold text-gray-800 mb-2 border-b pb-1 text-base">{cat.name}</h5>
                                    {catProducts.map(p => {
                                        const variants = p.variants?.filter(v => v.isActive) || [];
                                        if (variants.length > 0) {
                                            return (
                                                <div key={p.id} className="py-2 border-b last:border-b-0">
                                                    <p className="font-semibold text-gray-700 text-sm mb-1">{p.name}</p>
                                                    <div className="pl-3 space-y-1">
                                                        {variants.map(v => (
                                                            <div key={v.id} className="flex justify-between items-center text-xs py-1">
                                                                <span>• {v.variantName}</span>
                                                                <Button variant="ghost" size="sm" onClick={() => handleOpenQuantityModal({ ...p, name: `${p.name} (${v.variantName})`, sellingPrice: v.price } as any)}>
                                                                    Agregar (${Math.round(Number(v.price)).toLocaleString('es-CL')})
                                                                </Button>
                                                            </div>
                                                        ))}
                                                    </div>
                                                </div>
                                            );
                                        }

                                        return (
                                            <div key={p.id} className="flex justify-between items-center text-sm py-1.5 border-b last:border-b-0">
                                                <div>
                                                    <p className="font-medium text-gray-800">{p.name}</p>
                                                </div>
                                                <div className="flex items-center gap-2">
                                                    <Button variant="ghost" size="sm" onClick={() => handleOpenQuantityModal(p)}>
                                                        Agregar (${Math.round(Number(p.sellingPrice)).toLocaleString('es-CL')})
                                                    </Button>
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            );
                        })}
                    </div>
                </div>
            );
        };

        const renderSelection = () => (
            <div className="text-center space-y-4 p-6">
                <h4 className="text-xl font-bold text-gray-800">¿Qué tipo de producto deseas agregar al pedido?</h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 max-w-lg mx-auto pt-2">
                    <button
                        type="button"
                        onClick={() => setCurrentView('elaborado')}
                        className="bg-pink-600 hover:bg-pink-700 text-white rounded-2xl p-6 flex flex-col items-center justify-center gap-3 shadow-md transition-transform hover:scale-105 active:scale-95 cursor-pointer text-center"
                    >
                        <Icon icon={Cake} className="w-10 h-10" />
                        <span className="text-lg font-bold">Tortas Personalizadas</span>
                        <span className="text-xs text-pink-100 font-normal">Tortas Normales y Novios con armado de rellenos/cremas</span>
                    </button>
                    <button
                        type="button"
                        onClick={() => setCurrentView('otros')}
                        className="bg-amber-600 hover:bg-amber-700 text-white rounded-2xl p-6 flex flex-col items-center justify-center gap-3 shadow-md transition-transform hover:scale-105 active:scale-95 cursor-pointer text-center"
                    >
                        <Icon icon={Croissant} className="w-10 h-10" />
                        <span className="text-lg font-bold">Productos a Pedido</span>
                        <span className="text-xs text-amber-100 font-normal">Empanadas, Churrascos, Pizzas, Dulces y Salados</span>
                    </button>
                </div>
            </div>
        );

        return (
            <div className="grid grid-cols-1 lg:grid-cols-5 gap-6 max-h-[70vh]">
                <div className="lg:col-span-3 overflow-y-auto pr-2 pb-4">
                    {currentView === 'selection' && renderSelection()}
                    {currentView === 'elaborado' && renderDynamicBuilder()}
                    {currentView === 'otros' && renderOtrosBuilder()}
                </div>
                <div className="lg:col-span-2 bg-blue-50 p-4 rounded-lg flex flex-col">
                    <h4 className="font-semibold text-lg mb-2 text-blue-800">Resumen del Pedido</h4>
                    <div className="flex-grow overflow-y-auto">
                        {items.length === 0 ? <p className="text-sm text-center text-gray-500 pt-8">Agregue productos...</p> : 
                        <ul className="space-y-1">
                            {items.map((item, i) => (
                                <li key={i} className={`flex justify-between items-center bg-white p-2 rounded shadow-sm ${item.role === 'ingredient' ? 'ml-4 border-l-2 border-blue-200' : ''}`}>
                                    <span className="text-sm w-4/5">{item.description} ({item.quantity}{item.soldByWeight ? ' kg' : 'x'})</span>
                                    <div className="flex items-center">
                                        <span className="text-sm font-semibold">${(Math.round(item.unitPrice * item.quantity)).toLocaleString('es-CL')}</span>
                                        {/* Edit is complex for groups, so just allow remove */}
                                        <Button variant="ghost" size="sm" className="p-0 ml-1" onClick={() => handleRemoveItem(i)}>
                                            <Icon icon={Trash2} className="w-4 h-4 text-red-500" />
                                        </Button>
                                    </div>
                                </li>
                            ))}
                        </ul>}
                    </div>
                    <div className="border-t mt-2 pt-2 text-right">
                        <span className="font-bold text-xl text-blue-900">Total: ${Math.round(totalAmount).toLocaleString('es-CL')}</span>
                    </div>
                </div>
            </div>
        );
    };

    const renderStep2 = () => {
        return (
            <div>
                <h4 className="font-bold text-lg mb-4">Paso 2: Datos del Cliente y Entrega</h4>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-4">
                    <div className="md:col-span-2">
                        <Input label="Nombre Cliente" value={customerName} onChange={e => setCustomerName(e.target.value)} required autoFocus />
                    </div>
                    <Input label="Teléfono (Opcional)" value={customerPhone} onChange={e => setCustomerPhone(e.target.value)} />
                    <Input
                        label={isEditMode ? "Agregar Nuevo Abono (Opcional)" : "Abono (Opcional)"}
                        type="text"
                        inputMode="numeric"
                        value={formatThousands(newDownPayment)}
                        onChange={e => {
                            const raw = e.target.value;
                            const num = parseThousands(raw);
                            setNewDownPayment(num > 0 ? num.toString() : (raw === '' ? '' : newDownPayment));
                        }}
                        placeholder="0"
                        className="text-xl font-extrabold text-blue-950"
                    />
                    <Input label="Fecha Entrega" type="date" value={deliveryDate} onChange={e => setDeliveryDate(e.target.value)} required />
                    <Input label="Hora Entrega" type="time" value={deliveryTime} onChange={e => setDeliveryTime(e.target.value)} />
                    <div className="md:col-span-2 space-y-2">
                        <Select label="Motivo del Pedido" value={motiveSelect} onChange={e => setMotiveSelect(e.target.value)}>
                            <option value="Cumpleaños">Cumpleaños</option>
                            <option value="Matrimonio">Matrimonio</option>
                            <option value="Bautizo">Bautizo</option>
                            <option value="Baby Shower">Baby Shower</option>
                            <option value="Aniversario">Aniversario</option>
                            <option value="Graduación">Graduación</option>
                            <option value="Sin motivo especial">Sin motivo especial</option>
                            <option value="Otro">Otro (Especificar)</option>
                        </Select>
                        {motiveSelect === 'Otro' && (
                            <Input label="Escriba el Motivo" value={customMotive} onChange={e => setCustomMotive(e.target.value)} placeholder="Ej: Aniversario de empresa" required />
                        )}
                    </div>
                    <div className="md:col-span-2">
                        <Input label="Sabores y Notas Adicionales" value={notes} onChange={e => setNotes(e.target.value)} />
                    </div>
                    <div className="md:col-span-2 bg-gray-50 p-4 rounded-lg mt-4">
                        <h5 className="font-semibold mb-2">Resumen Final del Pedido</h5>
                        <ul className="space-y-1 max-h-40 overflow-y-auto mb-2">
                            {items.map((item, i) => (
                                <li key={i} className={`flex justify-between text-sm ${item.role === 'ingredient' ? 'ml-4 text-gray-600' : ''}`}>
                                    <span>{item.description} ({item.quantity}{item.soldByWeight ? ' kg' : 'x'})</span>
                                    <span className="font-medium">${Math.round(item.unitPrice * item.quantity).toLocaleString('es-CL')}</span>
                                </li>
                            ))}
                        </ul>
                        <div className="border-t mt-2 pt-2 text-right space-y-1">
                            <p>Total Pedido: <span className="font-semibold">${Math.round(totalAmount).toLocaleString('es-CL')}</span></p>
                            <p>Abono Total: <span className="font-semibold text-green-600">-${Math.round(totalAbono).toLocaleString('es-CL')}</span></p>
                            <p className="font-bold text-xl">Saldo Pendiente: <span className="text-blue-600">${Math.round(saldoPendiente).toLocaleString('es-CL')}</span></p>
                        </div>
                    </div>
                </div>
            </div>
        );
    };

    return (
        <>
            <PaymentMethodModal isOpen={isPaymentModalOpen} onClose={handlePaymentModalClose} totalAmount={Math.round(parseFloat(newDownPayment) || 0)} cart={[]} onProcessSale={handleProcessAbonoPayment} isOrderPayment={true} wrapperClassName="z-[60]" />
            <QuantityInputModal isOpen={isQuantityModalOpen} onClose={() => setIsQuantityModalOpen(false)} productInfo={productToAdd ? { name: productToAdd.product.name, price: (productToAdd.type === 'cocktail' ? productToAdd.product.priceCocktail : Number(productToAdd.product.sellingPrice)) || 0, soldByWeight: productToAdd.product.soldByWeight } : null} onConfirm={(qty, cfg) => handleAddQuantifiedItem(qty, { ...cfg, productId: productToAdd?.product.id, priceType: productToAdd?.type })} config={{ itemType: 'otro' }} />
            <Modal isOpen={isOpen} onClose={onClose} title={isEditMode ? 'Editar Pedido de Cliente' : 'Crear Pedido de Cliente'} size="5xl"
                footer={
                    step === 1 ? (
                        <div className="w-full flex justify-end gap-3"><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button onClick={() => setStep(2)} disabled={items.length === 0}>Siguiente <Icon icon={ChevronRight} /></Button></div>
                    ) : (
                        <div className="w-full flex justify-between"><Button variant="secondary" onClick={() => setStep(1)}><Icon icon={ArrowLeft} /> Volver</Button><div className="flex gap-3"><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button onClick={handleSaveInitiation}>{isEditMode ? 'Guardar Cambios' : 'Guardar Pedido'}</Button></div></div>
                    )
                }>
                {step === 1 ? renderStep1() : renderStep2()}
            </Modal>
        </>
    );
};