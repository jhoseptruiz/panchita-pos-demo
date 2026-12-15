// src/views/OrderCatalogView.tsx
import React, { useState, useEffect, useCallback } from 'react';
import { Search, Package, PlusCircle, Edit3, EyeOff, Eye, Settings } from 'lucide-react';
import { useAppContext } from '../contexts/AppContext';
import { useAuth } from '../contexts/AuthContext';
import { apiService } from '../services/apiService';
import type { Product, Category, Supplier } from '../types/definitions';
import { useListaPorPartes, useDiferido } from '../hooks/useListaPorPartes';
import { Input } from '../components/ui/Input';
import { Select } from '../components/ui/Select';
import { Button } from '../components/ui/Button';
import { Icon } from '../components/ui/Icon';
import { StatCard } from '../components/ui/StatCard';
import { ProductFormModal } from '../components/features/ProductFormModal';
import { CategoryManagerModal } from '../components/features/CategoryManagerModal';

const BEHAVIOR_COLORS: Record<string, { color: string; bg: string; label: string }> = {
    base:        { color: '#d97706', bg: '#fffbeb', label: 'Base' },
    ingredient:  { color: '#0891b2', bg: '#ecfeff', label: 'Ingrediente' },
    standalone:  { color: '#6366f1', bg: '#eef2ff', label: 'Independiente' },
};

interface ProductCardProps {
    product: Product;
    categories: Category[];
    canManage: boolean;
    onEdit: (product: Product) => void;
    onToggle: (product: Product) => void;
}

const ProductCard: React.FC<ProductCardProps> = ({ product, categories, canManage, onEdit, onToggle }) => {
    const cat = categories.find((c) => c.id === product.categoryRef?.id);
    const catName = cat?.name || product.category || 'Sin categoría';
    const beh = cat ? (BEHAVIOR_COLORS[cat.behavior] || BEHAVIOR_COLORS.standalone) : BEHAVIOR_COLORS.standalone;
    const variants = product.variants?.filter(v => v.isActive) || [];
    const minPrice = variants.length > 0 ? Math.min(...variants.map(v => v.price)) : 0;
    const maxPrice = variants.length > 0 ? Math.max(...variants.map(v => v.price)) : 0;
    const isActive = product.isActive;

    return (
        <div className={`bg-white rounded-lg shadow-sm border border-gray-100 flex flex-col transition-all hover:shadow-md ${isActive ? '' : 'opacity-70'}`}>
            <div className="p-4 flex-grow">
                <div className="flex justify-between items-start mb-2">
                    <div className="flex-1 min-w-0 pr-2">
                        <span className="text-[10px] font-bold uppercase tracking-wider block mb-1 truncate" style={{ color: beh.color }}>
                            {catName}
                        </span>
                        <h3 className="text-base font-bold text-gray-800 leading-tight truncate">
                            {product.name}
                        </h3>
                    </div>
                    <div className="flex gap-1 flex-shrink-0">
                        <span
                            className="inline-flex items-center justify-center w-6 h-6 rounded text-xs font-bold border"
                            style={{ background: beh.bg, color: beh.color, borderColor: `${beh.color}30` }}
                            title={beh.label}
                        >
                            {beh.label.charAt(0)}
                        </span>
                    </div>
                </div>

                {variants.length > 0 && (
                    <div className="flex flex-col gap-1 mt-3">
                        {variants.slice(0, 4).map(v => (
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
                        {variants.length > 4 && (
                            <span className="text-[10px] text-gray-400 italic">
                                +{variants.length - 4} variante(s) más
                            </span>
                        )}
                    </div>
                )}
            </div>

            <div className="px-4 py-3 border-t border-gray-50 flex justify-between items-center bg-gray-50 rounded-b-lg">
                <div className="text-lg font-bold text-gray-800">
                    {variants.length > 0
                        ? (minPrice === maxPrice
                            ? `$${minPrice.toLocaleString('es-CL')}`
                            : `$${minPrice.toLocaleString('es-CL')} – $${maxPrice.toLocaleString('es-CL')}`)
                        : `$${(product.sellingPrice ?? 0).toLocaleString('es-CL')}`
                    }
                </div>
                <div className="flex items-center gap-2">
                    <span className={`px-2 py-1 rounded text-xs font-bold border ${
                        isActive
                            ? 'bg-green-50 text-green-700 border-green-200'
                            : 'bg-red-50 text-red-700 border-red-200'
                    }`}>
                        {isActive ? 'Activo' : 'Inactivo'}
                    </span>
                    {canManage && (
                        <div className="flex gap-1 border-l pl-2 border-gray-200">
                            <button
                                onClick={() => onToggle(product)}
                                className="p-1 text-gray-400 hover:text-gray-600 rounded"
                                title={isActive ? 'Desactivar Producto' : 'Activar Producto'}
                            >
                                <Icon icon={isActive ? EyeOff : Eye} className="w-3.5 h-3.5" />
                            </button>
                            <button
                                onClick={() => onEdit(product)}
                                className="p-1 text-blue-600 hover:text-blue-800 rounded"
                                title="Editar Producto"
                            >
                                <Icon icon={Edit3} className="w-3.5 h-3.5" />
                            </button>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
};

export const OrderCatalogView: React.FC = () => {
    const { showModal } = useAppContext();
    const { canManageInventory } = useAuth();

    const [categories, setCategories] = useState<Category[]>([]);
    const [suppliers, setSuppliers] = useState<Supplier[]>([]);
    const [error, setError] = useState('');

    // Filters
    const [searchTerm, setSearchTerm] = useState('');
    const [selectedCategory, setSelectedCategory] = useState('');

    // Modals
    const [isProductModalOpen, setIsProductModalOpen] = useState(false);
    const [isCategoryModalOpen, setIsCategoryModalOpen] = useState(false);
    const [editingProduct, setEditingProduct] = useState<Product | null>(null);

    // C3. Como el Inventario: el servidor filtra (catalog_only) y la lista llega
    // por partes; los totales y las categorías con variantes, de su resumen.
    const buscar = useDiferido(searchTerm, 250);
    const lista = useListaPorPartes<Product>('/products', {
        include_inactive: true, catalog_only: true, buscar: buscar.trim(), categoria: selectedCategory,
    });
    const { cambiarFila, recargar } = lista;
    const [stats, setStats] = useState({ total: 0, bases: 0, ingredients: 0, active: 0 });
    const [conVariantes, setConVariantes] = useState<string[]>([]);
    const cargarResumen = useCallback(async () => {
        try {
            const r = await apiService.get<{ total: number; bases: number; ingredientes: number; activos: number; categoriasConVariantes: string[] }>(
                '/products/resumen?catalogo=true');
            setStats({ total: r.total, bases: r.bases, ingredients: r.ingredientes, active: r.activos });
            setConVariantes(r.categoriasConVariantes || []);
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
            setError('No se pudo cargar el catálogo de pedidos: ' + err.message);
        }
        cargarResumen();
    }, [cargarResumen]);

    useEffect(() => { fetchData(); }, [fetchData]);

    const handleOpenModalForNew = () => { setEditingProduct(null); setIsProductModalOpen(true); };
    const handleOpenModalForEdit = (product: Product) => { setEditingProduct(product); setIsProductModalOpen(true); };
    const handleSaveSuccess = async () => {
        if (editingProduct) {
            try { cambiarFila(editingProduct.id, await apiService.get<Product>(`/products/${editingProduct.id}`)); } catch { recargar(); }
        } else recargar();
        cargarResumen();
    };

    const handleToggleActive = (product: Product) => {
        const action = product.isActive ? 'desactivar' : 'activar';
        showModal('Confirmar', `¿${action} el componente "${product.name}"?`, 'confirm', async () => {
            try {
                await apiService.patch(`/products/${product.id}/toggle`);
                cambiarFila(product.id, { isActive: !product.isActive });
                cargarResumen();
            } catch (error: any) {
                showModal('Error', `No se pudo cambiar el estado: ${error.message}`, 'error');
            }
        });
    };

    if (error) return <div className="text-center text-red-500 p-8 bg-red-50 rounded-lg">{error}</div>;

    return (
        <div className="h-full flex flex-col gap-4 animate-fade-in pb-4">
            {/* STATS ROW */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 shrink-0">
                <StatCard title="Total Componentes" value={stats.total} icon={<Icon icon={Package} className="text-blue-500" />} />
                <StatCard title="Bases (Bizcochos)" value={stats.bases} icon={<Icon icon={Package} className="text-amber-500" />} />
                <StatCard title="Ingredientes (Cremas/Rellenos)" value={stats.ingredients} icon={<Icon icon={Package} className="text-cyan-500" />} />
                <StatCard title="Activos" value={stats.active} icon={<Icon icon={Package} className="text-green-500" />} />
            </div>

            {/* ACTION BAR */}
            <div className="bg-white rounded-lg shadow-sm border border-gray-100 p-3 shrink-0 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-gray-700">Catálogo de Elaboración y Pedidos</h2>
                <div className="flex gap-2">
                    <Button onClick={() => setIsCategoryModalOpen(true)} variant="secondary">
                        <Icon icon={Settings} /> Reglas y Categorías
                    </Button>
                    <Button onClick={handleOpenModalForNew} disabled={!canManageInventory} className="bg-blue-600 text-white hover:bg-blue-700">
                        <Icon icon={PlusCircle} /> Nuevo Componente
                    </Button>
                </div>
            </div>

            {/* FILTROS Y CONTENIDO */}
            <div className="flex flex-col gap-4 flex-grow overflow-hidden">
                <div className="bg-white p-4 rounded-lg shadow-sm border border-gray-100 grid grid-cols-1 sm:grid-cols-2 gap-4 shrink-0">
                    <Input
                        type="text"
                        placeholder="Buscar por nombre o código..."
                        icon={Search}
                        value={searchTerm}
                        onChange={e => setSearchTerm(e.target.value)}
                    />
                    <Select value={selectedCategory} onChange={(e) => setSelectedCategory(e.target.value)}>
                        <option value="">Todas las Categorías de Pedidos</option>
                        {categories.filter(c => c.isActive && (c.behavior === 'base' || c.behavior === 'ingredient' || conVariantes.includes(c.id))).map(c => (
                            <option key={c.id} value={c.id}>{c.name} {c.behavior ? `(${c.behavior})` : ''}</option>
                        ))}
                    </Select>
                </div>

                {/* Grid de productos */}
                <div className="flex-grow overflow-y-auto pr-2 pb-2">
                    {lista.cargando && lista.items.length === 0 ? (
                        <div className="h-full flex items-center justify-center text-gray-500 gap-2">
                            <div className="w-5 h-5 border-2 border-gray-300 border-t-blue-500 rounded-full animate-spin"></div>
                            Cargando catálogo de pedidos...
                        </div>
                    ) : lista.items.length === 0 ? (
                        <div className="h-full flex flex-col items-center justify-center text-gray-400 gap-2">
                            <Icon icon={Package} className="w-12 h-12 opacity-30" />
                            <p className="text-sm font-medium">No se encontraron componentes de elaboración.</p>
                        </div>
                    ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
                            {lista.items.map(product => (
                                <ProductCard
                                    key={product.id}
                                    product={product}
                                    categories={categories}
                                    canManage={canManageInventory}
                                    onEdit={handleOpenModalForEdit}
                                    onToggle={handleToggleActive}
                                />
                            ))}
                        </div>
                    )}
                    <div ref={lista.marcador} aria-hidden="true" className="h-6" />
                </div>
            </div>

            {/* MODALES */}
            <ProductFormModal
                isOpen={isProductModalOpen}
                onClose={() => setIsProductModalOpen(false)}
                product={editingProduct}
                suppliers={suppliers}
                onSave={handleSaveSuccess}
                mode="order_catalog"
            />

            <CategoryManagerModal
                isOpen={isCategoryModalOpen}
                onClose={() => {
                    setIsCategoryModalOpen(false);
                    fetchData();
                    recargar();
                }}
                mode="order_catalog"
            />
        </div>
    );
};
