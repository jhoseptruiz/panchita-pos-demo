// src/views/LoginView.tsx
import React, { useState, useEffect } from 'react';
import { BarChart3, Barcode, AlertTriangle } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useAppContext } from '../contexts/AppContext';
import { apiService } from '../services/apiService';
import { Input } from '../components/ui/Input';
import { Button } from '../components/ui/Button';
import { Icon } from '../components/ui/Icon';
import { CreateUserModal } from '../components/features/CreateUserModal';
import { ReportsLoginModal } from '../components/features/ReportsLoginModal';
import type { User } from '../types/definitions'; // <-- 1. Importamos el tipo User

// --- 2. CREAMOS LA INTERFAZ PARA LA RESPUESTA DEL LOGIN ---
import { normalizeRut, formatRutWithDots } from '../utils/rutFormatter';

interface LoginResponse {
    token: string;
    user: User;
}

export const LoginView: React.FC = () => {
    const { login } = useAuth();
    const { showModal } = useAppContext();
    const [rut, setRut] = useState('');
    const [password, setPassword] = useState('');
    const [isLoading, setIsLoading] = useState(false);
    const [isCreateUserModalOpen, setIsCreateUserModalOpen] = useState(false);
    const [isReportsLoginModalOpen, setIsReportsLoginModalOpen] = useState(false);
    const [activeSessionInfo, setActiveSessionInfo] = useState<{ isActive: boolean, employeeName?: string, employeeRut?: string, startTime?: string } | null>(null);
    const [isResuming, setIsResuming] = useState(false);

    useEffect(() => {
        const fetchSessionStatus = async () => {
            try {
                const data = await apiService.get<{ isActive: boolean, employeeName?: string, employeeRut?: string, startTime?: string }>('/auth/session-status');
                if (data.isActive) {
                    setActiveSessionInfo(data);
                }
            } catch (error) {
                console.error("Failed to fetch session status", error);
            }
        };
        fetchSessionStatus();
    }, []);

    const executeBarcodeLogin = async (rawCode: string) => {
        const cleanCode = rawCode.replace(/[*'\s]/g, '').trim();
        if (!cleanCode || isLoading) return;
        setIsLoading(true);
        try {
            const forceClose = activeSessionInfo ? !isResuming : false;
            const { token, user } = await apiService.post<LoginResponse>('/auth/login', { barcode: cleanCode, forceCloseActive: forceClose });
            login(token, user);
        } catch (error: any) {
            // K7: si la caja está abierta a nombre de otra cajera, el servidor
            // explica quién puede seguir ese turno; eso no es un código inválido.
            const mensaje = /caja está abierta/.test(error?.message || '') ? error.message
                : 'El código de barras no es válido o el usuario está inactivo.';
            showModal('Error de Autenticación', mensaje, 'error');
        } finally {
            setIsLoading(false);
        }
    };

    useEffect(() => {
        let barcodeBuffer = '';
        let scanTimer: NodeJS.Timeout | null = null;
        let lastCharTime = Date.now();

        const handleKeyDown = (e: KeyboardEvent) => {
            if (isCreateUserModalOpen || isReportsLoginModalOpen) return;

            const now = Date.now();
            const timeDiff = now - lastCharTime;
            lastCharTime = now;

            // Si pasa más de 100ms entre teclas, reseteamos el buffer a menos que sea un scanner rápido
            if (timeDiff > 100 && e.key !== 'Enter') {
                barcodeBuffer = '';
            }

            if (e.key === 'Enter') {
                if (scanTimer) clearTimeout(scanTimer);
                const scanned = barcodeBuffer.trim();
                barcodeBuffer = '';
                if (scanned.length >= 4) {
                    e.preventDefault();
                    // Si el foco estaba en un input, limpiamos la entrada
                    const target = e.target as HTMLInputElement;
                    if (target && target.value) {
                        target.value = '';
                    }
                    executeBarcodeLogin(scanned);
                }
                return;
            }

            if (e.key.length > 1) return;

            barcodeBuffer += e.key;
            if (scanTimer) clearTimeout(scanTimer);
            scanTimer = setTimeout(() => {
                // Si el código acumulado parece un código de barras de usuario (empieza con U o tiene dígitos)
                const candidate = barcodeBuffer.replace(/[*'\s]/g, '').trim();
                if (candidate.length >= 8 && (candidate.startsWith('U') || candidate.startsWith('175'))) {
                    executeBarcodeLogin(candidate);
                    barcodeBuffer = '';
                }
            }, 120);
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => { window.removeEventListener('keydown', handleKeyDown); if (scanTimer) clearTimeout(scanTimer); };
    }, [login, showModal, isLoading, isCreateUserModalOpen, isReportsLoginModalOpen, activeSessionInfo, isResuming]);

    const handleManualLogin = async (e: React.FormEvent) => {
        e.preventDefault();

        // Si el usuario no ingresó contraseña pero el RUT parece un código de barras escaneado
        const trimmedRut = rut.replace(/[*'\s]/g, '').trim();
        if (!password && (trimmedRut.startsWith('U') || trimmedRut.length >= 8)) {
            setRut('');
            executeBarcodeLogin(trimmedRut);
            return;
        }

        setIsLoading(true);
        try {
            const rawRut = isResuming && activeSessionInfo?.employeeRut ? activeSessionInfo.employeeRut : rut;
            const payloadRut = normalizeRut(rawRut);
            const forceClose = activeSessionInfo ? !isResuming : false;

            const { token, user } = await apiService.post<LoginResponse>('/auth/login', {
                rut: payloadRut,
                password,
                forceCloseActive: forceClose
            });
            login(token, user);
        } catch (error: any) {
            showModal('Error de Autenticación', error.message, 'error');
        } finally {
            setIsLoading(false);
        }
    };

    return (
        <>
            <CreateUserModal isOpen={isCreateUserModalOpen} onClose={() => setIsCreateUserModalOpen(false)} onSuccess={() => setIsCreateUserModalOpen(false)} />
            <ReportsLoginModal isOpen={isReportsLoginModalOpen} onClose={() => setIsReportsLoginModalOpen(false)} />
            <div className="flex items-center justify-center h-screen bg-gray-200">
                <div className="w-full max-w-md p-8 space-y-6 bg-white rounded-lg shadow-md relative">
                    <div className="absolute top-4 right-4 flex items-center gap-2 text-xs text-green-600 bg-green-100 px-2 py-1 rounded-full"><Icon icon={Barcode} className="w-4 h-4" /><span>Lector Activo</span></div>
                    <h2 className="text-2xl font-bold text-center text-gray-800">Iniciar Sesión</h2>
                    <p className="text-center text-gray-500 text-sm">Ingresa tus credenciales o escanea tu código de barras para acceder.</p>

                    {activeSessionInfo && !isResuming && (
                        <div className="bg-orange-50 border border-orange-200 rounded-lg p-4 mb-4">
                            <div className="flex flex-col items-center gap-2 text-center">
                                <Icon icon={AlertTriangle} className="text-orange-500 w-8 h-8" />
                                <div>
                                    <h4 className="text-orange-800 font-bold text-lg">¡Turno Abierto Detectado!</h4>
                                    <p className="text-orange-700 text-sm mt-1">
                                        <strong>{activeSessionInfo.employeeName}</strong> dejó la caja abierta a las {new Date(activeSessionInfo.startTime || '').toLocaleTimeString('es-CL')}.
                                    </p>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => setIsResuming(true)}
                                    className="mt-3 w-full bg-orange-500 hover:bg-orange-600 text-white font-bold py-2 px-4 rounded-lg transition-colors"
                                >
                                    Continuar Turno de {activeSessionInfo.employeeName}
                                </button>
                                <p className="text-xs text-orange-600 mt-2 font-medium">
                                    O inicia sesión normalmente abajo para reemplazar este turno.
                                </p>
                            </div>
                        </div>
                    )}

                    {isResuming ? (
                        <form className="space-y-6" onSubmit={handleManualLogin}>
                            <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 text-center">
                                <p className="text-sm text-blue-800 font-medium">Continuando turno como:</p>
                                <p className="text-lg text-blue-900 font-bold">{activeSessionInfo?.employeeName}</p>
                            </div>
                            <Input
                                label="Contraseña"
                                id="password"
                                type="password"
                                value={password}
                                onChange={(e) => setPassword(e.target.value)}
                                required
                                autoFocus
                            />
                            <div className="flex gap-3">
                                <Button
                                    type="button"
                                    onClick={() => { setIsResuming(false); setPassword(''); }}
                                    className="w-1/3 !bg-gray-200 !text-gray-700 hover:!bg-gray-300"
                                >
                                    Cancelar
                                </Button>
                                <Button type="submit" className="w-2/3" size="lg" disabled={isLoading}>
                                    {isLoading ? 'Ingresando...' : 'Reanudar Turno'}
                                </Button>
                            </div>
                        </form>
                    ) : (
                        <form className="space-y-6" onSubmit={handleManualLogin}>
                            <Input label="RUT" id="rut" type="text" value={rut} onChange={(e) => setRut(formatRutWithDots(e.target.value))} placeholder="12.345.678-9" required />
                            <Input label="Contraseña" id="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
                            <Button type="submit" className="w-full" size="lg" disabled={isLoading}>{isLoading ? 'Ingresando...' : 'Ingresar'}</Button>
                        </form>
                    )}
                    <div className="text-center border-t pt-4 space-y-2">
                        <button type="button" onClick={(e) => { e.preventDefault(); e.stopPropagation(); setIsReportsLoginModalOpen(true); }} className="text-sm font-medium text-gray-600 hover:text-blue-600 hover:underline flex items-center justify-center w-full gap-2"><Icon icon={BarChart3} /> Revisar reportes (solo administradores)</button>
                        <button type="button" onClick={(e) => { e.preventDefault(); e.stopPropagation(); setIsCreateUserModalOpen(true); }} className="text-sm font-medium text-blue-600 hover:underline">Crear nueva cuenta (solo administradores)</button>
                    </div>
                </div>
            </div>
        </>
    );
};