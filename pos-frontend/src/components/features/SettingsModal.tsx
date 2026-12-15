// src/components/features/SettingsModal.tsx
//
// Configuración de los parámetros de negocio.
//
// Antes esta pantalla guardaba los márgenes en un JSON `settings.margins`
// indexado por NOMBRE de categoría. Ese JSON dejó de leerse cuando el margen
// pasó a vivir en `categories.margin_pct`: se podía cambiar un margen acá y no
// pasaba nada. Ahora escribe donde el backend efectivamente lee, y la lista de
// categorías viene de la API en vez de una constante del frontend, que era otra
// fuente de desincronización.

import React, { useState, useEffect, useCallback } from 'react';
import { Save, Percent, Receipt, RefreshCw } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { Icon } from '../ui/Icon';
import { useAppContext } from '../../contexts/AppContext';
import { apiService } from '../../services/apiService';

interface Categoria {
    id: string;
    name: string;
    marginPct: number | null;
    priceMode: 'auto' | 'manual';
}

interface SettingsModalProps {
    isOpen: boolean;
    onClose: () => void;
}

const PARAMETROS_REPOSICION: { key: string; label: string; ayuda: string }[] = [
    { key: 'analysis_window_days', label: 'Ventana de análisis (días)', ayuda: 'Cuántos días de historial se miran para estimar la demanda' },
    { key: 'default_lead_time', label: 'Días de entrega por defecto', ayuda: 'Se usa cuando el proveedor no tiene el suyo configurado' },
    { key: 'default_order_cycle', label: 'Días entre pedidos por defecto', ayuda: 'Cada cuánto se le compra a un proveedor' },
    { key: 'safety_stock_cap_days', label: 'Tope del colchón (días)', ayuda: 'El stock de seguridad nunca supera lo que se vende en estos días' },
];

export const SettingsModal: React.FC<SettingsModalProps> = ({ isOpen, onClose }) => {
    const { showModal } = useAppContext();
    const [categorias, setCategorias] = useState<Categoria[]>([]);
    const [originales, setOriginales] = useState<Record<string, Categoria>>({});
    const [ajustes, setAjustes] = useState<Record<string, number>>({});
    const [cargando, setCargando] = useState(true);
    const [guardando, setGuardando] = useState(false);

    const cargar = useCallback(async () => {
        if (!isOpen) return;
        setCargando(true);
        try {
            const [cats, s] = await Promise.all([
                apiService.get<any[]>('/categories'),
                apiService.get<any>('/settings'),
            ]);
            const lista: Categoria[] = cats
                .map(c => ({
                    id: c.id,
                    name: c.name,
                    marginPct: c.marginPct ?? c.margin_pct ?? null,
                    priceMode: (c.priceMode ?? c.price_mode ?? 'auto') as 'auto' | 'manual',
                }))
                .sort((a, b) => a.name.localeCompare(b.name));
            setCategorias(lista);
            setOriginales(Object.fromEntries(lista.map(c => [c.id, { ...c }])));

            const nums: Record<string, number> = {
                tax_rate: Number(s.tax_rate ?? 19),
                default_margin_pct: Number(s.default_margin_pct ?? 40),
            };
            for (const p of PARAMETROS_REPOSICION) nums[p.key] = Number(s[p.key] ?? 0);
            setAjustes(nums);
        } catch (error: any) {
            showModal('Error', `No se pudo cargar la configuración: ${error.message}`, 'error');
        } finally {
            setCargando(false);
        }
    }, [isOpen, showModal]);

    useEffect(() => { cargar(); }, [cargar]);

    const cambiarCategoria = (id: string, campo: 'marginPct' | 'priceMode', valor: any) => {
        setCategorias(prev => prev.map(c => (c.id === id ? { ...c, [campo]: valor } : c)));
    };

    const guardar = async () => {
        setGuardando(true);
        try {
            // Sólo se envían las categorías que efectivamente cambiaron.
            const cambiadas = categorias.filter(c => {
                const o = originales[c.id];
                return !o || Number(o.marginPct) !== Number(c.marginPct) || o.priceMode !== c.priceMode;
            });
            for (const c of cambiadas) {
                await apiService.put(`/categories/${c.id}`, {
                    marginPct: c.marginPct === null || c.marginPct === undefined ? null : Number(c.marginPct),
                    priceMode: c.priceMode,
                });
            }
            await apiService.put('/settings', ajustes);

            showModal(
                'Configuración guardada',
                cambiadas.length
                    ? `${cambiadas.length} ${cambiadas.length === 1 ? 'categoría actualizada' : 'categorías actualizadas'}. ` +
                      'Los precios que se calculen de ahora en adelante usan estos valores.'
                    : 'Parámetros actualizados.',
                'success'
            );
            onClose();
        } catch (error: any) {
            showModal('Error', `No se pudo guardar: ${error.message}`, 'error');
        } finally {
            setGuardando(false);
        }
    };

    return (
        <Modal
            isOpen={isOpen}
            onClose={onClose}
            title="Configuración del negocio"
            size="2xl"
            footer={
                <div className="flex w-full justify-end gap-3">
                    <Button variant="secondary" onClick={onClose}>Cancelar</Button>
                    <Button onClick={guardar} disabled={cargando || guardando}>
                        <Icon icon={Save} /> {guardando ? 'Guardando…' : 'Guardar cambios'}
                    </Button>
                </div>
            }
        >
            {cargando ? <p className="text-center py-6 text-gray-500">Cargando…</p> : (
                <div className="space-y-6">
                    <section>
                        <h3 className="text-base font-semibold text-gray-800 flex items-center gap-2">
                            <Icon icon={Percent} className="w-4 h-4 text-blue-600" /> Ganancia por categoría
                        </h3>
                        <p className="text-xs text-gray-500 mt-1 mb-3">
                            El precio de venta se calcula como <strong>costo × (1 + margen) × (1 + IVA)</strong>.
                            En modo <em>sugerido</em> se respeta el precio que manda el proveedor en la factura,
                            que es lo correcto para cigarros y bebidas.
                        </p>
                        <div className="max-h-72 overflow-y-auto pr-1 space-y-2">
                            {categorias.map(c => (
                                <div key={c.id} className="grid grid-cols-[1fr_90px_130px] gap-3 items-center">
                                    <span className="text-sm text-gray-700 truncate">{c.name}</span>
                                    <Input
                                        type="number"
                                        aria-label={`Margen de ${c.name}`}
                                        value={c.marginPct ?? ''}
                                        placeholder="global"
                                        onChange={e => cambiarCategoria(
                                            c.id, 'marginPct', e.target.value === '' ? null : parseFloat(e.target.value))}
                                    />
                                    <select
                                        aria-label={`Modo de precio de ${c.name}`}
                                        value={c.priceMode}
                                        onChange={e => cambiarCategoria(c.id, 'priceMode', e.target.value)}
                                        className="w-full rounded-lg border border-gray-300 px-2 py-2 text-sm bg-white"
                                    >
                                        <option value="auto">Calculado</option>
                                        <option value="manual">Sugerido</option>
                                    </select>
                                </div>
                            ))}
                        </div>
                        <p className="text-[11px] text-gray-400 mt-2">
                            Dejar el margen vacío usa el valor global de más abajo.
                        </p>
                    </section>

                    <section className="border-t pt-4">
                        <h3 className="text-base font-semibold text-gray-800 flex items-center gap-2">
                            <Icon icon={Receipt} className="w-4 h-4 text-blue-600" /> Impuestos y margen global
                        </h3>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-3">
                            <Input
                                label="IVA (%)"
                                type="number"
                                value={ajustes.tax_rate ?? 19}
                                onChange={e => setAjustes(p => ({ ...p, tax_rate: parseFloat(e.target.value) || 0 }))}
                            />
                            <Input
                                label="Margen por defecto (%)"
                                type="number"
                                value={ajustes.default_margin_pct ?? 40}
                                onChange={e => setAjustes(p => ({ ...p, default_margin_pct: parseFloat(e.target.value) || 0 }))}
                            />
                        </div>
                    </section>

                    <section className="border-t pt-4">
                        <h3 className="text-base font-semibold text-gray-800 flex items-center gap-2">
                            <Icon icon={RefreshCw} className="w-4 h-4 text-blue-600" /> Reposición
                        </h3>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-3">
                            {PARAMETROS_REPOSICION.map(p => (
                                <div key={p.key}>
                                    <Input
                                        label={p.label}
                                        type="number"
                                        value={ajustes[p.key] ?? 0}
                                        onChange={e => setAjustes(a => ({ ...a, [p.key]: parseFloat(e.target.value) || 0 }))}
                                    />
                                    <p className="text-[11px] text-gray-400 mt-1">{p.ayuda}</p>
                                </div>
                            ))}
                        </div>
                    </section>
                </div>
            )}
        </Modal>
    );
};
