// src/hooks/useModalManager.ts
import { useState } from 'react';
import type { Product, Escaneo } from '../types/definitions';

// Un objeto que contiene todos los posibles estados de los modales.
// Esto nos permite tener un control centralizado.
const initialModalState = {
    isPaymentModalOpen: false,
    isWeightModalOpen: false,
    isGenericProductModalOpen: false,
    isSetQuantityModalOpen: false,
    isCashModalOpen: false,
    isSettingsModalOpen: false,
    isSettingsAuthModalOpen: false,
    isCloseAuthModalOpen: false,
    isCashCountModalOpen: false,
    isSummaryVisible: false,
    isBarcodeCaptureModalOpen: false,
    isQuantityInputModalOpen: false,
    isCategoryManagerModalOpen: false,
    isVariantSelectorModalOpen: false,
};

export function useModalManager() {
    const [modals, setModals] = useState(initialModalState);
    const [productToWeigh, setProductToWeigh] = useState<Product | null>(null);
    const [productToAdd, setProductToAdd] = useState<Product | null>(null);
    const [productToSelectVariant, setProductToSelectVariant] = useState<Product | null>(null);

    // Funciones para abrir cada modal de forma explícita
    const openPaymentModal = () => setModals(prev => ({ ...prev, isPaymentModalOpen: true }));
    const openWeightModal = (product: Product) => {
        setProductToWeigh(product);
        setModals(prev => ({ ...prev, isWeightModalOpen: true }));
    };
    const openQuantityInputModal = (product: Product) => {
        setProductToAdd(product);
        setModals(prev => ({ ...prev, isQuantityInputModalOpen: true }));
    };
    const openVariantSelectorModal = (product: Product) => {
        setProductToSelectVariant(product);
        setModals(prev => ({ ...prev, isVariantSelectorModalOpen: true }));
    };
    // El mismo cuadro sirve para la Venta Rápida de siempre (Shift derecho,
    // sin escaneo) y para lo que se escaneó y no se cobra solo.
    const [escaneo, setEscaneo] = useState<Escaneo | null>(null);
    const openGenericProductModal = () => {
        setEscaneo(null);
        setModals(prev => ({ ...prev, isGenericProductModalOpen: true }));
    };
    const openScanModal = (e: Escaneo) => {
        setEscaneo(e);
        setModals(prev => ({ ...prev, isGenericProductModalOpen: true }));
    };
    const openSetQuantityModal = () => setModals(prev => ({ ...prev, isSetQuantityModalOpen: true }));

    // Función genérica para cerrar cualquier modal
    const closeModal = (modalName: keyof typeof initialModalState) => {
        setModals(prev => ({ ...prev, [modalName]: false }));
        if (modalName === 'isWeightModalOpen') setProductToWeigh(null);
        if (modalName === 'isQuantityInputModalOpen') setProductToAdd(null);
        if (modalName === 'isVariantSelectorModalOpen') setProductToSelectVariant(null);
        if (modalName === 'isGenericProductModalOpen') setEscaneo(null);
    };

    const openCashModal = () => setModals(prev => ({ ...prev, isCashModalOpen: true }));
    const openSettingsModal = () => setModals(prev => ({ ...prev, isSettingsModalOpen: true }));
    const openSettingsAuthModal = () => setModals(prev => ({ ...prev, isSettingsAuthModalOpen: true }));
    const openCloseAuthModal = () => setModals(prev => ({ ...prev, isCloseAuthModalOpen: true }));
    const openCashCountModal = () => setModals(prev => ({ ...prev, isCashCountModalOpen: true }));
    const openSummaryModal = () => setModals(prev => ({ ...prev, isSummaryVisible: true }));
    const openBarcodeCaptureModal = () => setModals(prev => ({ ...prev, isBarcodeCaptureModalOpen: true }));
    const openCategoryManagerModal = () => setModals(prev => ({ ...prev, isCategoryManagerModalOpen: true }));

    // Función para cerrar todos los modales a la vez
    const closeAllModals = () => { setModals(initialModalState); setEscaneo(null); };

    return {
        modals,
        productToWeigh,
        productToAdd,
        productToSelectVariant,
        escaneo,
        openScanModal,
        openPaymentModal,
        openWeightModal,
        openQuantityInputModal,
        openVariantSelectorModal,
        openGenericProductModal,
        openSetQuantityModal,
        openCashModal,
        openSettingsModal,
        openSettingsAuthModal,
        openCloseAuthModal,
        openCashCountModal,
        openSummaryModal,
        openBarcodeCaptureModal,
        openCategoryManagerModal,
        closeModal,
        closeAllModals,
    };
}