// src/components/features/AdminAuthModal.tsx

import React, { useState, useEffect, useCallback } from 'react';
import { Modal } from '../ui/Modal';
import { Input } from '../ui/Input';
import { Button } from '../ui/Button';
import { useAppContext } from '../../contexts/AppContext';
import { apiService } from '../../services/apiService';
import { normalizeRut, formatRutWithDots } from '../../utils/rutFormatter';

/** Lo que se ingresó para autorizar: algunas acciones lo reenvían al backend (D7, pago con efectivo de la caja). */
export interface CredencialesAdmin { adminRut?: string; adminPassword?: string; adminBarcode?: string }

interface AdminAuthModalProps {
    isOpen: boolean;
    onClose: () => void;
    onSuccess: (credenciales: CredencialesAdmin) => void;
    title?: string;
    description?: string;
    // Para abrirla encima de otro modal.
    wrapperClassName?: string;
}

export const AdminAuthModal: React.FC<AdminAuthModalProps> = ({
    isOpen,
    onClose,
    onSuccess,
    title = "Acceso Restringido",
    description = "Esta acción requiere autorización de un administrador.",
    wrapperClassName
}) => {
    const { showModal } = useAppContext();
    const [adminRut, setAdminRut] = useState('');
    const [adminPassword, setAdminPassword] = useState('');
    const [isLoading, setIsLoading] = useState(false);

    useEffect(() => {
        if (isOpen) {
            setAdminRut('');
            setAdminPassword('');
            setIsLoading(false);
        }
    }, [isOpen]);

    const performSubmit = useCallback(async (payload: CredencialesAdmin) => {
        if (isLoading) return;
        setIsLoading(true);
        try {
            await apiService.post('/employees/verify-admin', payload);
            onSuccess(payload);
        } catch(error: any) {
            showModal('Acceso Denegado', error.message || 'Credenciales de administrador no válidas', 'error');
        } finally {
            setIsLoading(false);
        }
    }, [isLoading, onSuccess, showModal]);

    // Captura global de código de barras (incluso si está enfocado dentro de un input)
    useEffect(() => {
        if (!isOpen) return;

        let barcodeBuffer = '';
        let scanTimer: NodeJS.Timeout | null = null;
        let lastCharTime = Date.now();

        const handleKeyDown = (e: KeyboardEvent) => {
            const now = Date.now();
            const timeDiff = now - lastCharTime;
            lastCharTime = now;

            if (timeDiff > 100 && e.key !== 'Enter') {
                barcodeBuffer = '';
            }

            if (e.key === 'Enter') {
                if (scanTimer) clearTimeout(scanTimer);
                const scanned = barcodeBuffer.replace(/[*'\s]/g, '').trim();
                barcodeBuffer = '';
                if (scanned.length >= 4) {
                    e.preventDefault();
                    setAdminRut('');
                    setAdminPassword('');
                    performSubmit({ adminBarcode: scanned });
                }
                return;
            }

            if (e.key.length > 1) return;

            barcodeBuffer += e.key;
            if (scanTimer) clearTimeout(scanTimer);
            scanTimer = setTimeout(() => {
                const candidate = barcodeBuffer.replace(/[*'\s]/g, '').trim();
                if (candidate.length >= 8 && (candidate.startsWith('U') || candidate.startsWith('175'))) {
                    setAdminRut('');
                    setAdminPassword('');
                    performSubmit({ adminBarcode: candidate });
                    barcodeBuffer = '';
                }
            }, 120);
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => {
            window.removeEventListener('keydown', handleKeyDown);
            if (scanTimer) clearTimeout(scanTimer);
        };
    }, [isOpen, performSubmit]);

    const handleManualSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        const trimmedRut = adminRut.replace(/[*'\s]/g, '').trim();
        if (!adminPassword && (trimmedRut.startsWith('U') || trimmedRut.length >= 8)) {
            performSubmit({ adminBarcode: trimmedRut });
            return;
        }
        performSubmit({ adminRut: normalizeRut(adminRut), adminPassword });
    };

    return (
        <Modal 
            isOpen={isOpen} 
            onClose={onClose} 
            title={title}
            wrapperClassName={wrapperClassName}
            footer={
                <div className="flex w-full justify-between">
                    <Button variant="secondary" onClick={onClose}>Cancelar</Button>
                    <Button type="submit" form="admin-auth-form" disabled={isLoading}>
                        {isLoading ? 'Verificando...' : 'Autorizar'}
                    </Button>
                </div>
            }
        >
            <form id="admin-auth-form" onSubmit={handleManualSubmit} className="space-y-4">
                <p className="text-center text-gray-600">{description}</p>
                <p className="text-xs text-center text-blue-600 font-semibold bg-blue-50 p-2 rounded-lg border border-blue-200">
                    Puede escribir RUT y contraseña, o escanear con la lectora el código de barras del administrador.
                </p>
                <Input
                    label="RUT del Administrador"
                    value={adminRut}
                    onChange={e => setAdminRut(formatRutWithDots(e.target.value))}
                    placeholder="12.345.678-9 o escanee código de barras"
                />
                <Input
                    label="Contraseña del Administrador"
                    type="password"
                    value={adminPassword}
                    onChange={e => setAdminPassword(e.target.value)}
                    placeholder="••••••••"
                />
            </form>
        </Modal>
    );
};