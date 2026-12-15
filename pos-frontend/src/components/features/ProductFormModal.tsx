import React, { useState, useEffect, useRef } from 'react';
import {
    Trash2, Plus, Check,
    ShoppingBasket, Scale, Calendar
} from 'lucide-react';
import type { Product, Supplier } from '../../types/definitions';
import { useAppContext } from '../../contexts/AppContext';
import { useAuth } from '../../contexts/AuthContext';
import { apiService } from '../../services/apiService';
import { Modal } from '../ui/Modal';
import { Input } from '../ui/Input';
import { Select } from '../ui/Select';
import { Button } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { formatThousands, parseThousands } from '../../utils/numberFormatters';

interface ProductFormModalProps {
    isOpen: boolean;
    onClose: () => void;
    product: Product | null;
    suppliers: Supplier[];
    onSave: () => void;
    mode?: 'inventory' | 'order_catalog';
    // Un producto nuevo que ya se vendió con su código (avisos de la caja):
    // llega con el código, el nombre y el precio con que se cobró.
    inicial?: { code?: string; name?: string; sellingPrice?: number } | null;
}

const initialFormState = {
    name: '',
    code: '',
    category: '',
    costPrice: '',
    sellingPrice: '',
    stock: '',
    supplierId: '',
    expiryDate: '',
    soldByWeight: false,
};

export const ProductFormModal: React.FC<ProductFormModalProps> = ({ isOpen, onClose, product, suppliers, onSave, mode = 'inventory', inicial = null }) => {
    const { showModal } = useAppContext();
    const { canManageInventory } = useAuth();

    // Form States
    const [form, setForm] = useState(initialFormState);
    const [hasExpiration, setHasExpiration] = useState(false);
    const [categories, setCategories] = useState<any[]>([]);
    const [priceMode, setPriceMode] = useState<'selling' | 'cost'>('selling');

    // Variants States (only for order_catalog mode)
    const [variants, setVariants] = useState<Array<{
        id?: number,
        variantName: string,
        price: string,
        costPrice: string,
        isActive: boolean
    }>>([]);

    useEffect(() => {
        const loadCategories = async () => {
            try {
                const data = await apiService.get<any[]>('/categories');
                const activeCats = data.filter((c: any) => c.isActive);
                if (mode === 'inventory') {
                    setCategories(activeCats.filter((c: any) => c.behavior === 'standalone' || !c.behavior));
                } else {
                    setCategories(activeCats);
                }
            } catch (err) {
                console.error('Error loading categories:', err);
            }
        };
        if (isOpen) {
            loadCategories();
        }
    }, [isOpen, mode]);

    useEffect(() => {
        if (isOpen) {
            if (product) {
                setForm({
                    name: product.name || '',
                    code: product.code || '',
                    category: product.categoryRef?.id || product.category || '',
                    costPrice: (product.costPrice || 0).toString(),
                    sellingPrice: (product.sellingPrice || 0).toString(),
                    stock: (product.stock || 0).toString(),
                    supplierId: product.supplierId || '',
                    expiryDate: product.expiryDate ? product.expiryDate.split('T')[0] : '',
                    soldByWeight: product.soldByWeight || false,
                });
                setHasExpiration(!!product.expiryDate);
                setPriceMode('selling');

                if (mode === 'order_catalog') {
                    apiService.get<any>(`/product-variants/product/${product.id}`)
                        .then((vars) => {
                            if (vars && vars.length > 0) {
                                setVariants(vars.map((v: any) => ({
                                    id: v.id,
                                    variantName: v.variantName,
                                    price: v.price.toString(),
                                    costPrice: (v.costPrice || 0).toString(),
                                    isActive: v.isActive
                                })));
                            }
                        })
                        .catch(console.error);
                }
            } else {
                setForm({
                    ...initialFormState,
                    code: inicial?.code ?? '',
                    name: inicial?.name ?? '',
                    sellingPrice: inicial?.sellingPrice ? String(inicial.sellingPrice) : '',
                });
                setHasExpiration(false);
                setVariants([]);
                setPriceMode('selling');
            }
        }
    }, [product, isOpen, mode, inicial]);

    const handleInputChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
        const { name, value, type } = e.target;
        const isCheckbox = type === 'checkbox';
        setForm(prev => ({
            ...prev,
            [name]: isCheckbox ? (e.target as HTMLInputElement).checked : value
        }));
    };

    // G7. Al crear un producto (o completar uno pendiente) con su código de
    // barras, la caja trae nombre, marca y tamaño de Open Food Facts. Si el
    // nombre está vacío lo rellena; si no, lo ofrece. La cajera lo confirma o
    // corrige; el precio sigue siendo el de la caja. Sin respuesta, nada cambia.
    const [sugerido, setSugerido] = useState<{ nombre: string; fuente: string; rellenado: boolean } | null>(null);
    const completando = !product || (product as any).pendiente === true;
    const nombreActual = useRef(form.name);
    nombreActual.current = form.name;
    useEffect(() => {
        setSugerido(null);
        const codigo = form.code.trim();
        if (!isOpen || !completando || !/^(\d{8}|\d{12,14})$/.test(codigo)) return;
        let vigente = true;
        const t = setTimeout(async () => {
            try {
                const d = await apiService.get<{ encontrado: boolean; nombre?: string; marca?: string; cantidad?: string; fuente?: string }>(
                    `/products/datos-por-codigo/${codigo}`);
                if (!vigente || !d.encontrado || !d.nombre) return;
                const conMarca = d.marca && !d.nombre.toLowerCase().includes(d.marca.toLowerCase()) ? `${d.nombre} ${d.marca}` : d.nombre;
                const nombre = d.cantidad ? `${conMarca} ${d.cantidad}` : conMarca;
                const rellenar = !nombreActual.current.trim();
                if (rellenar) setForm(prev => ({ ...prev, name: nombre }));
                setSugerido({ nombre, fuente: d.fuente || 'Open Food Facts', rellenado: rellenar });
            } catch {
                // sin datos de afuera, el alta sigue como siempre
            }
        }, 400);
        return () => { vigente = false; clearTimeout(t); };
    }, [form.code, isOpen, completando]);

    // El cálculo lo hace el backend. Antes esta pantalla replicaba la fórmula
    // con su propio 1.40/1.50/1.19 y había que mantener dos fuentes de verdad
    // sincronizadas a mano.
    // Referencia en pantalla, nunca se envía al guardar.
    const [costEstimate, setCostEstimate] = useState<number | null>(null);
    const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const pedirCalculo = (payload: { costPrice?: string; sellingPrice?: string }) => {
        if (debounceRef.current) clearTimeout(debounceRef.current);
        debounceRef.current = setTimeout(async () => {
            try {
                const r = await apiService.post<{ sellingPrice: number | null; costEstimate: number | null }>(
                    '/products/calculate-price',
                    { ...payload, categoryId: form.category }
                );
                if (payload.costPrice !== undefined && r.sellingPrice !== null) {
                    setForm(prev => ({ ...prev, sellingPrice: String(r.sellingPrice) }));
                }
                if (payload.sellingPrice !== undefined) {
                    setCostEstimate(r.costEstimate);
                }
            } catch {
                // Si el backend no responde, el usuario igual puede escribir
                // ambos valores a mano: no se inventa nada acá.
            }
        }, 250);
    };

    const handleSellingPriceChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const rawVal = e.target.value;
        const priceNum = parseThousands(rawVal);

        setForm(prev => ({
            ...prev,
            sellingPrice: priceNum > 0 ? priceNum.toString() : (rawVal === '' ? '' : prev.sellingPrice),
        }));

        // OJO: el costo estimado NO entra en form.costPrice. Antes sí, y por eso
        // se guardaba como si fuera un costo real: es el origen de que 689 de
        // 779 productos tengan hoy un costo que no vino de ninguna compra.
        if (priceNum > 0) pedirCalculo({ sellingPrice: String(priceNum) });
        else setCostEstimate(null);
    };

    const handleCostPriceChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const rawVal = e.target.value;
        const costNum = parseThousands(rawVal);

        setForm(prev => ({
            ...prev,
            costPrice: costNum > 0 ? costNum.toString() : (rawVal === '' ? '' : prev.costPrice),
        }));
        setCostEstimate(null);

        if (costNum > 0) pedirCalculo({ costPrice: String(costNum) });
    };

    const handleSubmitFinal = async () => {
        // form guarda el número ya normalizado ("1171.75"): parseThousands le
        // borraba el punto decimal y editar un producto con costo de factura lo
        // guardaba ×100 (producción tiene 45 con el costo 60 veces el precio).
        const costPrice = parseFloat(form.costPrice.toString()) || 0;
        const sellingPrice = parseFloat(form.sellingPrice.toString()) || 0;

        if (!form.name.trim() || !form.category) {
            showModal("Faltan Datos", "Por favor completa el nombre y la categoría del producto.", 'info');
            return;
        }

        // Check duplicate barcode if code is present
        if (form.code && form.code.trim() !== '') {
            try {
                const existingProduct = await apiService.get<Product>(`/products/code/${form.code.trim()}`);
                if (!product || existingProduct.id !== product.id) {
                    showModal(
                        "Código Duplicado",
                        `El código '${form.code}' ya pertenece al producto '${existingProduct.name}'.`,
                        'error'
                    );
                    return;
                }
            } catch (error) {
                // Code is available
            }
        }

        const productData: any = {
            ...form,
            category: form.category,
            stock: parseFloat(form.stock) || 0,
            supplierId: form.supplierId || null,
            expiryDate: hasExpiration ? form.expiryDate : null,
            costPrice: costPrice,
            sellingPrice: sellingPrice,
            soldByWeight: form.soldByWeight,
        };

        try {
            let productId = product?.id;
            if (product) {
                await apiService.put(`/products/${product.id}`, productData);
            } else {
                const res = await apiService.post<Product>('/products', productData);
                productId = res.id;
            }

            // Save variants only if order catalog mode
            if (mode === 'order_catalog' && productId && variants.length > 0) {
                for (const v of variants) {
                    const variantData = {
                        productId: productId,
                        variantName: v.variantName,
                        price: parseFloat(v.price) || 0,
                        costPrice: parseFloat(v.costPrice) || 0,
                        isActive: v.isActive
                    };
                    if (v.id) {
                        await apiService.put(`/product-variants/${v.id}`, variantData);
                    } else {
                        await apiService.post(`/product-variants`, variantData);
                    }
                }
            }

            showModal("Producto Guardado", `El producto "${form.name}" se guardó correctamente.`, 'success');
            onSave();
            onClose();
        } catch (error: any) {
            showModal("Error", `Problema al guardar: ${error.message}`, 'error');
        }
    };

    // Rendering Inventory Mode (Fast 1-screen form)
    if (mode === 'inventory') {
        return (
            <Modal
                isOpen={isOpen}
                onClose={onClose}
                title={product ? 'Editar Producto' : 'Nuevo Producto'}
                size="lg"
                footer={
                    <div className="w-full flex justify-between items-center pt-2">
                        <Button variant="secondary" onClick={onClose}>Cancelar</Button>
                        <Button
                            onClick={handleSubmitFinal}
                            className="bg-blue-600 hover:bg-blue-700 text-white font-bold px-6 py-2.5 rounded-xl text-base shadow-sm"
                            disabled={!canManageInventory}
                        >
                            <Icon icon={Check} className="w-5 h-5 mr-1" /> Guardar Producto
                        </Button>
                    </div>
                }
            >
                <form onSubmit={(e) => { e.preventDefault(); handleSubmitFinal(); }} className="space-y-4">
                    {/* 📌 SECCIÓN 1: DATOS BÁSICOS */}
                    <div className="bg-gray-50 p-4 rounded-xl border border-gray-200 space-y-3">
                        <h4 className="font-bold text-gray-800 text-xs flex items-center gap-2 border-b pb-2 uppercase tracking-wide">
                            <Icon icon={ShoppingBasket} className="text-blue-600 w-4 h-4" /> Datos del Producto
                        </h4>

                        <div>
                            <label className="block text-xs font-bold text-gray-700 mb-1">Nombre del Producto <span className="text-red-500">*</span></label>
                            <Input
                                name="name"
                                value={form.name}
                                onChange={handleInputChange}
                                placeholder="Ej: Pan Baguette, Coca Cola 1.5L..."
                                required
                                className="text-base font-semibold"
                            />
                            {sugerido && (sugerido.rellenado ? (
                                <p className="mt-1 text-xs text-gray-500">Nombre traído de {sugerido.fuente} por el código: revíselo antes de guardar.</p>
                            ) : sugerido.nombre !== form.name && (
                                <p className="mt-1 text-xs text-gray-600">
                                    {sugerido.fuente} dice «{sugerido.nombre}».{' '}
                                    <button type="button" className="font-semibold text-blue-600 hover:underline"
                                        onClick={() => setForm(prev => ({ ...prev, name: sugerido.nombre }))}>Usar este nombre</button>
                                </p>
                            ))}
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                                <label className="block text-xs font-bold text-gray-700 mb-1">Categoría <span className="text-red-500">*</span></label>
                                <Select name="category" value={form.category} onChange={handleInputChange} required className="text-sm font-medium">
                                    <option value="">-- Seleccionar Categoría --</option>
                                    {categories.map(cat => (
                                        <option key={cat.id} value={cat.id}>{cat.name}</option>
                                    ))}
                                </Select>
                            </div>

                            <div>
                                <label className="block text-xs font-bold text-gray-700 mb-1">Código de Barras <span className="text-gray-400 font-normal">(Opcional)</span></label>
                                <Input
                                    name="code"
                                    value={form.code}
                                    onChange={handleInputChange}
                                    placeholder="Escanea o escribe código..."
                                    className="text-sm font-mono"
                                />
                            </div>
                        </div>
                    </div>

                    {/* 💰 SECCIÓN 2: PRECIO Y STOCK */}
                    <div className="bg-blue-50/40 p-4 rounded-xl border border-blue-100 space-y-3">
                        <div className="flex justify-between items-center border-b border-blue-100 pb-2 flex-wrap gap-2">
                            <h4 className="font-bold text-gray-800 text-xs flex items-center gap-2 uppercase tracking-wide">
                                <Icon icon={Scale} className="text-blue-600 w-4 h-4" /> Precio y Stock
                            </h4>

                            <div className="flex bg-white rounded-lg p-1 border border-blue-200 shadow-sm gap-1">
                                <button
                                    type="button"
                                    onClick={() => setPriceMode('selling')}
                                    className={`px-3 py-1 text-xs rounded-md font-bold transition-all cursor-pointer ${
                                        priceMode === 'selling'
                                            ? 'bg-blue-600 text-white shadow-sm'
                                            : 'text-gray-600 hover:text-gray-900 hover:bg-gray-100'
                                    }`}
                                >
                                    Precio Venta
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setPriceMode('cost')}
                                    className={`px-3 py-1 text-xs rounded-md font-bold transition-all cursor-pointer ${
                                        priceMode === 'cost'
                                            ? 'bg-blue-600 text-white shadow-sm'
                                            : 'text-gray-600 hover:text-gray-900 hover:bg-gray-100'
                                    }`}
                                >
                                    Precio Costo
                                </button>
                            </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            {priceMode === 'selling' ? (
                                <div>
                                    <label className="block text-xs font-bold text-gray-800 mb-1">
                                        Precio de Venta ($) <span className="text-red-500">*</span>
                                    </label>
                                    <div className="relative">
                                        <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-blue-600 font-extrabold text-2xl">$</span>
                                        <input
                                            type="text"
                                            inputMode="numeric"
                                            name="sellingPrice"
                                            value={formatThousands(form.sellingPrice)}
                                            onChange={handleSellingPriceChange}
                                            required
                                            className="w-full pl-10 pr-3 py-2.5 text-2xl sm:text-3xl font-extrabold tracking-wide rounded-xl border-2 border-blue-300 focus:border-blue-600 focus:ring-2 focus:ring-blue-500 text-blue-950 bg-white shadow-sm"
                                            placeholder="0"
                                        />
                                    </div>
                                    {costEstimate !== null && costEstimate > 0 && (
                                        <p className="text-[11px] text-gray-500 mt-1 font-medium">
                                            Costo estimado: <strong className="text-gray-700">${Math.round(costEstimate).toLocaleString('es-CL')}</strong>
                                            <span className="text-gray-400"> · referencia, no se guarda</span>
                                        </p>
                                    )}
                                </div>
                            ) : (
                                <div>
                                    <label className="block text-xs font-bold text-gray-800 mb-1">
                                        Precio de Costo ($) <span className="text-red-500">*</span>
                                    </label>
                                    <div className="relative">
                                        <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-blue-600 font-extrabold text-2xl">$</span>
                                        <input
                                            type="text"
                                            inputMode="numeric"
                                            name="costPrice"
                                            value={formatThousands(form.costPrice)}
                                            onChange={handleCostPriceChange}
                                            required
                                            className="w-full pl-10 pr-3 py-2.5 text-2xl sm:text-3xl font-extrabold tracking-wide rounded-xl border-2 border-blue-300 focus:border-blue-600 focus:ring-2 focus:ring-blue-500 text-blue-950 bg-white shadow-sm"
                                            placeholder="0"
                                        />
                                    </div>
                                    {Number(form.sellingPrice) > 0 && (
                                        <p className="text-[11px] text-blue-700 mt-1 font-semibold">
                                            Precio Venta calculado: <strong className="text-blue-900">${Math.round(Number(form.sellingPrice)).toLocaleString('es-CL')}</strong>
                                        </p>
                                    )}
                                </div>
                            )}

                            <div>
                                <label className="block text-xs font-bold text-gray-800 mb-1">
                                    {form.soldByWeight ? "Stock Disponible (Kg)" : "Stock Disponible (Unidades)"} <span className="text-red-500">*</span>
                                </label>
                                <input
                                    type="text"
                                    inputMode="decimal"
                                    name="stock"
                                    value={form.soldByWeight ? form.stock : formatThousands(form.stock)}
                                    onChange={(e) => {
                                        const rawVal = e.target.value;
                                        if (form.soldByWeight) {
                                            setForm(prev => ({ ...prev, stock: rawVal }));
                                        } else {
                                            const num = parseThousands(rawVal);
                                            setForm(prev => ({ ...prev, stock: num > 0 ? num.toString() : (rawVal === '' ? '' : prev.stock) }));
                                        }
                                    }}
                                    required
                                    className="w-full px-3.5 py-2.5 text-2xl sm:text-3xl font-extrabold tracking-wide rounded-xl border-2 border-gray-300 focus:border-blue-600 focus:ring-2 focus:ring-blue-500 text-gray-900 bg-white shadow-sm"
                                    placeholder="0"
                                />
                            </div>
                        </div>

                        <div className="flex items-center gap-3 p-2.5 bg-white rounded-lg border border-gray-200">
                            <div className={`p-1.5 rounded-full shrink-0 ${form.soldByWeight ? 'bg-blue-100 text-blue-600' : 'bg-gray-100 text-gray-400'}`}>
                                <Scale className="w-4 h-4" />
                            </div>
                            <div className="flex-grow">
                                <div className="text-xs font-bold text-gray-800">¿Venta por Peso / Kilo?</div>
                                <div className="text-[10px] text-gray-500">Para productos a granel</div>
                            </div>
                            <input
                                type="checkbox"
                                name="soldByWeight"
                                checked={form.soldByWeight}
                                onChange={handleInputChange}
                                className="w-5 h-5 rounded border-gray-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                            />
                        </div>
                    </div>

                    {/* 📅 SECCIÓN 3: VENCIMIENTO Y PROVEEDOR */}
                    <div className="bg-gray-50 p-4 rounded-xl border border-gray-200 space-y-3">
                        <h4 className="font-bold text-gray-800 text-xs flex items-center gap-2 uppercase tracking-wide">
                            <Icon icon={Calendar} className="text-gray-500 w-4 h-4" /> Control de Vencimiento y Proveedor (Opcional)
                        </h4>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div className="flex flex-col gap-1.5 justify-center bg-white p-2.5 rounded-lg border border-gray-200">
                                <div className="flex justify-between items-center">
                                    <span className="text-xs font-semibold text-gray-700">¿Tiene fecha de vencimiento?</span>
                                    <input
                                        type="checkbox"
                                        checked={hasExpiration}
                                        onChange={e => setHasExpiration(e.target.checked)}
                                        className="w-5 h-5 rounded border-gray-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                                    />
                                </div>
                                {hasExpiration && (
                                    <input
                                        type="date"
                                        name="expiryDate"
                                        value={form.expiryDate}
                                        onChange={handleInputChange}
                                        className="w-full border rounded-md px-2.5 py-1 text-sm text-gray-800 font-medium mt-1"
                                    />
                                )}
                            </div>

                            <div>
                                <label className="block text-xs font-medium text-gray-700 mb-1">Proveedor Habitual</label>
                                <Select name="supplierId" value={form.supplierId} onChange={handleInputChange} className="text-sm">
                                    <option value="">-- Sin Proveedor --</option>
                                    {suppliers.map(s => (<option key={s.id} value={s.id}>{s.name}</option>))}
                                </Select>
                            </div>
                        </div>
                    </div>
                </form>
            </Modal>
        );
    }

    // Order Catalog Mode (supports variants)
    return (
        <Modal
            isOpen={isOpen}
            onClose={onClose}
            title={product ? 'Editar Producto de Pedidos' : 'Nuevo Producto de Pedidos'}
            size="lg"
            footer={
                <div className="w-full flex justify-between items-center">
                    <Button variant="secondary" onClick={onClose}>Cancelar</Button>
                    <Button onClick={handleSubmitFinal} className="bg-blue-600 hover:bg-blue-700 text-white font-bold">
                        <Icon icon={Check} /> Guardar Producto
                    </Button>
                </div>
            }
        >
            <div className="space-y-4">
                <Input label="Nombre del Producto" name="name" value={form.name} onChange={handleInputChange} required />
                <Select label="Categoría" name="category" value={form.category} onChange={handleInputChange} required>
                    <option value="">-- Seleccionar --</option>
                    {categories.map(cat => (<option key={cat.id} value={cat.id}>{cat.name}</option>))}
                </Select>

                {/* Variants Editor for Orders */}
                <div className="border p-4 rounded-xl space-y-3 bg-gray-50">
                    <div className="flex justify-between items-center">
                        <h4 className="font-bold text-sm text-gray-800">Variantes / Formatos (ej: 20 personas, Mediana)</h4>
                        <Button size="sm" onClick={() => setVariants([...variants, { variantName: '', price: '0', costPrice: '0', isActive: true }])}>
                            <Plus size={16} /> Agregar
                        </Button>
                    </div>

                    {variants.map((v, idx) => (
                        <div key={idx} className="flex gap-2 items-center bg-white p-2 rounded-lg border">
                            <Input
                                placeholder="Nombre variante"
                                value={v.variantName}
                                onChange={e => setVariants(prev => prev.map((item, i) => i === idx ? { ...item, variantName: e.target.value } : item))}
                                className="flex-grow text-xs"
                            />
                            <Input
                                type="number"
                                placeholder="Precio"
                                value={v.price}
                                onChange={e => setVariants(prev => prev.map((item, i) => i === idx ? { ...item, price: e.target.value } : item))}
                                className="w-28 text-xs font-bold"
                            />
                            <button onClick={() => setVariants(prev => prev.filter((_, i) => i !== idx))} className="text-red-500 p-1">
                                <Trash2 size={16} />
                            </button>
                        </div>
                    ))}
                </div>
            </div>
        </Modal>
    );
};