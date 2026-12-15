// src/components/features/AvisosCaja.tsx
//
// El aviso de arriba de la caja, donde estaba el efectivo antes de K5
// ("Plan — Salida a producción", S4, Pr y Rev):
//
//   · para todos: las facturas por recibir (el de "N días sin facturas" no se
//     muestra: decidido por el usuario el 20/10);
//   · para todos: las etiquetas de góndola que quedaron con el precio viejo;
//   · para quien mantiene el inventario (las cajeras): lo que se vende sin
//     estar en el catálogo, para agregarlo con el código y el precio ya puestos;
//   · sólo el admin: lo que no se decide solo, para decidirlo ahí mismo,
//     incluido lo que la automatización de facturas no pudo resolver.

import React, { useState, useEffect, useCallback } from 'react';
import { Inbox, Tag, ClipboardCheck, Check, PackagePlus } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useAppContext } from '../../contexts/AppContext';
import { apiService } from '../../services/apiService';
import { useCambios } from '../../hooks/useCambios';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { ProductFormModal } from './ProductFormModal';
import type { Product, Supplier } from '../../types/definitions';

interface Resumen {
    porRecibir: number; etiquetas: number; revisar: number | null; porCatalogo?: number;
}
interface PorCatalogo {
    sueltos: { code: string; ventas: number; precio: number; nombre: string | null; ultima: string }[];
    nacidos: { id: string; name: string; code: string; precio: number; created_at: string }[];
}
interface Etiqueta { product_id: string; name: string; code: string | null; precio_anterior: number; precio_nuevo: number }
interface PorRevisar {
    diferencias: { id: string; cajera: string; end_time: string; diferencia: number }[];
    sinContar: { id: string; cajera: string; start_time: string; end_time: string }[];
    bajoCosto: { id: string; name: string; code: string | null; costo: number; precio: number }[];
    faltantes: { id: string; proveedor: string; doc_type: number; folio: string; issue_date: string; producto: string; falto: number; costo: number | null }[];
    incidencias?: { id: string; tipo: string; detalle: string; veces: number; ultimo_at: string }[];
    descargaParada?: { desde: string; dias: number } | null;
}

const TITULO_INCIDENCIA: Record<string, string> = {
    documento_error: 'No se pudo guardar',
    linea_error: 'Línea sin recibir',
    costo_raro: 'Costo fuera de lo normal',
    corrida_error: 'Descarga del SII',
    nota_credito: 'Nota de crédito',
};

const plata = (v: number | null | undefined) => `$${Math.round(Number(v) || 0).toLocaleString('es-CL')}`;
const fecha = (v: string) => new Date(v).toLocaleString('es-CL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const CADA_MS = 60_000;

const Chip: React.FC<{ tono: string; icono: any; onClick?: () => void; children: React.ReactNode }> = ({ tono, icono, onClick, children }) => {
    const clase = `flex items-center gap-1.5 text-xs font-bold px-3 py-1 rounded-full ${tono}`;
    return onClick
        ? <button onClick={onClick} className={`${clase} hover:brightness-95`}><Icon icon={icono} className="w-3.5 h-3.5" />{children}</button>
        : <div className={clase}><Icon icon={icono} className="w-3.5 h-3.5" />{children}</div>;
};

export const AvisosCaja: React.FC<{ onIrAPorRecibir: () => void }> = ({ onIrAPorRecibir }) => {
    const { isAdmin, canManageInventory } = useAuth();
    const { showModal } = useAppContext();
    const [resumen, setResumen] = useState<Resumen | null>(null);
    const [abierto, setAbierto] = useState<null | 'etiquetas' | 'revisar' | 'catalogo'>(null);
    const [catalogo, setCatalogo] = useState<PorCatalogo | null>(null);
    const [proveedores, setProveedores] = useState<Supplier[]>([]);
    // El formulario de producto: uno nuevo con lo que ya se cobró, o uno nacido en la caja para completarlo.
    const [ficha, setFicha] = useState<null | { product: Product | null; inicial: { code: string; name: string; sellingPrice: number } | null }>(null);
    const [etiquetas, setEtiquetas] = useState<Etiqueta[]>([]);
    const [revisar, setRevisar] = useState<PorRevisar | null>(null);

    const cargar = useCallback(async () => {
        try { setResumen(await apiService.get<Resumen>('/avisos')); } catch { /* el aviso no debe estorbar a la caja */ }
    }, []);

    // D5: «Por revisar» se actualiza por aviso sólo mientras está abierto. La
    // franja de arriba sigue cada minuto: está a la vista en la venta, y la
    // venta no escucha nada.
    useCambios(abierto === 'revisar' ? ['revisar'] : [], async () => {
        try { setRevisar(await apiService.get<PorRevisar>('/avisos/revisar')); } catch { /* sigue lo de antes */ }
    });

    useEffect(() => {
        cargar();
        const t = setInterval(cargar, CADA_MS);
        // Recibir una factura cambia lo que hay que avisar: no se espera al próximo minuto.
        window.addEventListener('avisos:recargar', cargar);
        return () => { clearInterval(t); window.removeEventListener('avisos:recargar', cargar); };
    }, [cargar]);

    const abrir = async (que: 'etiquetas' | 'revisar' | 'catalogo') => {
        try {
            if (que === 'etiquetas') setEtiquetas(await apiService.get<Etiqueta[]>('/avisos/etiquetas'));
            else if (que === 'catalogo') {
                const [c, s] = await Promise.all([apiService.get<PorCatalogo>('/avisos/catalogo'), apiService.get<Supplier[]>('/suppliers')]);
                setCatalogo(c); setProveedores(s);
            }
            else setRevisar(await apiService.get<PorRevisar>('/avisos/revisar'));
            setAbierto(que);
        } catch (e: any) {
            showModal('Error', e?.message || 'No se pudo abrir el aviso', 'error');
        }
    };

    const etiquetaLista = async (id: string) => {
        try {
            await apiService.post(`/avisos/etiquetas/${id}`, {});
            setEtiquetas(prev => prev.filter(e => e.product_id !== id));
            cargar();
        } catch (e: any) { showModal('Error', e?.message || 'No se pudo marcar', 'error'); }
    };

    const revisado = async (tipo: string, refId: string) => {
        try {
            await apiService.post('/avisos/revisar', { tipo, refId });
            setRevisar(await apiService.get<PorRevisar>('/avisos/revisar'));
            cargar();
        } catch (e: any) { showModal('Error', e?.message || 'No se pudo marcar', 'error'); }
    };

    const agregar = (s: PorCatalogo['sueltos'][number]) =>
        setFicha({ product: null, inicial: { code: s.code, name: s.nombre ?? '', sellingPrice: s.precio } });
    const completar = async (code: string) => {
        try { setFicha({ product: await apiService.get<Product>(`/products/code/${code}`), inicial: null }); }
        catch (e: any) { showModal('Error', e?.message || 'No se pudo abrir el producto', 'error'); }
    };
    const guardado = async () => {
        setFicha(null);
        try { setCatalogo(await apiService.get<PorCatalogo>('/avisos/catalogo')); } catch { /* se ve al reabrir */ }
        cargar();
    };

    if (!resumen) return null;
    const porCatalogo = canManageInventory ? resumen.porCatalogo ?? 0 : 0;
    const hayAlgo = resumen.porRecibir > 0 || resumen.etiquetas > 0 || porCatalogo > 0 || (isAdmin && (resumen.revisar ?? 0) > 0);
    const botonRevisado = (tipo: string, id: string) => (
        <Button size="sm" variant="secondary" onClick={() => revisado(tipo, id)}><Icon icon={Check} className="w-4 h-4" /> Revisado</Button>
    );
    const incidencias = revisar?.incidencias ?? [];
    const vacio = revisar && revisar.diferencias.length + revisar.sinContar.length + revisar.bajoCosto.length +
        revisar.faltantes.length + incidencias.length === 0 && !revisar.descargaParada;

    return (
        <>
            {/* Una franja bajo la cabecera, sólo cuando hay algo: en la cabecera no cabe sin apretar la caja. */}
            {hayAlgo && <div className="bg-white px-4 py-1.5 border-b border-gray-100 flex flex-wrap items-center gap-2">
                {resumen.porRecibir > 0 && (
                    <Chip tono="bg-blue-100 text-blue-800" icono={Inbox} onClick={onIrAPorRecibir}>
                        {resumen.porRecibir} {resumen.porRecibir === 1 ? 'factura' : 'facturas'} por recibir
                    </Chip>
                )}
                {resumen.etiquetas > 0 && (
                    <Chip tono="bg-amber-100 text-amber-800" icono={Tag} onClick={() => abrir('etiquetas')}>
                        {resumen.etiquetas} {resumen.etiquetas === 1 ? 'etiqueta' : 'etiquetas'} por cambiar
                    </Chip>
                )}
                {porCatalogo > 0 && (
                    <Chip tono="bg-green-100 text-green-800" icono={PackagePlus} onClick={() => abrir('catalogo')}>
                        {porCatalogo} por agregar al catálogo
                    </Chip>
                )}
                {isAdmin && (resumen.revisar ?? 0) > 0 && (
                    <Chip tono="bg-purple-100 text-purple-800" icono={ClipboardCheck} onClick={() => abrir('revisar')}>
                        {resumen.revisar} por revisar
                    </Chip>
                )}
            </div>}

            <Modal isOpen={abierto === 'etiquetas'} onClose={() => setAbierto(null)} title="Etiquetas por cambiar" size="2xl">
                <p className="text-sm text-gray-600 mb-3">
                    Llegó una factura con otro costo y el precio cambió solo. Cambie la etiqueta en la góndola y márquela como lista.
                </p>
                {etiquetas.length === 0 ? <p className="text-sm text-gray-500">No queda ninguna.</p> : (
                    <table className="w-full text-sm">
                        <thead className="text-xs text-gray-500 uppercase bg-gray-50">
                            <tr><th className="p-2 text-left">Producto</th><th className="p-2 text-right">Antes</th><th className="p-2 text-right">Ahora</th><th className="p-2" /></tr>
                        </thead>
                        <tbody>
                            {etiquetas.map(e => (
                                <tr key={e.product_id} className="border-b last:border-0">
                                    <td className="p-2">{e.name}{e.code && <div className="text-[11px] text-gray-400">{e.code}</div>}</td>
                                    <td className="p-2 text-right text-gray-500 line-through tabular-nums">{plata(e.precio_anterior)}</td>
                                    <td className="p-2 text-right font-bold tabular-nums">{plata(e.precio_nuevo)}</td>
                                    <td className="p-2 text-right"><Button size="sm" onClick={() => etiquetaLista(e.product_id)}><Icon icon={Check} className="w-4 h-4" /> Lista</Button></td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                )}
            </Modal>

            <Modal isOpen={abierto === 'catalogo' && !ficha} onClose={() => setAbierto(null)} title="Por agregar al catálogo" size="3xl">
                {catalogo && catalogo.sueltos.length + catalogo.nacidos.length === 0 && (
                    <p className="text-sm text-gray-500">No queda nada por agregar.</p>
                )}
                {catalogo && catalogo.sueltos.length > 0 && (
                    <section className="mb-5">
                        <h4 className="font-semibold text-gray-800 mb-1">Se venden sin estar en el catálogo</h4>
                        <p className="text-xs text-gray-500 mb-1">
                            Se escanearon y se cobraron como Venta Rápida. Al agregarlos, el código y el último precio ya vienen puestos;
                            falta el nombre y la categoría. Si no se agregan, el sistema los crea solo a la tercera venta al mismo precio.
                        </p>
                        <ul className="divide-y text-sm">
                            {catalogo.sueltos.map(s => (
                                <li key={s.code} className="py-2 flex items-center justify-between gap-3">
                                    <span>
                                        <span className="font-mono">{s.code}</span>{s.nombre && <> · {s.nombre}</>}
                                        <span className="text-gray-500"> · {s.ventas} {s.ventas === 1 ? 'venta' : 'ventas'} · último precio {plata(s.precio)}</span>
                                    </span>
                                    <Button size="sm" onClick={() => agregar(s)}><Icon icon={PackagePlus} className="w-4 h-4" /> Agregar</Button>
                                </li>
                            ))}
                        </ul>
                    </section>
                )}
                {catalogo && catalogo.nacidos.length > 0 && (
                    <section>
                        <h4 className="font-semibold text-gray-800 mb-1">Se agregaron solos: falta nombre o categoría</h4>
                        <p className="text-xs text-gray-500 mb-1">El sistema los creó con el precio que se cobró tres veces. Complete cómo se llaman y su categoría.</p>
                        <ul className="divide-y text-sm">
                            {catalogo.nacidos.map(n => (
                                <li key={n.id} className="py-2 flex items-center justify-between gap-3">
                                    <span>{n.name} <span className="font-mono text-gray-500">· {n.code}</span><span className="text-gray-500"> · {plata(n.precio)}</span></span>
                                    <Button size="sm" variant="secondary" onClick={() => completar(n.code)}>Completar</Button>
                                </li>
                            ))}
                        </ul>
                    </section>
                )}
            </Modal>

            {ficha && (
                <ProductFormModal
                    isOpen
                    onClose={() => setFicha(null)}
                    product={ficha.product}
                    inicial={ficha.inicial}
                    suppliers={proveedores}
                    onSave={guardado}
                />
            )}

            <Modal isOpen={abierto === 'revisar'} onClose={() => setAbierto(null)} title="Por revisar" size="3xl">
                {vacio && <p className="text-sm text-gray-500">No queda nada por revisar.</p>}
                {revisar?.descargaParada && (
                    <section className="mb-5">
                        <h4 className="font-semibold text-gray-800 mb-1">La descarga de facturas no está corriendo</h4>
                        <p className="text-sm text-gray-700">
                            La última descarga del SII que terminó bien fue el {fecha(revisar.descargaParada.desde)} (hace {revisar.descargaParada.dias} días).
                            Mientras no corra, las facturas nuevas no llegan solas. Revise que la torre esté encendida y con internet.
                        </p>
                    </section>
                )}
                {incidencias.length > 0 && (
                    <section className="mb-5">
                        <h4 className="font-semibold text-gray-800 mb-1">Facturas: lo que no se resolvió solo</h4>
                        <p className="text-xs text-gray-500 mb-1">Lo demás siguió su curso; esto quedó sin aplicar hasta que alguien lo mire.</p>
                        <ul className="divide-y text-sm">
                            {incidencias.map(i => (
                                <li key={i.id} className="py-2 flex items-start justify-between gap-3">
                                    <span>
                                        <strong>{TITULO_INCIDENCIA[i.tipo] || 'Revisar'}</strong> · {i.detalle}
                                        {i.veces > 1 && <span className="text-xs text-gray-500"> ({i.veces} veces, la última {fecha(i.ultimo_at)})</span>}
                                    </span>
                                    {botonRevisado('incidencia', i.id)}
                                </li>
                            ))}
                        </ul>
                    </section>
                )}
                {revisar && revisar.diferencias.length > 0 && (
                    <section className="mb-5">
                        <h4 className="font-semibold text-gray-800 mb-1">Diferencias de caja sobre $2.000</h4>
                        <ul className="divide-y text-sm">
                            {revisar.diferencias.map(d => (
                                <li key={d.id} className="py-2 flex items-center justify-between gap-3">
                                    <span>{d.cajera} · cierre {fecha(d.end_time)} · <strong className={d.diferencia < 0 ? 'text-red-700' : 'text-green-700'}>{d.diferencia < 0 ? 'faltaron' : 'sobraron'} {plata(Math.abs(d.diferencia))}</strong></span>
                                    {botonRevisado('diferencia', d.id)}
                                </li>
                            ))}
                        </ul>
                    </section>
                )}
                {revisar && revisar.sinContar.length > 0 && (
                    <section className="mb-5">
                        <h4 className="font-semibold text-gray-800 mb-1">Turnos que quedaron sin contar</h4>
                        <p className="text-xs text-gray-500 mb-1">La cajera no cerró y el turno lo cerró quien entró después: nadie contó la plata.</p>
                        <ul className="divide-y text-sm">
                            {revisar.sinContar.map(s => (
                                <li key={s.id} className="py-2 flex items-center justify-between gap-3">
                                    <span>{s.cajera} · {fecha(s.start_time)} → {fecha(s.end_time)}</span>
                                    {botonRevisado('sin_contar', s.id)}
                                </li>
                            ))}
                        </ul>
                    </section>
                )}
                {revisar && revisar.bajoCosto.length > 0 && (
                    <section className="mb-5">
                        <h4 className="font-semibold text-gray-800 mb-1">Se vende bajo el costo</h4>
                        <p className="text-xs text-gray-500 mb-1">El precio que tecleó la caja tres veces queda bajo el costo de la factura: un error de tipeo o una venta registrada por menos.</p>
                        <ul className="divide-y text-sm">
                            {revisar.bajoCosto.map(p => (
                                <li key={p.id} className="py-2 flex items-center justify-between gap-3">
                                    <span>{p.name} · se cobra {plata(p.precio)} · cuesta {plata(p.costo)} + IVA</span>
                                    {botonRevisado('bajo_costo', p.id)}
                                </li>
                            ))}
                        </ul>
                    </section>
                )}
                {revisar && revisar.faltantes.length > 0 && (
                    <section>
                        <h4 className="font-semibold text-gray-800 mb-1">No llegó: reclamar al proveedor</h4>
                        <ul className="divide-y text-sm">
                            {revisar.faltantes.map(f => (
                                <li key={f.id} className="py-2 flex items-center justify-between gap-3">
                                    <span>{f.proveedor} · {f.producto} · faltaron <strong>{f.falto}</strong>{f.costo ? ` (${plata(f.falto * f.costo)})` : ''} · factura #{f.folio}</span>
                                    {botonRevisado('faltante', f.id)}
                                </li>
                            ))}
                        </ul>
                    </section>
                )}
            </Modal>
        </>
    );
};
