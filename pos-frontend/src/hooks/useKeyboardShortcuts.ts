// src/hooks/useKeyboardShortcuts.ts
import { useEffect } from 'react';

interface ShortcutParams {
    isSalesView: boolean;
    isAnyModalOpen: boolean;
    hasItemsInCart: boolean;
    onScan: (code: string) => void;
    onOpenGenericModal: () => void;
    onOpenSetQuantityModal: () => void;
    onOpenPaymentModal: () => void;
}

export function useKeyboardShortcuts({
    isSalesView,
    isAnyModalOpen,
    hasItemsInCart,
    onScan,
    onOpenGenericModal,
    onOpenSetQuantityModal,
    onOpenPaymentModal,
}: ShortcutParams) {

    useEffect(() => {
        let scanBuffer = '';
        let scanTimer: NodeJS.Timeout | null = null;

        const handleGlobalKeyDown = (e: KeyboardEvent) => {
            // Si no estamos en la vista de ventas, los atajos globales (escáner incluido) deben estar desactivados.
            if (!isSalesView) return;

            // Si hay algún modal abierto, no hacemos nada.
            if (isAnyModalOpen) return;

            // Si el foco está en un input, no hacemos nada.
            const target = e.target as HTMLElement;
            if (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;

            // Atajo para producto genérico (Shift Derecho)
            if (e.key === 'Shift' && e.location === KeyboardEvent.DOM_KEY_LOCATION_RIGHT) {
                e.preventDefault();
                onOpenGenericModal();
                return;
            }

            // Atajo para establecer cantidad (X)
            if (e.key.toLowerCase() === 'x') {
                e.preventDefault();
                onOpenSetQuantityModal();
                return;
            }

            // Atajo para pagar o escanear (Enter)
            if (e.key === 'Enter') {
                e.preventDefault();
                if (scanTimer) clearTimeout(scanTimer);

                if (scanBuffer.length > 2) { // Si hay algo en el buffer, es un escaneo
                    onScan(scanBuffer);
                } else if (hasItemsInCart) { // Si no hay buffer pero hay items, es para pagar
                    onOpenPaymentModal();
                }
                // Removed Quick Sale trigger on Enter as per user request

                scanBuffer = ''; // Limpiamos el buffer
                return;
            }

            // Lógica del buffer del escáner
            if (e.key.length > 1) return; // Ignorar teclas como 'Shift', 'Control', etc.

            scanBuffer += e.key;
            if (scanTimer) clearTimeout(scanTimer);

            scanTimer = setTimeout(() => {
                if (scanBuffer.length > 2) {
                    onScan(scanBuffer);
                }
                scanBuffer = '';
            }, 100); // 100ms es un buen tiempo para un escáner
        };

        window.addEventListener('keydown', handleGlobalKeyDown);

        return () => {
            window.removeEventListener('keydown', handleGlobalKeyDown);
            if (scanTimer) clearTimeout(scanTimer);
        };
    }, [isSalesView, isAnyModalOpen, hasItemsInCart, onScan, onOpenGenericModal, onOpenSetQuantityModal, onOpenPaymentModal]);
}