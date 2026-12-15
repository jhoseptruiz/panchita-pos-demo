// src/components/features/ReportsLoginModal.tsx
import React, { useState, useEffect, useCallback } from 'react';
import { Modal } from '../ui/Modal';
import { Input } from '../ui/Input';
import { Button } from '../ui/Button';
import { useAppContext } from '../../contexts/AppContext';
import { useAuth } from '../../contexts/AuthContext';
import { apiService } from '../../services/apiService';
import { normalizeRut, formatRutWithDots } from '../../utils/rutFormatter';
import type { User } from '../../types/definitions';

interface LoginResponse {
    token: string;
    user: User;
}

interface ReportsLoginModalProps { 
    isOpen: boolean; 
    onClose: () => void; 
}

export const ReportsLoginModal: React.FC<ReportsLoginModalProps> = ({ isOpen, onClose }) => {
    const { showModal } = useAppContext();
    const auth = useAuth();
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

    const performLogin = useCallback(async (payload: { rut?: string; password?: string; barcode?: string }) => {
        if (isLoading) return;
        setIsLoading(true);
        try {
            const { token, user } = await apiService.post<LoginResponse>('/auth/login', payload);
            
            if (user.role !== 'admin') { 
                throw new Error('El acceso a esta sección es solo para administradores.'); 
            }
            auth.enterReportsOnlyMode(token, user);
            onClose();
        } catch(error: any) {
            showModal('Acceso Denegado', error.message || 'Credenciales de administrador no válidas', 'error');
        } finally {
            setIsLoading(false);
        }
    }, [isLoading, auth, onClose, showModal]);

    // Listener de escáner de código de barras para Reportes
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
                    performLogin({ barcode: scanned });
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
                    performLogin({ barcode: candidate });
                    barcodeBuffer = '';
                }
            }, 120);
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => {
            window.removeEventListener('keydown', handleKeyDown);
            if (scanTimer) clearTimeout(scanTimer);
        };
    }, [isOpen, performLogin]);

    const handleManualSubmit = (e: React.FormEvent) => { 
        e.preventDefault(); 
        const trimmedRut = adminRut.replace(/[*'\s]/g, '').trim();
        if (!adminPassword && (trimmedRut.startsWith('U') || trimmedRut.length >= 8)) {
            performLogin({ barcode: trimmedRut });
            return;
        }
        performLogin({ rut: normalizeRut(adminRut), password: adminPassword }); 
    };

    return (
        <Modal 
            isOpen={isOpen} 
            onClose={onClose} 
            title="Acceso a reportes (solo administradores)" 
            footer={
                <div className="flex w-full justify-between">
                    <Button variant="secondary" onClick={onClose}>Cancelar</Button>
                    <Button type="submit" form="reports-login-form" disabled={isLoading}>
                        {isLoading ? 'Verificando...' : 'Acceder'}
                    </Button>
                </div>
            }
        >
            <form id="reports-login-form" onSubmit={handleManualSubmit} className="space-y-4">
                <p className="text-center text-gray-600">Esta sección requiere autorización de un administrador.</p>
                <p className="text-xs text-center text-blue-600 font-semibold bg-blue-50 p-2 rounded-lg border border-blue-200">
                    Puede ingresar RUT y contraseña, o escanear con la lectora el código de barras del administrador.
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