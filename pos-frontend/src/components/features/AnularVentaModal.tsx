// src/components/features/AnularVentaModal.tsx
//
// Anular una venta del turno abierto. Se elige de la lista de ventas del turno,
// se anota el motivo y se autoriza con las credenciales de administrador de
// siempre. El backend devuelve el stock y, si fue en efectivo, descuenta de la
// caja lo que se le devuelve al cliente (sale.service.js, anularVenta).

import React, { useEffect, useState } from 'react';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { apiService } from '../../services/apiService';
import { useAppContext } from '../../contexts/AppContext';
import { useCashSession } from '../../contexts/CashSessionContext';
import { AdminAuthModal, type CredencialesAdmin } from './AdminAuthModal';

interface VentaDelTurno {
    id: string;
    sale_date: string;
    total: number;
    payment_method: string;
    items: { nombre: string | null; cantidad: number; precio: number }[];
}

const MEDIO: Record<string, string> = { efectivo: 'Efectivo', tarjeta: 'Tarjeta', transferencia: 'Transferencia' };
const plata = (n: number) => `$${Math.round(n).toLocaleString('es-CL')}`;
const cantidad = (n: number) => (Number.isInteger(n) ? String(n) : n.toLocaleString('es-CL', { maximumFractionDigits: 3 }));

export const AnularVentaModal: React.FC<{ isOpen: boolean; onClose: () => void }> = ({ isOpen, onClose }) => {
    const { showModal } = useAppContext();
    const { updateTurnoverAndBalance } = useCashSession();
    const [ventas, setVentas] = useState<VentaDelTurno[]>([]);
    const [cargando, setCargando] = useState(false);
    const [elegida, setElegida] = useState<VentaDelTurno | null>(null);
    const [motivo, setMotivo] = useState('');
    const [autorizando, setAutorizando] = useState(false);

    useEffect(() => {
        if (!isOpen) return;
        setElegida(null);
        setMotivo('');
        setCargando(true);
        apiService.get<VentaDelTurno[]>('/sales/turno')
            .then(setVentas)
            .catch(() => showModal('Error', 'No se pudieron cargar las ventas del turno.', 'error'))
            .finally(() => setCargando(false));
    }, [isOpen, showModal]);

    const anular = async (credenciales: CredencialesAdmin) => {
        setAutorizando(false);
        const venta = elegida;
        if (!venta) return;
        try {
            await apiService.post(`/sales/${venta.id}/anular`, { motivo, ...credenciales });
            const efectivo = venta.payment_method === 'efectivo';
            updateTurnoverAndBalance(-venta.total, efectivo ? -venta.total : 0);
            showModal('Venta anulada',
                `Se anuló la venta de ${plata(venta.total)}.` +
                (efectivo ? ' Ya se descontó de la caja: entregue el efectivo al cliente.' : '') +
                ' Sus productos volvieron al inventario.', 'success');
            onClose();
        } catch (error: any) {
            showModal('No se pudo anular', error.message, 'error');
        }
    };

    return (
        <>
            <Modal
                isOpen={isOpen}
                onClose={onClose}
                title="Anular venta"
                size="lg"
                footer={
                    <div className="flex w-full justify-between gap-2">
                        <Button variant="secondary" onClick={onClose}>Cancelar</Button>
                        <Button variant="danger" onClick={() => setAutorizando(true)} disabled={!elegida}>Anular venta</Button>
                    </div>
                }
            >
                <div className="space-y-3">
                    <p className="text-sm text-gray-600">
                        Seleccione la venta del turno que quiere anular. Se pedirá la autorización de un administrador.
                    </p>
                    {cargando && <p className="text-sm text-gray-500 py-4 text-center">Cargando…</p>}
                    {!cargando && ventas.length === 0 && (
                        <p className="text-sm text-gray-500 py-4 text-center">No hay ventas en el turno abierto.</p>
                    )}
                    <div className="max-h-[45vh] overflow-y-auto space-y-2 pr-1">
                        {ventas.map(v => (
                            <button
                                key={v.id}
                                onClick={() => setElegida(v)}
                                className={`w-full text-left rounded-lg border px-3 py-2 transition-colors ${
                                    elegida?.id === v.id ? 'border-red-500 bg-red-50' : 'border-gray-200 hover:bg-gray-50'}`}
                            >
                                <div className="flex justify-between items-baseline gap-2">
                                    <span className="text-sm text-gray-500 tabular-nums">
                                        {new Date(v.sale_date).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' })}
                                        {' · '}{MEDIO[v.payment_method] || v.payment_method}
                                    </span>
                                    <span className="font-bold text-gray-800 tabular-nums">{plata(v.total)}</span>
                                </div>
                                <div className="text-xs text-gray-600 mt-0.5 truncate">
                                    {v.items.map(i => `${cantidad(i.cantidad)} × ${i.nombre || 'Producto'}`).join(' · ')}
                                </div>
                            </button>
                        ))}
                    </div>
                    {elegida && (
                        <label className="block">
                            <span className="text-sm font-medium text-gray-700">Motivo</span>
                            <input
                                className="mt-1 w-full border border-gray-300 rounded-lg px-3 py-2"
                                placeholder="Ej.: se cobró dos veces, el cliente no lo llevó…"
                                value={motivo}
                                onChange={(e) => setMotivo(e.target.value)}
                            />
                        </label>
                    )}
                </div>
            </Modal>
            <AdminAuthModal
                isOpen={autorizando}
                onClose={() => setAutorizando(false)}
                onSuccess={anular}
                title="Autorización para anular la venta"
                description="Anular una venta requiere autorización de un administrador."
                wrapperClassName="z-[60]"
            />
        </>
    );
};
