// src/MainApp.tsx (Con lógica de cierre de modal corregida)
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { ShoppingCart, Package, BarChart3, ClipboardList, LogOut, Briefcase, Settings, Printer, CheckCircle, RotateCcw } from 'lucide-react';

// Contextos y Servicios
import { useAuth } from './contexts/AuthContext';
import { useCashSession } from './contexts/CashSessionContext';
import { useAppContext } from './contexts/AppContext';
import { apiService } from './services/apiService';

// Hooks personalizados para toda la lógica
import { useProducts } from './hooks/useProducts';
import { useCart } from './hooks/useCart';
import { useModalManager } from './hooks/useModalManager';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';

// Tipos
import type { Page, ScanResult } from './types/definitions';

// Vistas y Componentes
import { SalesView } from './views/SalesView';
import { InventoryView } from './views/InventoryView';
import { ReportsView } from './views/ReportsView';
import { OrdersView, type OrdersViewProps } from './views/OrdersView';
import { AvisosCaja } from './components/features/AvisosCaja';
import { CashMovementModal } from './components/features/CashMovementModal';
import { CloseSessionModal } from './components/features/CloseSessionModal';
import { SettingsModal } from './components/features/SettingsModal';
import { CategoryManagerModal } from './components/features/CategoryManagerModal';
import { AdminAuthModal } from './components/features/AdminAuthModal';
import { PaymentMethodModal } from './components/features/PaymentMethodModal';
import { WeightInputModal } from './components/features/WeightInputModal';
import { GenericProductModal } from './components/features/GenericProductModal';
import { TypeCodeModal } from './components/features/TypeCodeModal';
import { SetQuantityModal } from './components/features/SetQuantityModal';
import { BarcodeCaptureModal } from './components/features/BarcodeCaptureModal';
import { ClosingSummary } from './components/features/ClosingSummary';
import { Modal } from './components/ui/Modal';
import { Button } from './components/ui/Button';
import { Icon } from './components/ui/Icon';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { QuantityInputModal } from './components/features/QuantityInputModal';
import { VariantSelectorModal } from './components/features/VariantSelectorModal';
import { AnularVentaModal } from './components/features/AnularVentaModal';

interface PrintResponse { success: boolean; message: string; }
interface NavButtonProps { page: Page; label: string; icon: React.ElementType; current: Page; onClick: (page: Page) => void; disabled?: boolean; }

const NavButton: React.FC<NavButtonProps> = ({ page, label, icon, current, onClick, disabled = false }) => (
    <button
        onClick={() => !disabled && onClick(page)}
        disabled={disabled}
        className={`px-4 py-3 text-sm font-medium flex items-center gap-2 transition-colors duration-200 
            ${disabled
                ? 'text-gray-400 cursor-not-allowed'
                : current === page
                    ? 'text-blue-600 border-b-2 border-blue-600'
                    : 'text-gray-500 hover:text-gray-700'
            }`}
    >
        <Icon icon={icon} />
        {label}
    </button>
);

export const MainApp: React.FC = () => {
    const { user, logout, isAdmin } = useAuth();
    const { session } = useCashSession();
    const { showModal } = useAppContext();

    const productsHook = useProducts();
    const cartHook = useCart();
    const modalHook = useModalManager();

    const [currentPage, setCurrentPage] = useState<Page>('sales');
    // La recepción de facturas vive en Pedidos a Proveedores (D6): esto abre Pedidos en una etapa.
    const [ordersInicial, setOrdersInicial] = useState<OrdersViewProps['inicial']>();
    const [viewMode, setViewMode] = useState<'home' | 'list'>('home'); // Lifted State
    const [currentTime, setCurrentTime] = useState(new Date());
    const [defaultQuantity, setDefaultQuantity] = useState(1);
    const [tecleandoCodigo, setTecleandoCodigo] = useState(false);
    const [anulandoVenta, setAnulandoVenta] = useState(false);

    const [isSessionJustClosed, setIsSessionJustClosed] = useState(false);
    const [finalSummaryData, setFinalSummaryData] = useState<any>(null);
    const [isReprinting, setIsReprinting] = useState(false);
    const initialPrintAttempted = useRef(false);

    // Un código que no se cobra solo ya no es un error sin salida: abre el
    // cuadro con "Producto no encontrado" (o "¿Es …?" si llegó en una factura)
    // para ingresar el precio. Ver product.service.js, scanCode.
    const processScannedCode = useCallback(async (code: string) => {
        try {
            const r = await apiService.get<ScanResult>(`/products/scan/${encodeURIComponent(code)}`);
            if (r.tipo === 'activo' || r.tipo === 'alias') {
                // Lo que se vende por kilo pide el peso, como desde la grilla: si no, entraba 1 kg.
                if (r.producto.soldByWeight) modalHook.openWeightModal(r.producto);
                else cartHook.handleScannedItemToCart(r.producto, defaultQuantity);
                setDefaultQuantity(1);
            } else {
                modalHook.openScanModal({ ...r, code });
            }
        } catch (error: any) {
            showModal("No se pudo leer el código", `${code}: ${error.message}`, 'error');
        }
    }, [defaultQuantity, cartHook.handleScannedItemToCart, modalHook.openScanModal, modalHook.openWeightModal, showModal]);

    useKeyboardShortcuts({
        isSalesView: currentPage === 'sales',
        // Con un cuadro abierto, lo que se escribe no es un escaneo (el motivo de una anulación, un código tecleado).
        isAnyModalOpen: Object.values(modalHook.modals).some(isOpen => isOpen) || tecleandoCodigo || anulandoVenta,
        hasItemsInCart: cartHook.cart.length > 0,
        onScan: processScannedCode,
        onOpenGenericModal: modalHook.openGenericProductModal,
        onOpenSetQuantityModal: modalHook.openSetQuantityModal,
        onOpenPaymentModal: modalHook.openPaymentModal,
    });

    useEffect(() => { const timer = setInterval(() => setCurrentTime(new Date()), 60000); return () => clearInterval(timer); }, []);

    // Si la venta no entró, processSale lanza y el cuadro de pago se queda donde
    // está: antes mostraba «Venta Exitosa» con el vuelto aunque hubiera fallado.
    const handleProcessSale = async (paymentMethod: any, details?: any) => {
        const success = await cartHook.processSale(paymentMethod, details);

        if (success) {
            cartHook.clearCart();
            productsHook.refreshProducts();
            productsHook.setSearchTerm('');
            setViewMode('home'); // Reset view to categories
            // Ya no cerramos el modal automáticamente.
            // El PaymentMethodModal mostrará la pantalla de éxito y el usuario cerrará desde ahí.
        }
    };

    const handleReprintLastReceipt = async () => {
        try {
            const lastSale = await apiService.getLastSale();

            const receiptData = {
                items: lastSale.items.map((item: any) => ({
                    quantity: parseFloat(item.quantity),
                    price_at_sale: parseFloat(item.priceAtSale || item.price_at_sale || 0),
                    product_name: item.productNameCache || item.product?.name || 'Producto',
                    sold_by_weight: item.product?.soldByWeight || false,
                    // Costo real: mandar 0 hacía que el ticket de consumo
                    // interno saliera siempre en $0.
                    cost_price: item.product?.costPrice ?? item.product?.cost_price ?? null
                })),
                total_amount: parseFloat(lastSale.totalAmount || lastSale.total_amount || 0),
                payment_method: lastSale.paymentMethod || lastSale.payment_method || 'efectivo',
                amountPaid: parseFloat(lastSale.amountPaid || lastSale.totalAmount || 0),
                change: parseFloat(lastSale.change || 0),
                sale_id: `R-${lastSale.id.substring(0, 7)}`,
                isReprint: true,
                sale_date: lastSale.saleDate || lastSale.sale_date,
            };

            await apiService.printReceipt(receiptData);
            showModal('Éxito', 'La última boleta ha sido enviada a la impresora.', 'success');
        } catch (error: any) {
            showModal('Error', `No se pudo reimprimir: ${error.message}`, 'error');
        }
    };

    const handleLogoutClick = () => { if (isSessionJustClosed || !session) logout(); else modalHook.openCloseAuthModal(); };
    const handleAuthSuccessForClose = async () => {
        modalHook.closeModal('isCloseAuthModalOpen');
        try {
            await apiService.openCashDrawer('cierre');
        } catch (error: any) {
            console.warn(`Error al intentar abrir la gaveta: ${error.message}`);
            // No mostramos error bloqueante para permitir cerrar caja manualmente si no hay gaveta conectada.
        }
        modalHook.openCashCountModal();
    };
    const handleCountSuccess = (response: any) => { modalHook.closeModal('isCashCountModalOpen'); initialPrintAttempted.current = false; setFinalSummaryData(response); modalHook.openSummaryModal(); };
    const handlePrintSummary = useCallback(async () => { if (!finalSummaryData || isReprinting) return; setIsReprinting(true); try { const response = await apiService.post<PrintResponse>('/print/closing-summary', { summary: finalSummaryData.summary, sessionInfo: { startAmount: session?.startAmount || finalSummaryData.closedSession.startAmount, systemBalance: finalSummaryData.closedSession.currentBalance, closingCashCount: finalSummaryData.closedSession.closingCashCount, difference: finalSummaryData.closedSession.difference }, userInfo: { name: user?.name } }); if (!response.success) { showModal('Aviso de Impresion', `El resumen se guardó, pero no se pudo imprimir: ${response.message}`, 'info'); } } catch (error: any) { showModal('Error de Impresion', `No se pudo conectar con el servicio de impresion: ${error.message}`, 'error'); } finally { setIsReprinting(false); } }, [finalSummaryData, isReprinting, session, user, showModal]);
    useEffect(() => { if (modalHook.modals.isSummaryVisible && finalSummaryData && !initialPrintAttempted.current) { initialPrintAttempted.current = true; handlePrintSummary(); } }, [modalHook.modals.isSummaryVisible, finalSummaryData, handlePrintSummary]);
    const handleContinueInApp = () => { modalHook.closeModal('isSummaryVisible'); setFinalSummaryData(null); setIsSessionJustClosed(true); };
    const handleFinalLogout = () => { modalHook.closeModal('isSummaryVisible'); setFinalSummaryData(null); logout(); };

    const renderPage = () => {
        if (isSessionJustClosed && currentPage === 'sales') {
            return (<div className="p-8 text-center flex flex-col items-center justify-center h-full"> <Icon icon={CheckCircle} className="w-16 h-16 text-green-500 mb-4" /> <h2 className="text-2xl font-bold text-gray-800">Caja Cerrada</h2> <p className="text-gray-600 mt-2">La sección de Ventas está deshabilitada. Inicie una nueva sesión para continuar.</p> </div>);
        }
        if (!session && !isSessionJustClosed) {
            return <div className="p-8 text-center text-gray-600">Cargando sesión...</div>;
        }
        switch (currentPage) {
            case 'sales': return <SalesView
                cart={cartHook.cart}
                setCart={cartHook.setCart}
                products={productsHook.products}
                isLoadingProducts={productsHook.isLoadingProducts}
                onAddProductClick={(product) => {
                    if (product.variants && product.variants.length > 0) {
                        modalHook.openVariantSelectorModal(product);
                    } else if (product.soldByWeight) {
                        modalHook.openWeightModal(product);
                    } else {
                        modalHook.openQuantityInputModal(product);
                    }
                }}
                onProcessSale={modalHook.openPaymentModal}
                currentPage={productsHook.currentPage}
                totalPages={productsHook.totalPages}
                onPageChange={productsHook.onPageChange}
                searchTerm={productsHook.searchTerm}
                setSearchTerm={productsHook.setSearchTerm}
                fetchProducts={productsHook.fetchProducts}
                viewMode={viewMode}
                setViewMode={setViewMode}
                onOpenGenericModal={modalHook.openGenericProductModal}
                onOpenSetQuantityModal={modalHook.openSetQuantityModal}
                onOpenTypeCode={() => setTecleandoCodigo(true)}
            />;
            case 'inventory': return <InventoryView />;
            case 'reports': return <ReportsView />;
            case 'orders': return <OrdersView key={JSON.stringify(ordersInicial ?? {})} inicial={ordersInicial} />;
            case 'recepcion': return <OrdersView key="recepcion" inicial={{ vista: 'purchase', etapa: 'por_recibir' }} />;
            default: return <p>Vista no encontrada</p>;
        }
    };

    return (
        <>

            <PaymentMethodModal
                isOpen={modalHook.modals.isPaymentModalOpen}
                onClose={() => {
                    modalHook.closeModal('isPaymentModalOpen');
                }}
                totalAmount={cartHook.roundedTotalAmount}
                cart={cartHook.cart}
                onProcessSale={handleProcessSale}
                // Sin esto el carro quedaba lleno y se podía cobrar o sacar dos veces.
                onSalidaRegistrada={() => { cartHook.clearCart(); productsHook.refreshProducts(); }}
            />

            <WeightInputModal isOpen={modalHook.modals.isWeightModalOpen} onClose={() => modalHook.closeModal('isWeightModalOpen')} product={modalHook.productToWeigh} onConfirm={cartHook.addWeightedItemToCart} />
            <QuantityInputModal isOpen={modalHook.modals.isQuantityInputModalOpen} onClose={() => modalHook.closeModal('isQuantityInputModalOpen')} product={modalHook.productToAdd} onConfirm={(product, qty) => cartHook.handleCartUpdate(product, qty)} />
            
            <VariantSelectorModal 
                isOpen={modalHook.modals.isVariantSelectorModalOpen} 
                onClose={() => modalHook.closeModal('isVariantSelectorModalOpen')} 
                product={modalHook.productToSelectVariant} 
                onSelectVariant={(product, variant) => {
                    // Crea un producto "ficticio" que representa esta variante para el carrito
                    const variantProduct: any = {
                        ...product,
                        id: `${product.id}_${variant.id}`,
                        productId: product.id,
                        name: `${product.name} (${variant.variantName})`,
                        sellingPrice: variant.price,
                        variantId: variant.id,
                        variantName: variant.variantName
                    };
                    modalHook.openQuantityInputModal(variantProduct);
                }} 
            />

            <TypeCodeModal isOpen={tecleandoCodigo} onClose={() => setTecleandoCodigo(false)} onCode={processScannedCode} />
            <AnularVentaModal isOpen={anulandoVenta} onClose={() => { setAnulandoVenta(false); productsHook.refreshProducts(); }} />
            <GenericProductModal
                isOpen={modalHook.modals.isGenericProductModalOpen}
                onClose={() => modalHook.closeModal('isGenericProductModalOpen')}
                onAdd={cartHook.addGenericProductToCart}
                escaneo={modalHook.escaneo}
                onAddScanned={(escaneo, precio, noEsEsto) => {
                    cartHook.addScannedItemToCart(escaneo, precio, defaultQuantity, noEsEsto);
                    setDefaultQuantity(1);
                }}
                onScan={processScannedCode}
            />
            <SetQuantityModal isOpen={modalHook.modals.isSetQuantityModalOpen} onClose={() => modalHook.closeModal('isSetQuantityModalOpen')} onConfirm={(q) => { setDefaultQuantity(q); modalHook.closeModal('isSetQuantityModalOpen'); modalHook.openBarcodeCaptureModal(); }} />
            <BarcodeCaptureModal isOpen={modalHook.modals.isBarcodeCaptureModalOpen} onClose={() => { modalHook.closeModal('isBarcodeCaptureModalOpen'); setDefaultQuantity(1); }} onBarcodeScanned={(barcode) => { processScannedCode(barcode); modalHook.closeModal('isBarcodeCaptureModalOpen'); }} />

            <CashMovementModal isOpen={modalHook.modals.isCashModalOpen} onClose={() => modalHook.closeModal('isCashModalOpen')} />
            <SettingsModal isOpen={modalHook.modals.isSettingsModalOpen} onClose={() => modalHook.closeModal('isSettingsModalOpen')} />
            <CategoryManagerModal isOpen={modalHook.modals.isCategoryManagerModalOpen} onClose={() => modalHook.closeModal('isCategoryManagerModalOpen')} />

            <AdminAuthModal isOpen={modalHook.modals.isCloseAuthModalOpen} onClose={() => modalHook.closeModal('isCloseAuthModalOpen')} onSuccess={handleAuthSuccessForClose} title="Autorización para Cierre de Caja" />
            <CloseSessionModal isOpen={modalHook.modals.isCashCountModalOpen} onClose={() => modalHook.closeModal('isCashCountModalOpen')} onSuccess={handleCountSuccess} />
            <AdminAuthModal isOpen={modalHook.modals.isSettingsAuthModalOpen} onClose={() => modalHook.closeModal('isSettingsAuthModalOpen')} onSuccess={() => { modalHook.closeModal('isSettingsAuthModalOpen'); modalHook.openSettingsModal(); }} />

            <Modal isOpen={modalHook.modals.isSummaryVisible} title="Resumen de Cierre de Caja" size="2xl" onClose={handleContinueInApp}>
                {finalSummaryData && (
                    <ClosingSummary
                        summary={finalSummaryData.summary}
                        sessionInfo={{
                            startAmount: session?.startAmount || finalSummaryData.closedSession.startAmount,
                            systemBalance: finalSummaryData.closedSession.currentBalance,
                            closingCashCount: finalSummaryData.closedSession.closingCashCount,
                            difference: finalSummaryData.closedSession.difference,
                        }}
                        onPrint={handlePrintSummary}
                        onContinue={handleContinueInApp}
                        onLogout={handleFinalLogout}
                        isPrinting={isReprinting}
                    />
                )}
            </Modal>

            <div className="flex flex-col h-screen bg-gray-100 font-sans antialiased">
                <header className="bg-white shadow-sm px-4 py-2 flex items-center justify-between z-10">
                    <div className="flex items-center gap-4">
                        <h1 className="text-xl font-bold text-gray-800">POS Panchita</h1>
                        <div className="text-xs text-gray-500"><p>Usuario: <strong>{user?.name}</strong> · {user?.role === 'admin' ? 'Administrador' : user?.role === 'cajero' ? 'Cajero' : user?.role}</p><p>{currentTime.toLocaleDateString('es-CL')} {currentTime.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</p></div>
                        {/* K5: el efectivo y las ventas del turno no se muestran en la pantalla de la caja, ni al
                            admin (20/10, decidido por el usuario): cualquiera que mire la pantalla los vería. */}
                        {isSessionJustClosed && <div className="bg-yellow-100 text-yellow-800 text-xs font-bold px-3 py-1 rounded-full">CAJA CERRADA</div>}
                    </div>
                    <div className="flex items-center space-x-2">
                        <Button onClick={modalHook.openCashModal} variant="secondary" size="sm" disabled={!session || isSessionJustClosed}><Icon icon={Briefcase} /> Gestionar Caja</Button>
                        <Button onClick={handleReprintLastReceipt} variant="secondary" size="sm" disabled={!session || isSessionJustClosed}><Icon icon={Printer} /> Reimprimir Ultima</Button>
                        <Button onClick={() => setAnulandoVenta(true)} variant="secondary" size="sm" disabled={!session || isSessionJustClosed}><Icon icon={RotateCcw} /> Anular venta</Button>
                        <Button onClick={modalHook.openSettingsAuthModal} variant="secondary" size="sm" disabled={!isAdmin}><Icon icon={Settings} /> Configuracion</Button>
                        <Button onClick={handleLogoutClick} variant="danger" size="sm">
                            <Icon icon={LogOut} />
                            {isSessionJustClosed || !session ? 'Salir del Sistema' : 'Cerrar Caja'}
                        </Button>
                    </div>
                </header>
                {/* S4, Pr, Rev: el aviso de arriba de la caja. */}
                <AvisosCaja onIrAPorRecibir={() => { setOrdersInicial({ vista: 'purchase', etapa: 'por_recibir' }); setCurrentPage('orders'); }} />
                <nav className="bg-white px-4 border-b border-gray-200 flex justify-center items-center">
                    <div className="flex items-center">
                        <NavButton page="sales" label="Venta" icon={ShoppingCart} current={currentPage} onClick={setCurrentPage} disabled={isSessionJustClosed || !session} />
                        <NavButton page="inventory" label="Inventario" icon={Package} current={currentPage} onClick={setCurrentPage} />
                        <NavButton page="orders" label="Pedidos" icon={ClipboardList} current={currentPage === 'recepcion' ? 'orders' : currentPage} onClick={(p) => { setOrdersInicial(undefined); setCurrentPage(p); }} />
                        <NavButton page="reports" label="Reportes" icon={BarChart3} current={currentPage} onClick={setCurrentPage} />
                    </div>
                </nav>
                {/* B3: si una pantalla falla, las demás siguen. */}
                <main className="flex-1 overflow-hidden"><ErrorBoundary key={currentPage} pantalla={currentPage}>{renderPage()}</ErrorBoundary></main>
            </div>
        </>
    );
};