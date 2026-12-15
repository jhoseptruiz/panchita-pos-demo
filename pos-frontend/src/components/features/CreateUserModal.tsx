// src/components/features/CreateUserModal.tsx

import React, { useState, useEffect, useCallback } from 'react';
import { Modal } from '../ui/Modal';
import { Input } from '../ui/Input';
import { Button } from '../ui/Button';
import { Select } from '../ui/Select';
import { useAppContext } from '../../contexts/AppContext';
import { apiService } from '../../services/apiService';
import { BarcodeCaptureModal } from './BarcodeCaptureModal';
import { Icon } from '../ui/Icon';
import { ScanLine, UserPlus, Users, Printer, ShieldAlert } from 'lucide-react';
import { normalizeRut, formatRutWithDots } from '../../utils/rutFormatter';

interface EmployeeItem {
    id: string;
    firstName: string;
    lastName?: string;
    rut: string;
    role: string;
    isActive: boolean;
}

interface CreateUserModalProps {
    isOpen: boolean;
    onClose: () => void;
    onSuccess: () => void;
}

export const CreateUserModal: React.FC<CreateUserModalProps> = ({ isOpen, onClose, onSuccess }) => {
    const { showModal } = useAppContext();
    const [activeTab, setActiveTab] = useState<'create' | 'list'>('create');
    
    // Formulario Crear Usuario
    const [formData, setFormData] = useState({ first_name: '', last_name: '', rut: '', password: '', role: 'cajero' });
    const [adminRut, setAdminRut] = useState('');
    const [adminPassword, setAdminPassword] = useState('');
    const [isLoading, setIsLoading] = useState(false);
    const [isBarcodeModalOpen, setIsBarcodeModalOpen] = useState(false);

    // Lista de usuarios
    const [employees, setEmployees] = useState<EmployeeItem[]>([]);
    const [isLoadingEmployees, setIsLoadingEmployees] = useState(false);

    // Admin Auth para reimprimir usuario Admin
    const [pendingTargetEmployee, setPendingTargetEmployee] = useState<EmployeeItem | null>(null);
    const [isAdminAuthModalOpen, setIsAdminAuthModalOpen] = useState(false);
    const [printAdminRut, setPrintAdminRut] = useState('');
    const [printAdminPassword, setPrintAdminPassword] = useState('');
    const [isPrintBarcodeModalOpen, setIsPrintBarcodeModalOpen] = useState(false);
    const [isPrinting, setIsPrinting] = useState<string | null>(null);

    const fetchEmployees = useCallback(async () => {
        setIsLoadingEmployees(true);
        try {
            const data = await apiService.get<EmployeeItem[]>('/employees');
            if (Array.isArray(data)) {
                setEmployees(data.filter(emp => emp.isActive !== false));
            } else {
                setEmployees([]);
            }
        } catch (error: any) {
            console.error('Error cargando empleados:', error);
            setEmployees([]);
        } finally {
            setIsLoadingEmployees(false);
        }
    }, []);

    useEffect(() => {
        if (isOpen) {
            setActiveTab('create');
            setFormData({ first_name: '', last_name: '', rut: '', password: '', role: 'cajero' });
            setAdminRut('');
            setAdminPassword('');
            setIsLoading(false);
            setPendingTargetEmployee(null);
            setIsAdminAuthModalOpen(false);
            setPrintAdminRut('');
            setPrintAdminPassword('');
        }
    }, [isOpen]);

    useEffect(() => {
        if (isOpen && activeTab === 'list') {
            fetchEmployees();
        }
    }, [isOpen, activeTab, fetchEmployees]);

    const handleRegister = async (rawPayload: any) => {
        if (isLoading) return;
        if (!rawPayload.first_name || !rawPayload.rut || !rawPayload.password) {
            showModal("Campos Incompletos", "Nombre, RUT y contraseña del nuevo usuario son obligatorios.", "info");
            return;
        }

        const payload = {
            firstName: rawPayload.first_name,
            lastName: rawPayload.last_name || '',
            rut: normalizeRut(rawPayload.rut),
            password: rawPayload.password,
            role: rawPayload.role || 'cajero',
            adminRut: rawPayload.adminRut ? normalizeRut(rawPayload.adminRut) : undefined,
            adminPassword: rawPayload.adminPassword,
            adminBarcode: rawPayload.adminBarcode
        };

        setIsLoading(true);
        try {
            const newEmployee = await apiService.post<{ barcode: string }>('/employees', payload);
            const successMessage = (
                <div>
                    <p>La cuenta ha sido creada exitosamente.</p>
                    <p className="mt-4 font-semibold">Código de Barras del Usuario:</p>
                    <p className="text-lg font-bold text-blue-600 bg-gray-100 p-2 rounded-md text-center tracking-widest">{newEmployee.barcode}</p>
                    <p className="text-xs mt-1">Se ha enviado el código a la impresora. Guarda este código para el inicio de sesión rápido.</p>
                </div>
            );
            showModal("Registro Exitoso", successMessage, "success", () => {
                onSuccess();
                setFormData({ first_name: '', last_name: '', rut: '', password: '', role: 'cajero' });
                setAdminRut('');
                setAdminPassword('');
                fetchEmployees();
            });
        } catch (error: any) {
            showModal("Error de Registro", error.message || 'No se pudo crear el usuario', "error");
        } finally {
            setIsLoading(false);
        }
    };

    const handleManualSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        const trimmedAdmin = adminRut.replace(/[*'\s]/g, '').trim();
        if (!adminPassword && (trimmedAdmin.startsWith('U') || trimmedAdmin.length >= 8)) {
            handleRegister({ ...formData, adminBarcode: trimmedAdmin });
            return;
        }
        const payload = { ...formData, adminRut, adminPassword };
        handleRegister(payload);
    };
    
    const handleRegisterWithBarcode = (adminBarcode: string) => {
        const payload = { ...formData, adminBarcode };
        handleRegister(payload);
    };

    const handleInputChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
        const { name, value } = e.target;
        setFormData(prev => ({
            ...prev,
            [name]: name === 'rut' ? formatRutWithDots(value) : value
        }));
    };

    // Imprimir código de barras de usuario
    const triggerPrintUserBarcode = async (employee: EmployeeItem, authData?: { adminRut?: string; adminPassword?: string; adminBarcode?: string }) => {
        setIsPrinting(employee.id);
        try {
            // Sólo el id: el código lo busca el servidor. La lista ya no lo trae,
            // porque se ve desde el login y con él basta para entrar.
            await apiService.post('/print/user-barcode', {
                employeeId: employee.id,
                adminRut: authData?.adminRut ? normalizeRut(authData.adminRut) : undefined,
                adminPassword: authData?.adminPassword,
                adminBarcode: authData?.adminBarcode
            });
            showModal('Impresión Exitosa', `Código de barras para ${employee.firstName} enviado a la impresora.`, 'success');
            setIsAdminAuthModalOpen(false);
            setPendingTargetEmployee(null);
        } catch (error: any) {
            showModal('Error de Impresión', error.message || 'No se pudo imprimir el código de barras', 'error');
        } finally {
            setIsPrinting(null);
        }
    };

    // Con la tarjeta se entra a la caja: imprimir cualquiera pide un admin.
    const handleRequestPrint = (employee: EmployeeItem) => {
        setPendingTargetEmployee(employee);
        setPrintAdminRut('');
        setPrintAdminPassword('');
        setIsAdminAuthModalOpen(true);
    };

    const handleAdminAuthSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        if (!pendingTargetEmployee) return;
        const trimmedAdmin = printAdminRut.replace(/[*'\s]/g, '').trim();
        if (!printAdminPassword && (trimmedAdmin.startsWith('U') || trimmedAdmin.length >= 8)) {
            triggerPrintUserBarcode(pendingTargetEmployee, { adminBarcode: trimmedAdmin });
            return;
        }
        triggerPrintUserBarcode(pendingTargetEmployee, {
            adminRut: printAdminRut,
            adminPassword: printAdminPassword
        });
    };

    const handleAdminAuthBarcode = (adminBarcode: string) => {
        if (!pendingTargetEmployee) return;
        setIsPrintBarcodeModalOpen(false);
        triggerPrintUserBarcode(pendingTargetEmployee, { adminBarcode });
    };

    // Escáner instantáneo para crear usuario o autorizar impresión admin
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
                    if (isAdminAuthModalOpen && pendingTargetEmployee) {
                        setIsAdminAuthModalOpen(false);
                        triggerPrintUserBarcode(pendingTargetEmployee, { adminBarcode: scanned });
                    } else if (activeTab === 'create' && formData.first_name && formData.rut) {
                        handleRegister({ ...formData, adminBarcode: scanned });
                    }
                }
                return;
            }

            if (e.key.length > 1) return;

            barcodeBuffer += e.key;
            if (scanTimer) clearTimeout(scanTimer);
            scanTimer = setTimeout(() => {
                const candidate = barcodeBuffer.replace(/[*'\s]/g, '').trim();
                if (candidate.length >= 8 && (candidate.startsWith('U') || candidate.startsWith('175'))) {
                    if (isAdminAuthModalOpen && pendingTargetEmployee) {
                        setIsAdminAuthModalOpen(false);
                        triggerPrintUserBarcode(pendingTargetEmployee, { adminBarcode: candidate });
                    } else if (activeTab === 'create' && formData.first_name && formData.rut) {
                        handleRegister({ ...formData, adminBarcode: candidate });
                    }
                    barcodeBuffer = '';
                }
            }, 120);
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => {
            window.removeEventListener('keydown', handleKeyDown);
            if (scanTimer) clearTimeout(scanTimer);
        };
    }, [isOpen, isAdminAuthModalOpen, pendingTargetEmployee, activeTab, formData, handleRegister, triggerPrintUserBarcode]);

    if (!isOpen) return null;

    return (
        <>
            <BarcodeCaptureModal
                isOpen={isBarcodeModalOpen}
                onClose={() => setIsBarcodeModalOpen(false)}
                onBarcodeScanned={handleRegisterWithBarcode}
            />

            <BarcodeCaptureModal
                isOpen={isPrintBarcodeModalOpen}
                onClose={() => setIsPrintBarcodeModalOpen(false)}
                onBarcodeScanned={handleAdminAuthBarcode}
            />

            {/* Modal de Autorización Admin para imprimir una tarjeta */}
            {isAdminAuthModalOpen && (
                <Modal
                    isOpen={isAdminAuthModalOpen}
                    onClose={() => setIsAdminAuthModalOpen(false)}
                    title="Autorización para imprimir una tarjeta"
                    size="lg"
                    wrapperClassName="z-[60]"
                >
                    <form onSubmit={handleAdminAuthSubmit} className="space-y-4 p-1">
                        <div className="flex items-center gap-3 p-3 bg-amber-50 text-amber-800 rounded-lg text-sm border border-amber-200">
                            <Icon icon={ShieldAlert} className="w-6 h-6 text-amber-600 shrink-0" />
                            <span>Con la tarjeta de <strong>{pendingTargetEmployee?.firstName}</strong> se entra a la caja. Confirme las credenciales de un administrador para imprimirla.</span>
                        </div>

                        <Input
                            label="RUT Administrador"
                            value={printAdminRut}
                            onChange={e => setPrintAdminRut(formatRutWithDots(e.target.value))}
                            placeholder="12.345.678-9"
                            required
                        />
                        <Input
                            label="Contraseña Administrador"
                            type="password"
                            value={printAdminPassword}
                            onChange={e => setPrintAdminPassword(e.target.value)}
                            required
                        />

                        <div className="flex flex-col gap-2 pt-2">
                            <Button type="submit" className="w-full bg-blue-600 text-white font-bold">
                                <Icon icon={Printer} /> Confirmar e Imprimir
                            </Button>
                            <Button type="button" variant="secondary" onClick={() => setIsPrintBarcodeModalOpen(true)} className="w-full">
                                <Icon icon={ScanLine} /> Escanear código del administrador
                            </Button>
                        </div>
                    </form>
                </Modal>
            )}

            <Modal
                isOpen={isOpen}
                onClose={onClose}
                title="Gestión de Usuarios y Accesos"
                size="2xl"
            >
                {/* TABS */}
                <div className="flex gap-2 p-1 bg-gray-100 rounded-xl mb-4">
                    <button
                        type="button"
                        onClick={() => setActiveTab('create')}
                        className={`flex-1 py-2 px-4 rounded-lg font-bold text-sm flex items-center justify-center gap-2 transition-all ${
                            activeTab === 'create' ? 'bg-white text-blue-600 shadow-sm' : 'text-gray-600 hover:text-gray-900'
                        }`}
                    >
                        <Icon icon={UserPlus} className="w-4 h-4" /> Crear Usuario
                    </button>
                    <button
                        type="button"
                        onClick={() => setActiveTab('list')}
                        className={`flex-1 py-2 px-4 rounded-lg font-bold text-sm flex items-center justify-center gap-2 transition-all ${
                            activeTab === 'list' ? 'bg-white text-blue-600 shadow-sm' : 'text-gray-600 hover:text-gray-900'
                        }`}
                    >
                        <Icon icon={Users} className="w-4 h-4" /> Usuarios Activos ({employees.length})
                    </button>
                </div>

                {activeTab === 'create' ? (
                    <form id="create-user-form" className="space-y-6" onSubmit={handleManualSubmit}>
                        <div>
                            <h4 className="font-semibold text-gray-700 mb-2">Datos del Nuevo Usuario</h4>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 p-3 bg-gray-50 border rounded-lg">
                                <Input label="Nombre" name="first_name" value={formData.first_name} onChange={handleInputChange} required />
                                <Input label="Apellido" name="last_name" value={formData.last_name} onChange={handleInputChange} />
                                <Input label="RUT (se normalizará automáticamente)" name="rut" value={formData.rut} onChange={handleInputChange} placeholder="12.345.678-9" required />
                                <Input label="Contraseña" name="password" type="password" value={formData.password} onChange={handleInputChange} required />
                                <div className="md:col-span-2">
                                   <Select label="Rol" name="role" value={formData.role} onChange={handleInputChange}>
                                        <option value="cajero">Cajero</option>
                                        <option value="admin">Administrador</option>
                                    </Select>
                                </div>
                            </div>
                        </div>

                        <div>
                            <h4 className="font-semibold text-gray-700 mb-2">Autorización de Administrador</h4>
                            <div className="p-4 bg-yellow-50 border border-yellow-200 rounded-lg space-y-3">
                                <p className="text-xs text-center text-gray-600">Un administrador debe autorizar la creación de esta cuenta.</p>
                                <Input label="RUT del Administrador" value={adminRut} onChange={e => setAdminRut(formatRutWithDots(e.target.value))} placeholder="12.345.678-9" />
                                <Input label="Contraseña del Administrador" type="password" value={adminPassword} onChange={e => setAdminPassword(e.target.value)} />
                                <Button type="button" variant="secondary" onClick={() => setIsBarcodeModalOpen(true)} className="w-full">
                                    <Icon icon={ScanLine} /> Autorizar con Código de Barras
                                </Button>
                            </div>
                        </div>

                        <div className="flex w-full justify-end gap-3 pt-2 border-t">
                            <Button variant="secondary" onClick={onClose}>Cancelar</Button>
                            <Button type="submit" disabled={isLoading} className="bg-blue-600 text-white font-bold">
                                {isLoading ? 'Creando...' : 'Confirmar y Crear Usuario'}
                            </Button>
                        </div>
                    </form>
                ) : (
                    <div className="space-y-3">
                        <div className="flex justify-between items-center mb-2">
                            <h4 className="font-bold text-gray-700 text-sm">Lista de Usuarios Activos</h4>
                            <Button size="sm" variant="secondary" onClick={fetchEmployees} disabled={isLoadingEmployees}>
                                Actualizar Lista
                            </Button>
                        </div>

                        {isLoadingEmployees ? (
                            <div className="p-8 text-center text-gray-500 text-sm">Cargando lista de usuarios...</div>
                        ) : employees.length === 0 ? (
                            <div className="p-8 text-center text-gray-400 text-sm bg-gray-50 rounded-xl border">No hay usuarios activos registrados.</div>
                        ) : (
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-[380px] overflow-y-auto pr-1">
                                {employees.map(emp => (
                                    <div key={emp.id} className="p-3.5 bg-white border border-gray-200 rounded-xl shadow-sm hover:shadow-md transition-all flex flex-col justify-between gap-3">
                                        <div className="flex justify-between items-start">
                                            <div>
                                                <h5 className="font-bold text-gray-900 leading-snug">{emp.firstName} {emp.lastName}</h5>
                                                <p className="text-xs text-gray-500 font-mono mt-0.5">RUT: {emp.rut}</p>
                                            </div>
                                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border uppercase tracking-wider ${
                                                emp.role === 'admin'
                                                    ? 'bg-purple-50 text-purple-700 border-purple-200'
                                                    : 'bg-blue-50 text-blue-700 border-blue-200'
                                            }`}>
                                                {emp.role}
                                            </span>
                                        </div>

                                        <div className="flex justify-between items-center pt-2 border-t border-gray-100">
                                            <div className="text-xs text-gray-400">Código oculto</div>
                                            <Button
                                                size="sm"
                                                variant="secondary"
                                                onClick={() => handleRequestPrint(emp)}
                                                disabled={isPrinting === emp.id}
                                                className="text-xs bg-gray-50 hover:bg-blue-50 hover:text-blue-700 border"
                                            >
                                                <Icon icon={Printer} className="w-3.5 h-3.5" />
                                                {isPrinting === emp.id ? 'Imprimiendo...' : 'Reimprimir Código'}
                                            </Button>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                )}
            </Modal>
        </>
    );
};