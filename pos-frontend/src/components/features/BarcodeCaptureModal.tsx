// src/components/features/BarcodeCaptureModal.tsx

import React, { useEffect } from 'react';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { ScanLine } from 'lucide-react';

interface BarcodeCaptureModalProps {
    isOpen: boolean;
    onClose: () => void;
    onBarcodeScanned: (barcode: string) => void;
}

export const BarcodeCaptureModal: React.FC<BarcodeCaptureModalProps> = ({ isOpen, onClose, onBarcodeScanned }) => {

    const bufferRef = React.useRef('');
    const timerRef = React.useRef<NodeJS.Timeout | null>(null);

    useEffect(() => {
        if (!isOpen) {
            bufferRef.current = '';
            if (timerRef.current) clearTimeout(timerRef.current);
            return;
        }

        const handleKeyDown = (e: KeyboardEvent) => {
            const isInput = ['INPUT', 'TEXTAREA'].includes((e.target as HTMLElement).tagName);
            if (isInput) return;

            if (e.key === 'Enter') {
                if (timerRef.current) clearTimeout(timerRef.current);
                if (bufferRef.current.length > 3) {
                    onBarcodeScanned(bufferRef.current);
                    onClose();
                }
                bufferRef.current = '';
                return;
            }

            if (e.key.length > 1) return;

            bufferRef.current += e.key;

            if (timerRef.current) clearTimeout(timerRef.current);

            // Si pasan 100ms sin tipear, procesamos o limpiamos
            timerRef.current = setTimeout(() => {
                if (bufferRef.current.length > 3) {
                    onBarcodeScanned(bufferRef.current);
                    onClose();
                }
                bufferRef.current = '';
            }, 100);
        };

        window.addEventListener('keydown', handleKeyDown);

        return () => {
            window.removeEventListener('keydown', handleKeyDown);
            if (timerRef.current) clearTimeout(timerRef.current);
        };
    }, [isOpen, onBarcodeScanned, onClose]);

    return (
        <Modal
            isOpen={isOpen}
            onClose={onClose}
            title="Esperando Código de Barras"
            wrapperClassName="z-[70]" // z-index alto para superponerse
        >
            <div className="text-center p-4">
                <Icon icon={ScanLine} className="w-16 h-16 text-blue-500 mx-auto mb-4 animate-pulse" />
                <h3 className="text-lg font-medium text-gray-800">Por favor, escanee el código ahora.</h3>
                <p className="text-sm text-gray-500 mt-2">
                    El sistema está escuchando al lector de códigos de barras.
                </p>
                <div className="mt-6">
                    <Button variant="secondary" onClick={onClose}>
                        Cancelar
                    </Button>
                </div>
            </div>
        </Modal>
    );
};