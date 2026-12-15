import React, { useState, useEffect } from 'react';
import { Search, Trash2, DollarSign, ScanLine, ChevronLeft, ChevronRight, Layers, ShoppingBag, X, Keyboard, Package } from 'lucide-react';
import type { Product, CartItem, Category } from '../types/definitions';
import { Input } from '../components/ui/Input';
import { Button } from '../components/ui/Button';
import { Icon } from '../components/ui/Icon';
import { apiService } from '../services/apiService';

interface SalesViewProps {
    cart: CartItem[];
    setCart: React.Dispatch<React.SetStateAction<CartItem[]>>;
    products: Product[];
    isLoadingProducts: boolean;
    onAddProductClick: (product: Product) => void; // New prop
    onProcessSale: () => void;
    currentPage: number;
    totalPages: number;
    onPageChange: (newPage: number) => void;
    searchTerm: string;
    setSearchTerm: (term: string) => void;
    fetchProducts: (page?: number, term?: string, filters?: { category?: string; soldByWeight?: boolean } | null) => Promise<void>;
    viewMode: 'home' | 'list';
    setViewMode: (mode: 'home' | 'list') => void;
    onOpenGenericModal: () => void;
    onOpenSetQuantityModal: () => void;
    // Teclear el código cuando el lector no lee (TypeCodeModal).
    onOpenTypeCode?: () => void;
}

const CATEGORY_COLORS = [
    'bg-blue-600 hover:bg-blue-700',
    'bg-pink-600 hover:bg-pink-700',
    'bg-emerald-600 hover:bg-emerald-700',
    'bg-purple-600 hover:bg-purple-700',
    'bg-amber-600 hover:bg-amber-700',
    'bg-teal-600 hover:bg-teal-700',
    'bg-indigo-600 hover:bg-indigo-700',
    'bg-rose-600 hover:bg-rose-700',
    'bg-cyan-600 hover:bg-cyan-700',
    'bg-orange-600 hover:bg-orange-700',
];

export const SalesView: React.FC<SalesViewProps> = ({
    cart, setCart, products, isLoadingProducts, onAddProductClick, onProcessSale,
    currentPage, totalPages, onPageChange, searchTerm, setSearchTerm, fetchProducts,
    viewMode, setViewMode, onOpenGenericModal, onOpenSetQuantityModal, onOpenTypeCode
}) => {
    const [categories, setCategories] = useState<Category[]>([]);

    useEffect(() => {
        const loadCategories = async () => {
            try {
                const data = await apiService.get<Category[]>('/categories');
                const activeCats = data.filter(c => c.isActive && c.behavior === 'standalone');
                setCategories(activeCats);
            } catch (err) {
                console.error('Error fetching categories for SalesView:', err);
            }
        };
        loadCategories();
    }, []);

    // Efecto para manejar la búsqueda global desde el input
    useEffect(() => {
        if (searchTerm.trim() !== '') {
            setViewMode('list');
        }
    }, [searchTerm]);

    const handleCategoryFilter = (catName?: string, soldByWeight?: boolean) => {
        setSearchTerm('');
        setViewMode('list');
        if (soldByWeight) {
            fetchProducts(1, '', { soldByWeight: true });
        } else if (catName) {
            fetchProducts(1, '', { category: catName });
        } else {
            fetchProducts(1, '', null);
        }
    };

    const handleBackToHome = () => {
        setSearchTerm('');
        setViewMode('home');
        fetchProducts(1, '', null);
    };

    const removeFromCart = (productId: string) => {
        setCart(prevCart => prevCart.filter(item => item.id !== productId));
    };

    const formatNumber = (num: number, isWeight: boolean): string => {
        return isWeight ? num.toLocaleString('es-CL', { minimumFractionDigits: 1, maximumFractionDigits: 3 }) : num.toString();
    };

    const totalAmount = cart.reduce((sum, item) => sum + item.sellingPrice * item.quantity, 0);
    const roundedTotalAmount = Math.round(totalAmount);

    const [focusedIndex, setFocusedIndex] = React.useState<number>(-1);
    const productRefs = React.useRef<(HTMLDivElement | null)[]>([]);

    // Resetear índices solo cuando cambia contexto mayor (Vista, Pagina, Busqueda)
    React.useEffect(() => {
        setFocusedIndex(-1);
        productRefs.current = [];
    }, [viewMode, currentPage, searchTerm]);



    // Simplified Keyboard Handler (Escape Only)
    React.useEffect(() => {
        // Only active if we are in list mode
        if (viewMode !== 'list') return;

        const handleKeyDown = (e: KeyboardEvent) => {
            // Priority 1: Escape (Always works)
            if (e.key === 'Escape') {
                handleBackToHome();
                return;
            }
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [viewMode]);

    // Efecto para aplicar el foco visualmente
    // Se ejecuta al cambiar índice, o al terminar de cargar productos/cambiar lista
    React.useEffect(() => {
        if (isLoadingProducts) return;

        // Timeout para asegurar que el DOM ya se pintó
        const timer = setTimeout(() => {
            if (focusedIndex >= 0 && productRefs.current[focusedIndex]) {
                productRefs.current[focusedIndex]?.focus();
            }
        }, 50);
        return () => clearTimeout(timer);
    }, [focusedIndex, products, isLoadingProducts]);





    const directSalesProducts = React.useMemo(() => {
        // Las con variantes también (Berlín, Sopaipillas, Pizza): al tocarlas se elige la variante.
        // El servidor ya dejó fuera las que exigen componer (los bizcochos de torta).
        return products.filter(p => (p.categoryRef?.behavior || 'standalone') === 'standalone' || (p.variants || []).some(v => v.isActive));
    }, [products]);

    return (
        <div className="flex flex-col lg:flex-row gap-4 p-4 h-full overflow-hidden bg-gray-100">
            {/* ... (Resto del JSX se mantiene igual hasta el mapeo de productos) ... */}
            <div className="lg:w-3/5 flex flex-col bg-gray-200 p-4 rounded-lg shadow h-full">
                {/* ... (Header y Input se mantienen igual) ... */}
                <div className="flex gap-4 items-center mb-3">
                    {viewMode === 'list' && (
                        <Button onClick={handleBackToHome} variant="secondary" size="sm">
                            <Icon icon={ChevronLeft} /> Volver
                        </Button>
                    )}
                    <Input
                        type="text"
                        placeholder="Buscar en todo el inventario... (Flecha Abajo para entrar al grid)"
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        icon={Search}
                        className="flex-grow"
                    />
                    <Button onClick={onOpenSetQuantityModal} size="sm" className="bg-purple-600 hover:bg-purple-700 text-white whitespace-nowrap">
                        <Icon icon={X} className="w-4 h-4 mr-1" /> Multiplicar
                    </Button>
                    {onOpenTypeCode && (
                        <Button onClick={onOpenTypeCode} size="sm" className="bg-blue-600 hover:bg-blue-700 text-white whitespace-nowrap">
                            <Icon icon={Keyboard} className="w-4 h-4 mr-1" /> Código
                        </Button>
                    )}
                    <Button onClick={onOpenGenericModal} size="sm" className="bg-orange-500 hover:bg-orange-600 text-white whitespace-nowrap">
                        <Icon icon={Package} className="w-4 h-4 mr-1" /> Prod. genérico
                    </Button>
                </div>

                {viewMode === 'home' ? (
                    <div className="flex-grow flex flex-col justify-start items-center p-4 overflow-y-auto">
                        <p className="text-gray-600 text-xl font-bold mb-6 text-center">Seleccione una Categoría</p>
                        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4 w-full max-w-4xl">
                            {/* Special Card: Pesa / Balanza */}
                            <button
                                onClick={() => handleCategoryFilter(undefined, true)}
                                className="h-32 bg-blue-600 hover:bg-blue-700 text-white rounded-2xl shadow-md flex flex-col items-center justify-center gap-2 transition-transform hover:scale-105 active:scale-95 cursor-pointer p-3 text-center"
                            >
                                <ScanLine size={36} strokeWidth={1.8} />
                                <span className="text-xl font-bold">Pesa / Balanza</span>
                            </button>

                            {/* Special Card: Todos los Productos */}
                            <button
                                onClick={() => handleCategoryFilter()}
                                className="h-32 bg-slate-700 hover:bg-slate-800 text-white rounded-2xl shadow-md flex flex-col items-center justify-center gap-2 transition-transform hover:scale-105 active:scale-95 cursor-pointer p-3 text-center"
                            >
                                <Icon icon={Layers} className="w-9 h-9" />
                                <span className="text-xl font-bold">Todo el Catálogo</span>
                            </button>

                            {/* Dynamic Standalone Categories */}
                            {categories.map((cat, idx) => {
                                const colorClass = CATEGORY_COLORS[idx % CATEGORY_COLORS.length];
                                return (
                                    <button
                                        key={cat.id}
                                        onClick={() => handleCategoryFilter(cat.name)}
                                        className={`h-32 ${colorClass} text-white rounded-2xl shadow-md flex flex-col items-center justify-center gap-2 transition-transform hover:scale-105 active:scale-95 cursor-pointer p-3 text-center`}
                                    >
                                        <Icon icon={ShoppingBag} className="w-8 h-8" />
                                        <span className="text-lg font-bold leading-tight line-clamp-2">{cat.name}</span>
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                ) : (
                    <>
                        {/* VIEW MODE: LIST */}
                        <div className="flex justify-center items-center gap-4 mb-3">
                            <Button size="sm" onClick={() => onPageChange(currentPage - 1)} disabled={currentPage <= 1 || isLoadingProducts}>
                                <Icon icon={ChevronLeft} />
                            </Button>
                            <span className="text-sm font-semibold text-gray-700">
                                Pagina {currentPage} de {totalPages}
                            </span>
                            <Button size="sm" onClick={() => onPageChange(currentPage + 1)} disabled={currentPage >= totalPages || isLoadingProducts}>
                                <Icon icon={ChevronRight} />
                            </Button>
                        </div>

                        {isLoadingProducts ? (
                            <p className="text-center text-gray-600 py-8">Cargando productos...</p>
                        ) : directSalesProducts.length === 0 ? (
                            <p className="text-center text-gray-500 py-8">No se encontraron productos.</p>
                        ) : (
                            <div className="flex-grow pr-2 overflow-y-auto grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5 gap-4 auto-rows-min content-start">
                                {directSalesProducts.map((product, index) => {
                                    const hasStock = product.stock > 0;
                                    const activeVariants = product.variants?.filter(v => v.isActive) || [];
                                    const hasVariants = activeVariants.length > 0;
                                    const minPrice = hasVariants ? Math.min(...activeVariants.map(v => v.price)) : 0;
                                    const maxPrice = hasVariants ? Math.max(...activeVariants.map(v => v.price)) : 0;

                                    return (
                                        <div
                                            key={product.id}
                                            ref={el => productRefs.current[index] = el}
                                            tabIndex={0}
                                            onClick={() => {
                                                setFocusedIndex(index);
                                                onAddProductClick(product);
                                            }}
                                            onFocus={() => setFocusedIndex(index)}
                                            className={`bg-white p-3 rounded-lg shadow-sm hover:shadow-md transition-all flex flex-col justify-between h-auto min-h-[160px] border cursor-pointer relative outline-none
                                                ${focusedIndex === index
                                                    ? 'ring-4 ring-blue-500 border-blue-500 transform scale-105 z-10'
                                                    : 'border-gray-100 hover:bg-blue-50'
                                                }

                                            `}
                                        >
                                            <div className="mb-2 text-center pointer-events-none">
                                                <h4 className="text-lg font-bold text-gray-800 leading-tight line-clamp-3 min-h-[3.5em] flex items-center justify-center">{product.name}</h4>
                                                <p className="text-sm text-gray-500 mt-1">{product.category}</p>
                                            </div>

                                            <div className="text-center mb-3 pointer-events-none">
                                                <p className="text-lg font-bold text-blue-600">
                                                    {hasVariants 
                                                        ? (minPrice === maxPrice 
                                                            ? `$${minPrice.toLocaleString('es-CL')}`
                                                            : `$${minPrice.toLocaleString('es-CL')} - $${maxPrice.toLocaleString('es-CL')}`)
                                                        : `$${Math.round(product.sellingPrice).toLocaleString('es-CL')}${product.soldByWeight ? ' /kg' : ''}`
                                                    }
                                                </p>
                                                {/* El stock informa, no bloquea. En las con variantes no aplica. */}
                                                {!hasVariants && (
                                                    <p className={`text-[10px] font-bold ${hasStock ? 'text-gray-400' : 'text-amber-600'}`}>
                                                        {hasStock
                                                            ? `Stock: ${formatNumber(product.stock, product.soldByWeight)}${product.soldByWeight ? 'kg' : ''}`
                                                            : 'Sin stock en el sistema'}
                                                    </p>
                                                )}
                                            </div>

                                            {/* Badge de Cantidad en Carrito */}
                                            {cart.some(item => item.id.startsWith(product.id)) && (
                                                <div className="absolute top-2 right-2 bg-blue-600 text-white text-xs font-bold px-2 py-1 rounded-full shadow-sm z-20">
                                                    {formatNumber(
                                                        cart.filter(item => item.id.startsWith(product.id)).reduce((sum, item) => sum + item.quantity, 0), 
                                                        product.soldByWeight
                                                    )}
                                                </div>
                                            )}

                                            {/* Badge de Agotado */}
                                            {!hasStock && (
                                                <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                                                    <span className="bg-red-100 text-red-800 text-xs font-bold px-2 py-1 rounded-full border border-red-200 transform -rotate-12 shadow-sm">
                                                        AGOTADO
                                                    </span>
                                                </div>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </>
                )}
            </div>

            {/* CARRITO (Igual que antes) */}
            <div className="lg:w-2/5 flex flex-col bg-gray-200 p-4 rounded-lg shadow">
                <div className="flex justify-between items-center mb-3 pb-2 border-b border-gray-300">
                    <h3 className="text-lg font-semibold text-gray-700">Carrito de Compra</h3>
                    {cart.length > 0 && (<Button onClick={() => setCart([])} variant="danger" size="sm" className="px-2 py-1"><Icon icon={Trash2} /> Vaciar Carrito</Button>)}
                </div>
                {cart.length === 0 ? (<p className="text-gray-500 flex-grow flex items-center justify-center">El carrito esta vacio.</p>) : (<div className="overflow-y-auto flex-grow pr-1 space-y-2 mb-3">{cart.map(item => (<div key={item.id} className="bg-white p-2 rounded-md shadow-sm flex justify-between items-center text-sm"><div>
                    <p className="font-medium text-gray-700">{item.name}{item.id === 'VENTA_RAPIDA_ID' ? ` ($${item.sellingPrice.toLocaleString('es-CL')})` : ''}</p>
                    <p className="text-xs text-gray-500">${Math.round(item.sellingPrice).toLocaleString('es-CL')} x {formatNumber(item.quantity, item.soldByWeight)}{item.soldByWeight ? 'kg' : ''}</p>
                </div><div className="flex items-center"><p className="font-semibold text-gray-800 mr-3">${Math.round(item.sellingPrice * item.quantity).toLocaleString('es-CL')}</p><Button variant="ghost" size="sm" onClick={() => removeFromCart(item.id)} className="p-1"><Icon icon={Trash2} className="w-4 h-4 text-red-500" /></Button></div></div>))}</div>)}
                <div className="mt-auto pt-3 border-t border-gray-300 space-y-2"><div className="flex justify-between text-lg font-bold text-gray-800"><span>Monto Total:</span><span>${roundedTotalAmount.toLocaleString('es-CL')}</span></div><Button onClick={onProcessSale} className="w-full mt-2 bg-blue-600 hover:bg-blue-700 text-white" size="lg" disabled={cart.length === 0}>Finalizar y Pagar <Icon icon={DollarSign} /></Button></div>
            </div>
        </div>
    );
};