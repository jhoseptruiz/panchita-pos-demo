// src/views/InventoryView.tsx
import React, { useState, useEffect, useCallback } from 'react';
import { Search, Package, PlusCircle, Edit3, EyeOff, Eye, Settings } from 'lucide-react';
import { useAppContext } from '../contexts/AppContext';
import { useAuth } from '../contexts/AuthContext';
import { apiService } from '../services/apiService';
import type { Product, Category } from '../types/definitions';
import { Input } from '../components/ui/Input';
import { Select } from '../components/ui/Select';
import { Button } from '../components/ui/Button';
import { Icon } from '../components/ui/Icon';
import { ProductFormModal } from '../components/features/ProductFormModal';
import { CategoryManagerModal } from '../components/features/CategoryManagerModal';
import { ExpirationAlerts } from '../components/features/ExpirationAlerts';
import type { Supplier } from '../types/definitions';
import { useListaPorPartes, useDiferido } from '../hooks/useListaPorPartes';

// --- Colores para badges de behavior ---
const BEHAVIOR_COLORS: Record<string, { color: string; bg: string; label: string }> = {
    base:        { color: '#d97706', bg: '#fffbeb', label: 'Base' },
    ingredient:  { color: '#0891b2', bg: '#ecfeff', label: 'Ingrediente' },
    standalone:  { color: '#6366f1', bg: '#eef2ff', label: 'Independiente' },
};

// --- Componente ProductCard ---
interface ProductCardProps {
    product: Product;
    categories: Category[];
    canManage: boolean;
    onEdit: (product: Product) => void;
    onToggle: (product: Product) => void;
    onUpdateStock: (product: Product, delta: number) => void;
}

const ProductCard: React.FC<ProductCardProps> = ({ product, categories, canManage, onEdit, onToggle, onUpdateStock }) => {
    const cat = categories.find((c) => c.id === product.categoryRef?.id);
    const catName = cat?.name || product.category || 'Sin categoría';
    const beh = cat ? (BEHAVIOR_COLORS[cat.behavior] || BEHAVIOR_COLORS.standalone) : BEHAVIOR_COLORS.standalone;
    const variants = product.variants?.filter(v => v.isActive) || [];
    const minPrice = variants.length > 0 ? Math.min(...variants.map(v => v.price)) : 0;
    const maxPrice = variants.length > 0 ? Math.max(...variants.map(v => v.price)) : 0;
    const isActive = product.isActive;
    const stock = Number(product.stock);

    const formatStock = (val: number) => {
        if (product.soldByWeight) {
            return `${val.toLocaleString('es-CL', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} kg`;
        }
        return `${val} un`;
    };

    return (
        <div className={`bg-white rounded-xl shadow-sm border border-gray-200 flex flex-col justify-between transition-all hover:shadow-md ${isActive ? '' : 'opacity-70 bg-gray-50'}`}>
            <div className="p-3.5 flex-grow flex flex-col justify-between gap-3">
                {/* Header & Product Name */}
                <div>
                    <div className="flex justify-between items-center mb-1">
                        <span className="text-[11px] font-bold uppercase tracking-wider block truncate" style={{ color: beh.color }}>
                            {catName}
                        </span>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                            isActive
                                ? 'bg-green-50 text-green-700 border-green-200'
                                : 'bg-red-50 text-red-700 border-red-200'
                        }`}>
                            {isActive ? 'Activo' : 'Inactivo'}
                        </span>
                    </div>

                    <h3 className="text-base font-bold text-gray-800 leading-snug truncate" title={product.name}>
                        {product.name}
                    </h3>

                    {variants.length > 0 && (
                        <div className="flex flex-col gap-1 mt-2">
                            {variants.slice(0, 3).map(v => (
                                <div key={v.id} className="flex justify-between items-center text-xs text-gray-600">
                                    <span className="flex items-center gap-1 truncate">
                                        <Icon icon={Package} className="opacity-50 w-3 h-3" />
                                        <span className="truncate">{v.variantName}</span>
                                    </span>
                                    <span className="font-semibold text-gray-800 ml-2 shrink-0">
                                        ${v.price.toLocaleString('es-CL')}
                                    </span>
                                </div>
                            ))}
                            {variants.length > 3 && (
                                <span className="text-[10px] text-gray-400 italic">
                                    +{variants.length - 3} variante(s) más
                                </span>
                            )}
                        </div>
                    )}
                </div>

                {/* Stock Quick Control Row */}
                <div className="pt-2 border-t border-gray-100 flex justify-between items-center">
                    <span className="text-xs text-gray-500 font-medium">Stock:</span>
                    <div className="flex items-center gap-1 bg-gray-50 p-1 rounded-lg border border-gray-200">
                        {canManage && (
                            <button
                                type="button"
                                onClick={() => onUpdateStock(product, -1)}
                                disabled={stock <= 0}
                                className="w-8 h-8 flex items-center justify-center rounded-md bg-white text-gray-700 font-bold hover:bg-red-50 hover:text-red-600 disabled:opacity-30 border border-gray-200 shadow-sm active:scale-95 transition-all text-lg cursor-pointer shrink-0"
                                title="Disminuir Stock"
                            >
                                -
                            </button>
                        )}
                        <span className="font-bold text-gray-800 px-2 min-w-[3.5rem] text-center text-xs">
                            {formatStock(stock)}
                        </span>
                        {canManage && (
                            <button
                                type="button"
                                onClick={() => onUpdateStock(product, 1)}
                                className="w-8 h-8 flex items-center justify-center rounded-md bg-white text-gray-700 font-bold hover:bg-green-50 hover:text-green-600 border border-gray-200 shadow-sm active:scale-95 transition-all text-lg cursor-pointer shrink-0"
                                title="Aumentar Stock"
                            >
                                +
                            </button>
                        )}
                    </div>
                </div>
            </div>

            {/* Card Footer: Price & Larger Action Buttons */}
            <div className="px-3.5 py-2.5 border-t border-gray-100 flex justify-between items-center bg-gray-50 rounded-b-xl">
                <div className="text-lg font-extrabold text-gray-900">
                    {variants.length > 0
                        ? (minPrice === maxPrice
                            ? `$${minPrice.toLocaleString('es-CL')}`
                            : `$${minPrice.toLocaleString('es-CL')} – $${maxPrice.toLocaleString('es-CL')}`)
                        : `$${Math.round(product.sellingPrice).toLocaleString('es-CL')}`
                    }
                </div>

                {canManage && (
                    <div className="flex items-center gap-2">
                        <button
                            type="button"
                            onClick={() => onEdit(product)}
                            className="w-9 h-9 flex items-center justify-center rounded-lg bg-blue-50 text-blue-600 hover:bg-blue-100 border border-blue-200 shadow-sm active:scale-95 transition-all cursor-pointer"
                            title="Editar Producto"
                        >
                            <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                            type="button"
                            onClick={() => onToggle(product)}
                            className={`w-9 h-9 flex items-center justify-center rounded-lg border shadow-sm active:scale-95 transition-all cursor-pointer ${
                                isActive 
                                    ? 'bg-red-50 text-red-600 hover:bg-red-100 border-red-200' 
                                    : 'bg-green-50 text-green-600 hover:bg-green-100 border-green-200'
                            }`}
                            title={isActive ? 'Desactivar Producto' : 'Activar Producto'}
                        >
                            {isActive ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                    </div>
                )}
            </div>
        </div>
    );
};

// --- Componente principal InventoryView ---
export const InventoryView: React.FC = () => {
    const { showModal } = useAppContext();
    const { canManageInventory } = useAuth();

    const [tab, setTab] = useState<'products' | 'expiring'>('products');
    const [categories, setCategories] = useState<Category[]>([]);
    const [suppliers, setSuppliers] = useState<Supplier[]>([]);
    const [error, setError] = useState('');

    // Filters
    const [searchTerm, setSearchTerm] = useState('');
    const [selectedCategory, setSelectedCategory] = useState('');
    const [selectedType, setSelectedType] = useState('');

    // Modal
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [isCategoryModalOpen, setIsCategoryModalOpen] = useState(false);
    const [editingProduct, setEditingProduct] = useState<Product | null>(null);

    // C2. El catálogo llega por partes y lo filtra el servidor (antes llegaba
    // entero, ~1.000 productos, y se filtraba acá). La búsqueda espera 250 ms
    // después de dejar de escribir. Los totales de arriba salen de su propia
    // consulta, no de contar la lista.
    const buscar = useDiferido(searchTerm, 250);
    const lista = useListaPorPartes<Product>('/products', {
        include_inactive: true, solo_venta_directa: true,
        buscar: buscar.trim(), categoria: selectedCategory, tipo: selectedType,
    });
    const [stats, setStats] = useState({ total: 0, active: 0, sinStock: 0, porVencer: 0 });
    const cargarResumen = useCallback(async () => {
        try {
            const r = await apiService.get<{ total: number; activos: number; sinStock: number; porVencer: number }>('/products/resumen');
            setStats({ total: r.total, active: r.activos, sinStock: r.sinStock, porVencer: r.porVencer });
        } catch { /* los totales no deben frenar la lista */ }
    }, []);

    const fetchData = useCallback(async () => {
        try {
            const [cats, suppliersData] = await Promise.all([
                apiService.get<Category[]>('/categories'),
                apiService.get<Supplier[]>('/suppliers')
            ]);
            setCategories(cats || []);
            setSuppliers(suppliersData || []);
        } catch (err: any) {
            setError('No se pudo cargar el inventario: ' + err.message);
        }
        cargarResumen();
    }, [cargarResumen]);

    useEffect(() => { fetchData(); }, [fetchData]);

    /** Trae de nuevo una fila y la cambia en su lugar: la lista no pierde dónde estaba. */
    const { cambiarFila, recargar } = lista;
    const refrescarFila = useCallback(async (id: string) => {
        try {
            cambiarFila(id, await apiService.get<Product>(`/products/${id}`));
        } catch {
            recargar();
        }
    }, [cambiarFila, recargar]);

    const handleOpenModalForNew = () => { setEditingProduct(null); setIsModalOpen(true); };
    const handleOpenModalForEdit = (product: Product) => { setEditingProduct(product); setIsModalOpen(true); };
    // Editar cambia esa fila; uno nuevo aparece al recargar la lista.
    const handleSaveSuccess = () => {
        if (editingProduct) refrescarFila(editingProduct.id);
        else recargar();
        cargarResumen();
    };

    const handleToggleActive = (product: Product) => {
        const action = product.isActive ? 'desactivar' : 'activar';
        if (!product.isActive && product.stock <= 0) {
            showModal('Acción no permitida', 'No se puede activar un producto sin stock.', 'info');
            return;
        }
        showModal('Confirmar', `¿${action} el producto "${product.name}"?`, 'confirm', async () => {
            try {
                await apiService.patch(`/products/${product.id}/toggle`);
                cambiarFila(product.id, { isActive: !product.isActive });
                cargarResumen();
            } catch (error: any) {
                showModal('Error', `No se pudo cambiar el estado: ${error.message}`, 'error');
            }
        });
    };

    const handleUpdateStock = useCallback(async (product: Product, delta: number) => {
        const currentStock = Number(product.stock) || 0;
        const step = product.soldByWeight ? 0.5 : 1;
        const newStock = Math.max(0, currentStock + (delta * step));

        cambiarFila(product.id, { stock: newStock });

        try {
            await apiService.put(`/products/${product.id}`, { stock: newStock });
            cargarResumen();
        } catch (err: any) {
            showModal('Error', `No se pudo actualizar el stock: ${err.message}`, 'error');
            refrescarFila(product.id);
        }
    }, [showModal, cambiarFila, cargarResumen, refrescarFila]);

    if (error) return <div className="text-center text-red-500 p-8 bg-red-50 rounded-lg">{error}</div>;

    return (
        <div className="p-4 bg-gray-100 h-full flex flex-col gap-4 overflow-hidden">
            <ProductFormModal isOpen={isModalOpen} onClose={() => setIsModalOpen(false)} product={editingProduct} suppliers={suppliers} onSave={handleSaveSuccess} mode="inventory" />
            <CategoryManagerModal isOpen={isCategoryModalOpen} onClose={() => { setIsCategoryModalOpen(false); fetchData(); recargar(); }} mode="inventory" />

            {/* TABS + NEW PRODUCT BUTTON */}
            <div className="bg-white rounded-lg shadow-sm border border-gray-100 p-3 shrink-0 flex items-center justify-between">
                <div className="flex gap-2 p-1 bg-gray-100 rounded-lg w-fit">
                    <Button size="sm" onClick={() => setTab('products')} variant={tab === 'products' ? 'primary' : 'secondary'} className={tab === 'products' ? 'shadow-sm' : 'bg-transparent border-none hover:bg-gray-200'}>
                        Catálogo ({stats.total})
                    </Button>
                    <Button size="sm" onClick={() => setTab('expiring')} variant={tab === 'expiring' ? 'primary' : 'secondary'} className={tab === 'expiring' ? 'shadow-sm' : 'bg-transparent border-none hover:bg-gray-200'}>
                        Por Vencer ({stats.porVencer})
                    </Button>
                </div>
                <div className="flex gap-2">
                    <Button onClick={() => setIsCategoryModalOpen(true)} variant="secondary">
                        <Icon icon={Settings} /> Categorías
                    </Button>
                    <Button onClick={handleOpenModalForNew} disabled={!canManageInventory} className="bg-blue-600 text-white hover:bg-blue-700">
                        <Icon icon={PlusCircle} /> Nuevo Producto
                    </Button>
                </div>
            </div>

            {/* CONTENT */}
            {tab === 'products' ? (
                <div className="flex flex-col gap-4 flex-grow overflow-hidden">
                    {/* Filtros */}
                    <div className="bg-white p-4 rounded-lg shadow-sm border border-gray-100 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4 shrink-0">
                        <Input
                            type="text"
                            placeholder="Buscar por nombre o código..."
                            icon={Search}
                            value={searchTerm}
                            onChange={e => setSearchTerm(e.target.value)}
                        />
                        <Select value={selectedCategory} onChange={(e) => setSelectedCategory(e.target.value)}>
                            <option value="">Todas las Categorías</option>
                            {categories.filter(c => c.isActive && (c.behavior === 'standalone' || !c.behavior)).map(c => (
                                <option key={c.id} value={c.id}>{c.name}</option>
                            ))}
                        </Select>
                        <Select value={selectedType} onChange={(e) => setSelectedType(e.target.value)}>
                            <option value="">Todos los Tipos</option>
                            <option value="elaborado">Elaborado (Producción)</option>
                            <option value="reventa">Reventa</option>
                            <option value="raw_material">Insumo</option>
                        </Select>
                    </div>

                    {/* Grid de productos */}
                    <div className="flex-grow overflow-y-auto pr-2 pb-2">
                        {lista.cargando && lista.items.length === 0 ? (
                            <div className="h-full flex items-center justify-center text-gray-500 gap-2">
                                <div className="w-5 h-5 border-2 border-gray-300 border-t-blue-500 rounded-full animate-spin"></div>
                                Cargando catálogo...
                            </div>
                        ) : lista.error && lista.items.length === 0 ? (
                            <div className="text-center text-red-500 p-8">{lista.error}</div>
                        ) : lista.items.length === 0 ? (
                            <div className="h-full flex flex-col items-center justify-center text-gray-500 opacity-60">
                                <Icon icon={Package} className="mb-2 w-12 h-12" />
                                <p>No se encontraron productos con estos filtros.</p>
                            </div>
                        ) : (
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-4">
                                {lista.items.map(product => (
                                    <ProductCard
                                        key={product.id}
                                        product={product}
                                        categories={categories}
                                        canManage={canManageInventory}
                                        onEdit={handleOpenModalForEdit}
                                        onToggle={handleToggleActive}
                                        onUpdateStock={handleUpdateStock}
                                    />
                                ))}
                            </div>
                        )}
                        {/* Al llegar acá se pide la página siguiente. */}
                        <div ref={lista.marcador} aria-hidden="true" className="h-6" />
                        {lista.cargando && lista.items.length > 0 && (
                            <p className="text-center text-sm text-gray-500 py-2">Cargando más…</p>
                        )}
                    </div>
                </div>
            ) : (
                <div className="flex-grow overflow-hidden flex flex-col h-full bg-white rounded-xl p-4 shadow-sm border border-gray-100">
                    <ExpirationAlerts />
                </div>
            )}
        </div>
    );
};