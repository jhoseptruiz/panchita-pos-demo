// src/components/features/SuppliersModal.tsx

import React, { useState, useEffect, useCallback } from 'react';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { useAppContext } from '../../contexts/AppContext';
import { useAuth } from '../../contexts/AuthContext';
import { apiService } from '../../services/apiService';
import type { Supplier } from '../../types/definitions';

interface SuppliersModalProps {
    isOpen: boolean;
    onClose: () => void;
}

export const SuppliersModal: React.FC<SuppliersModalProps> = ({ isOpen, onClose }) => {
    const { showModal } = useAppContext();
    const { canManageSuppliers } = useAuth();
    const [suppliers, setSuppliers] = useState<Supplier[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [selectedSupplier, setSelectedSupplier] = useState<Supplier | null>(null);
    const [form, setForm] = useState<Omit<Supplier, 'id'>>({ name: '', rut: '', contactPerson: '', phone: '', email: '', address: '', leadTime: 2, orderCycle: 7 });

    const fetchSuppliers = useCallback(async () => {
        if (!isOpen) return;
        setIsLoading(true);
        try {
            // --- CORRECCIÓN AQUÍ: Se añade el tipo genérico <Supplier[]> ---
            const data = await apiService.get<Supplier[]>('/suppliers');
            setSuppliers(data);
        } catch (error: any) {
            showModal('Error', `No se pudo cargar proveedores: ${error.message}`, 'error');
        } finally {
            setIsLoading(false);
        }
    }, [isOpen, showModal]);

    useEffect(() => { fetchSuppliers() }, [fetchSuppliers]);

    const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => setForm(prev => ({ ...prev, [e.target.name]: e.target.value }));
    const selectSupplier = (supplier: Supplier) => { setSelectedSupplier(supplier); setForm(supplier); };
    const clearForm = () => { setSelectedSupplier(null); setForm({ name: '', rut: '', contactPerson: '', phone: '', email: '', address: '', leadTime: 2, orderCycle: 7 }); };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!form.name) return;
        try {
            if (selectedSupplier) {
                await apiService.put(`/suppliers/${selectedSupplier.id}`, form);
            } else {
                await apiService.post('/suppliers', form);
            }
            showModal('Éxito', `Proveedor ${selectedSupplier ? 'actualizado' : 'creado'}.`, 'success');
            clearForm();
            fetchSuppliers();
        } catch (error: any) {
            showModal('Error', error.message, 'error');
        }
    };

    const handleDelete = () => {
        if (!selectedSupplier) return;
        showModal('Confirmar', `¿Eliminar a ${selectedSupplier.name}?`, 'confirm', async () => {
            try {
                await apiService.delete(`/suppliers/${selectedSupplier.id}`);
                showModal('Éxito', 'Proveedor eliminado', 'success');
                clearForm();
                fetchSuppliers();
            } catch (error: any) {
                showModal('Error', 'No se pudo eliminar el proveedor.', 'error');
            }
        });
    };

    return (
        <Modal isOpen={isOpen} onClose={onClose} title="Gestionar Proveedores" size="4xl" scrollable={false}>
            <div className="grid grid-cols-1 lg:grid-cols-5 gap-4 flex-1 min-h-0 p-5 bg-white">

                {/* Columna Izquierda: Lista de Proveedores */}
                <div className="lg:col-span-3 flex flex-col bg-gray-50 rounded-lg h-full overflow-hidden shadow-sm border border-gray-200">
                    <div className="p-3 border-b bg-gray-50 z-10 shrink-0">
                        <h3 className="text-lg font-bold m-0">Lista de Proveedores</h3>
                    </div>
                    <div className="flex-1 min-h-0 overflow-y-auto p-3">
                        {isLoading ? <p>Cargando...</p> :
                            <table className="w-full text-sm">
                                <thead className="bg-gray-200 sticky top-0">
                                    <tr className="text-left font-semibold">
                                        <th className="p-2">Nombre</th>
                                        <th className="p-2">Contacto</th>
                                        <th className="p-2">Teléfono</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {suppliers.map(s => (
                                        <tr key={s.id} onClick={() => selectSupplier(s)} className={`cursor-pointer hover:bg-blue-50 border-b ${selectedSupplier?.id === s.id ? 'bg-blue-100' : ''}`}>
                                            <td className="p-2 font-medium">{s.name}</td>
                                            <td className="p-2">{s.contactPerson}</td>
                                            <td className="p-2">{s.phone}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        }
                    </div>
                </div>

                {/* Columna Derecha: Formulario de Proveedor */}
                <div className="lg:col-span-2 flex flex-col bg-gray-50 rounded-lg h-full overflow-hidden shadow-sm border border-gray-200">
                    <div className="p-3 border-b bg-gray-50 z-10 shrink-0">
                        <h3 className="text-lg font-bold m-0">{selectedSupplier ? 'Editar' : 'Nuevo'} Proveedor</h3>
                    </div>
                    <div className="flex-1 min-h-0 overflow-y-auto p-4">
                        <form onSubmit={handleSubmit} className="space-y-3">
                            <Input label="Nombre" name="name" value={form.name || ''} onChange={handleInputChange} required disabled={!canManageSuppliers} />
                            <Input label="RUT" name="rut" value={form.rut || ''} onChange={handleInputChange} disabled={!canManageSuppliers} />
                            <Input label="Contacto" name="contactPerson" value={form.contactPerson || ''} onChange={handleInputChange} disabled={!canManageSuppliers} />
                            <Input label="Teléfono" name="phone" value={form.phone || ''} onChange={handleInputChange} disabled={!canManageSuppliers} />
                            <Input label="Email" name="email" value={form.email || ''} type="email" onChange={handleInputChange} disabled={!canManageSuppliers} />
                            <Input label="Dirección" name="address" value={form.address || ''} onChange={handleInputChange} disabled={!canManageSuppliers} />

                            <div className="grid grid-cols-2 gap-3 pb-2 border-t pt-2 mt-2">
                                <Input label="Días de Entrega (Aprox)" name="leadTime" value={form.leadTime?.toString() || ''} type="number" onChange={handleInputChange} disabled={!canManageSuppliers} />
                                <Input label="Ciclo de Compra (Días)" name="orderCycle" value={form.orderCycle?.toString() || ''} type="number" onChange={handleInputChange} disabled={!canManageSuppliers} />
                            </div>

                            <div className="flex gap-3 pt-2">
                                <Button type="submit" disabled={!canManageSuppliers} className="flex-1 bg-green-600 hover:bg-green-700 text-white shrink-0">
                                    {selectedSupplier ? 'Guardar' : 'Crear'}
                                </Button>
                                {selectedSupplier && (
                                    <Button type="button" onClick={handleDelete} variant="danger" disabled={!canManageSuppliers} className="shrink-0">
                                        Eliminar
                                    </Button>
                                )}
                            </div>
                            {selectedSupplier && (
                                <Button type="button" variant="secondary" onClick={clearForm} className="w-full mt-2 shrink-0">
                                    Limpiar Formulario
                                </Button>
                            )}
                        </form>
                    </div>
                </div>

            </div>
        </Modal>
    );
};