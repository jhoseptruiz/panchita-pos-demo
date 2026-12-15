// src/views/RecepcionView.tsx
//
// Recepción de mercadería desde la factura electrónica.
//
// El flujo formal de compras son tres toques en tres momentos distintos para un
// solo evento real: el proveedor llega con la mercadería y la factura juntas.
// El paso final —el que mete el costo real— quedaba pateado y no llegaba nunca.
// Acá el documento ya está esperando, la grilla ya está llena y los precios ya
// están calculados: la persona confirma, no digita.
//
// La reciben las cajeras ("Plan — Salida a producción", Rec1–Rec3): qué
// producto es cada línea lo decide el sistema; ellas confirman lo que llegó
// (si faltó algo, bajan esa cantidad) y corrigen los nombres raros de lo que
// nace de factura. Las dudas y el "Ignorar" son del admin.
//
// Vive dentro de Pedidos a Proveedores, como la etapa "Por recibir" (D6): si
// la factura es de un proveedor con un pedido abierto, recibirla lo cubre (D4).

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Inbox, EyeOff, AlertTriangle, PackageCheck, Zap, FileText, History, HelpCircle, ClipboardCheck, CheckCircle, PlusCircle, Pencil } from 'lucide-react';
import { useAppContext } from '../contexts/AppContext';
import { useAuth } from '../contexts/AuthContext';
import { apiService } from '../services/apiService';
import { useCambios } from '../hooks/useCambios';
import { Button } from '../components/ui/Button';
import { Icon } from '../components/ui/Icon';

const TIPO_DOC: Record<number, string> = {
    33: 'Factura', 34: 'Factura exenta', 39: 'Boleta', 41: 'Boleta exenta',
    46: 'Factura de compra', 52: 'Guía de despacho',
    56: 'Nota de débito', 61: 'Nota de crédito',
};

interface Resumen {
    por_recibir: number; recibidos: number; anulados: number;
    servicios: number; guias_sueltas: number; en_duda: number;
    notas_credito: number; no_son_compra: number;
}

interface DocumentoLista {
    id: string; doc_type: number; folio: string; issuer_name: string;
    issue_date: string; total_amount: string; status: string; kind: string;
    lineas: number; lineas_vinculadas: number; lineas_en_duda: number;
    // D7: el pedido que cubre, para verlo sin abrir la factura.
    pedido?: { id: string; order_date: string } | null;
}

// D7: un producto del pedido que todavía falta, propuesto para una línea que nacería nueva.
interface Opcion {
    productId: string; nombre: string; pack: number; packPor: string | null;
    score: number; razon: string | null; costoUnitario: number | null;
}

interface ItemPedido {
    product_id: string; nombre: string; pedido: number; recibido: number; en_factura: number;
}

interface Linea {
    id: string; line_no: number; name: string; supplier_code: string | null;
    ean13: string | null; quantity: string; unit_cost_final: string | null;
    pack_factor: string; suggested_price: string | null; status: string;
    other_tax_amount: string; discount_amount: string;
    product_id: string | null; producto_nombre: string | null;
    producto_costo: string | null; producto_costo_origen: string | null;
    producto_stock: string | null;
    match_method: string | null;
    // A qué va al recibir, con las reglas de quickReceive (dteQuery.service.js).
    va_a: 'producto' | 'existente' | 'nuevo' | 'nada';
    destino_nombre: string;
    se_puede_renombrar: boolean;
    opciones?: Opcion[];
    propuesta?: Opcion | null;
}

interface Excepcion {
    supplier_code: string | null; name: string; ean13: string | null;
    issuer_name: string; veces: number; ultima_vez: string;
    costo_promedio: number | null; producto_sugerido_nombre: string | null;
}

interface PedidoCubierto {
    id: string; status: string; order_date: string; expected_delivery_date: string | null;
    lineas: number; completas: number;
    items?: ItemPedido[];
}

interface Detalle extends DocumentoLista {
    supplier_name: string | null;
    // D4: el pedido que esta factura cubre (o cubriría al confirmarla).
    pedido: PedidoCubierto | null;
    // Sin productos reconocidos, el único pedido abierto del proveedor: se une si se confirma alguna línea.
    pedidoPosible?: PedidoCubierto | null;
    lineas_detalle?: Linea[];
    lineas: any;
    guias_consolidadas: { id: string; folio: string; issue_date: string; status: string }[];
}

const plata = (v: number | string | null | undefined) =>
    v === null || v === undefined || v === '' ? '—'
        : `$${Math.round(Number(v)).toLocaleString('es-CL')}`;

const Chip: React.FC<{ label: string; valor: number; tono?: string }> = ({ label, valor, tono = 'bg-gray-100 text-gray-700' }) => (
    <div className={`px-3 py-1.5 rounded-lg ${tono}`}>
        <span className="font-bold tabular-nums">{valor}</span>
        <span className="ml-1.5 text-xs opacity-80">{label}</span>
    </div>
);

export const RecepcionView: React.FC<{ embebida?: boolean; onCambio?: () => void; abrirId?: string }> = ({ embebida = false, onCambio, abrirId }) => {
    const { showModal } = useAppContext();
    const [resumen, setResumen] = useState<Resumen | null>(null);
    const [docs, setDocs] = useState<DocumentoLista[]>([]);
    const [seleccionado, setSeleccionado] = useState<Detalle | null>(null);
    const [cargando, setCargando] = useState(true);
    const [recibiendo, setRecibiendo] = useState(false);
    const [tab, setTab] = useState<'recibir' | 'duda' | 'historial'>('recibir');
    const [excepciones, setExcepciones] = useState<Excepcion[]>([]);
    const [historial, setHistorial] = useState<DocumentoLista[]>([]);
    const { isAdmin } = useAuth();
    // Rec2 y Rec3: lo que la cajera cambió antes de confirmar, por línea.
    const [faltoAlgo, setFaltoAlgo] = useState(false);
    const [llego, setLlego] = useState<Record<string, string>>({});
    const [nombres, setNombres] = useState<Record<string, string>>({});
    // D7: las líneas que quien recibe confirmó como un producto del pedido, con cuántos trae.
    const [asignar, setAsignar] = useState<Record<string, { productId: string; nombre: string; pack: string }>>({});
    // Las preguntas contestadas «No»: nacen nuevas, como siempre.
    const [noEs, setNoEs] = useState<Record<string, boolean>>({});
    const [renombrando, setRenombrando] = useState<Record<string, boolean>>({});
    // La cajera ve la lista simple; costos, códigos, pack y la tabla del pedido son del admin.
    const [verDetalle, setVerDetalle] = useState(false);

    const cargarBandeja = useCallback(async () => {
        setCargando(true);
        try {
            const [r, b] = await Promise.all([
                apiService.get<Resumen>('/dte/resumen'),
                apiService.get<{ documentos: DocumentoLista[] }>('/dte?estado=pendiente&soloCompras=1&limite=60'),
            ]);
            setResumen(r);
            // Lo que no es una compra (notas de crédito, boletas) ya lo dejó
            // fuera el backend; acá sólo quedan los servicios (luz, gas), que
            // sí son compras pero van a gastos y no a stock.
            setDocs(b.documentos.filter(d => d.kind !== 'servicio'));
        } catch {
            showModal('Error', 'No se pudo cargar la bandeja de documentos.', 'error');
        } finally {
            setCargando(false);
        }
    }, [showModal]);

    useEffect(() => { cargarBandeja(); }, [cargarBandeja]);
    // D5: lo que se recibe en el teléfono o llega del SII aparece sin recargar.
    useCambios(['recepcion'], cargarBandeja);

    useEffect(() => {
        if (tab === 'duda' && excepciones.length === 0) {
            apiService.get<Excepcion[]>('/dte/excepciones?limite=80')
                .then(setExcepciones).catch(() => {});
        }
        if (tab === 'historial' && historial.length === 0) {
            apiService.get<{ documentos: DocumentoLista[] }>('/dte?estado=procesado&limite=60')
                .then(r => setHistorial(r.documentos)).catch(() => {});
        }
    }, [tab, excepciones.length, historial.length]);

    const abrir = useCallback(async (id: string) => {
        try {
            const d = await apiService.get<Detalle>(`/dte/${id}`);
            setSeleccionado(d);
        } catch {
            showModal('Error', 'No se pudo abrir el documento.', 'error');
        }
    }, [showModal]);

    // D7: al llegar desde un pedido, su factura ya abierta (si sigue por recibir).
    // Una sola vez: si no, cada recarga de la lista la volvía a abrir.
    const yaAbierta = useRef<string | null>(null);
    useEffect(() => {
        if (abrirId && abrirId !== yaAbierta.current && docs.some(d => d.id === abrirId)) {
            yaAbierta.current = abrirId;
            abrir(abrirId);
        }
    }, [abrirId, docs, abrir]);

    const confirmar = async () => {
        if (!seleccionado) return;
        setRecibiendo(true);
        try {
            const overrides: Record<string, { quantityReceived?: number; name?: string; productId?: string; packFactor?: number }> = {};
            for (const l of lineas) {
                const cantidad = llego[l.id];
                if (faltoAlgo && cantidad !== undefined && cantidad !== '' && Number(cantidad) < Number(l.quantity)) {
                    overrides[l.id] = { ...overrides[l.id], quantityReceived: Math.max(0, Number(cantidad)) };
                }
                const a = asignar[l.id];
                if (a) {
                    // D7: es ese producto del pedido; la recepción aprende el vínculo con su pack.
                    overrides[l.id] = { ...overrides[l.id], productId: a.productId, packFactor: Math.max(1, Number(a.pack) || 1) };
                    continue;
                }
                const nombre = nombres[l.id]?.trim();
                if (l.se_puede_renombrar && nombre && nombre !== l.destino_nombre) {
                    overrides[l.id] = { ...overrides[l.id], name: nombre };
                }
            }
            const r = await apiService.post<any>(`/dte/${seleccionado.id}/recibir`, { overrides });
            const pedido = r.pedido
                ? ` · Cubre el pedido del ${new Date(seleccionado.pedido?.order_date || Date.now()).toLocaleDateString('es-CL')}: ` +
                  (r.pedido.estado === 'valorizado' ? 'ya llegó todo.' : `faltan ${r.pedido.lineasPorLlegar} producto(s), siguen en Pedidos.`)
                : '';
            showModal(
                'Recepción confirmada',
                verDetalle
                    ? `${r.lineas} líneas · ${r.productosCreados} productos nuevos (pendientes) · ` +
                      `${r.costosActualizados} costos actualizados con el valor real de la factura` +
                      (r.faltantes ? ` · ${r.faltantes} con faltante, para reclamar al proveedor` : '') + pedido +
                      (pedido ? '' : '.')
                    : 'Recepción registrada.' +
                      (r.productosCreados ? ` ${r.productosCreados} producto(s) nuevo(s): el precio se asigna en la primera venta.` : '') +
                      (r.faltantes ? ' Los faltantes quedaron registrados para el reclamo al proveedor.' : '') + pedido,
                'success'
            );
            setSeleccionado(null);
            cargarBandeja();
            onCambio?.();
            window.dispatchEvent(new Event('avisos:recargar'));
        } catch (e: any) {
            showModal('No se pudo recibir', e?.message || 'Error desconocido', 'error');
        } finally {
            setRecibiendo(false);
        }
    };

    const ignorar = async () => {
        if (!seleccionado) return;
        try {
            await apiService.post(`/dte/${seleccionado.id}/ignorar`, {});
            setSeleccionado(null);
            cargarBandeja();
            onCambio?.();
            window.dispatchEvent(new Event('avisos:recargar'));
        } catch (e: any) {
            showModal('No se pudo ignorar', e?.message || 'Error desconocido', 'error');
        }
    };

    const lineas: Linea[] = (seleccionado?.lineas as any) || [];
    const nuevos = lineas.filter(l => l.va_a === 'nuevo' && !asignar[l.id]).length;
    const todoCalza = lineas.length > 0 && nuevos === 0;

    // Al cambiar de documento, se parte de cero: "llegó todo".
    useEffect(() => { setFaltoAlgo(false); setLlego({}); setNombres({}); setAsignar({}); setNoEs({}); setRenombrando({}); }, [seleccionado?.id]);

    // D7: cuántas unidades de cada producto del pedido trae esta factura, con lo confirmado recién.
    const cantidadQueLlega = (l: Linea) => {
        const c = llego[l.id];
        return faltoAlgo && c !== undefined && c !== '' ? Math.min(Number(l.quantity), Math.max(0, Number(c))) : Number(l.quantity);
    };
    const itemsPedido = ((seleccionado?.pedido ?? seleccionado?.pedidoPosible)?.items || []).map(it => {
        let enFactura = 0;
        for (const l of lineas) {
            const a = asignar[l.id];
            if (a?.productId === it.product_id) enFactura += cantidadQueLlega(l) * (Math.max(1, Number(a.pack) || 1));
            else if (!a && l.va_a === 'producto' && l.product_id === it.product_id) enFactura += cantidadQueLlega(l) * (Number(l.pack_factor) || 1);
        }
        return { ...it, enFactura };
    });
    const elegir = (l: Linea, o: Opcion | undefined) => setAsignar(prev => {
        const sig = { ...prev };
        if (o) sig[l.id] = { productId: o.productId, nombre: o.nombre, pack: String(o.pack) };
        else delete sig[l.id];
        return sig;
    });
    const unidades = (n: number) => Number.isInteger(n) ? n : Math.round(n * 10) / 10;
    // ❓: nacería nuevo y se parece a algo que falta del pedido. Se contesta antes de confirmar.
    const esPregunta = (l: Linea) => l.va_a === 'nuevo' && !!l.propuesta && !asignar[l.id] && !noEs[l.id];
    const sinContestar = verDetalle ? 0 : lineas.filter(esPregunta).length;
    const faltanDelPedido = itemsPedido.filter(it => it.recibido + it.enFactura < it.pedido * 0.98);
    const enPedido = new Set(itemsPedido.map(it => it.product_id));
    const packDe = (l: Linea) => asignar[l.id] ? Math.max(1, Number(asignar[l.id].pack) || 1) : Number(l.pack_factor) || 1;

    // La lista de quien recibe: qué llegó, en unidades que se cuentan (cajetillas,
    // no "0,2 cartón"), y lo dudoso como una pregunta de sí o no.
    const renderSimple = () => (
        <div className="px-4 sm:px-5 py-3">
            <p className="text-[11px] uppercase tracking-wide font-semibold text-gray-500 mb-1">Productos de la factura</p>
            <ul className="divide-y divide-gray-100">
                {lineas.filter(l => l.va_a !== 'nada').map(l => {
                    const a = asignar[l.id];
                    const pack = packDe(l);
                    const facturadas = Number(l.quantity) * pack;
                    const pregunta = esPregunta(l);
                    const nuevo = !a && l.va_a === 'nuevo' && !pregunta;
                    const nombre = a ? a.nombre : nuevo ? (nombres[l.id] ?? l.destino_nombre) : l.destino_nombre;
                    const extra = !a && l.va_a !== 'nuevo' && !!seleccionado?.pedido && !!l.product_id && !enPedido.has(l.product_id);
                    const v = llego[l.id];
                    return (
                        <li key={l.id} className="py-2.5 flex items-start gap-2.5">
                            <Icon icon={pregunta ? HelpCircle : nuevo ? PlusCircle : CheckCircle}
                                className={`w-5 h-5 mt-0.5 shrink-0 ${pregunta ? 'text-amber-500' : nuevo ? 'text-blue-500' : 'text-green-600'}`} />
                            <div className="flex-1 min-w-0">
                                {nuevo && renombrando[l.id] ? (
                                    <input
                                        autoFocus
                                        className="w-full border border-gray-300 rounded px-2 py-1 text-sm"
                                        value={nombres[l.id] ?? l.destino_nombre}
                                        onChange={(e) => setNombres(prev => ({ ...prev, [l.id]: e.target.value }))}
                                        onBlur={() => setRenombrando(prev => ({ ...prev, [l.id]: false }))}
                                    />
                                ) : (
                                    <div className="text-gray-800 font-medium">
                                        {nombre}
                                        {nuevo && l.se_puede_renombrar && (
                                            <button className="ml-2 align-middle text-gray-400 hover:text-gray-700" title="Corregir el nombre"
                                                onClick={() => setRenombrando(prev => ({ ...prev, [l.id]: true }))}><Icon icon={Pencil} className="w-3.5 h-3.5" /></button>
                                        )}
                                    </div>
                                )}
                                {pregunta && (
                                    <div className="mt-1.5 flex flex-wrap items-center gap-2">
                                        <span className="text-sm text-amber-900">¿Es <strong>{l.propuesta!.nombre}</strong>?</span>
                                        <button className="px-5 py-1.5 rounded-lg bg-green-600 text-white text-sm font-semibold"
                                            onClick={() => elegir(l, l.propuesta!)}>Sí</button>
                                        <button className="px-5 py-1.5 rounded-lg bg-gray-200 text-gray-800 text-sm font-semibold"
                                            onClick={() => setNoEs(prev => ({ ...prev, [l.id]: true }))}>No</button>
                                    </div>
                                )}
                                {a && (
                                    <div className="text-[11px] text-green-700">
                                        Del pedido · <button className="underline" onClick={() => elegir(l, undefined)}>Deshacer</button>
                                    </div>
                                )}
                                {extra && <div className="text-[11px] text-gray-500">No estaba en el pedido</div>}
                                {nuevo && (
                                    <div className="text-[11px] text-gray-500">
                                        Producto nuevo: el precio se asigna en la primera venta
                                        {noEs[l.id] && <> · <button className="underline" onClick={() => setNoEs(prev => {
                                            const sig = { ...prev }; delete sig[l.id]; return sig;
                                        })}>Deshacer</button></>}
                                    </div>
                                )}
                            </div>
                            {!pregunta && (
                                faltoAlgo ? (
                                    <input
                                        type="number" min={0} max={facturadas}
                                        className="w-20 border border-gray-300 rounded px-2 py-1 text-right text-lg tabular-nums shrink-0"
                                        value={v === undefined ? String(unidades(facturadas)) : v === '' ? '' : String(unidades(Number(v) * pack))}
                                        onChange={(e) => setLlego(prev => ({ ...prev, [l.id]: e.target.value === '' ? '' : String(Number(e.target.value) / pack) }))}
                                    />
                                ) : (
                                    <span className="text-lg font-bold tabular-nums text-gray-800 shrink-0">{unidades(cantidadQueLlega(l) * pack)}</span>
                                )
                            )}
                        </li>
                    );
                })}
            </ul>
            {seleccionado?.pedido && (
                <p className={`mt-3 text-sm rounded-lg px-3 py-2 ${faltanDelPedido.length ? 'bg-amber-50 text-amber-900' : 'bg-green-50 text-green-900'}`}>
                    {faltanDelPedido.length
                        ? <>Pendiente del pedido: {faltanDelPedido.map(it => `${it.nombre} (${unidades(it.pedido - it.recibido - it.enFactura)})`).join(' · ')}</>
                        : <>Con esta factura, el pedido queda completo.</>}
                </p>
            )}
        </div>
    );

    return (
        <div className={`${embebida ? '' : 'p-4 sm:p-6'} h-full flex flex-col gap-4`}>
            {/* Dentro de Pedidos, el "por recibir" ya está en la barra de etapas: sin la fila de contadores, la factura tiene más alto. */}
            {!embebida && <div className="flex flex-wrap items-center justify-between gap-3">
                <h1 className="text-2xl font-bold text-gray-800 flex items-center gap-2">
                    <Icon icon={Inbox} className="w-6 h-6 text-blue-600" />
                    Recepción de mercadería
                </h1>
                {resumen && (
                    <div className="flex flex-wrap gap-2 text-sm">
                        <Chip label="por recibir" valor={resumen.por_recibir} tono="bg-blue-100 text-blue-800" />
                        <Chip label="recibidos" valor={resumen.recibidos} tono="bg-green-100 text-green-800" />
                        {isAdmin && <Chip label="en duda" valor={resumen.en_duda} tono="bg-amber-100 text-amber-800" />}
                        <Chip label="servicios" valor={resumen.servicios} />
                        <Chip label="notas de crédito" valor={resumen.notas_credito} />
                        <Chip label="anulados" valor={resumen.anulados} />
                    </div>
                )}
            </div>}

            <div className="flex gap-1 border-b border-gray-200">
                {([
                    ['recibir', 'Por recibir', Inbox],
                    ...(isAdmin ? [['duda', `En duda${resumen?.en_duda ? ` (${resumen.en_duda})` : ''}`, HelpCircle] as const] : []),
                    ['historial', embebida ? 'Facturas recibidas' : 'Historial', History],
                ] as const).map(([id, label, icono]) => (
                    <button
                        key={id}
                        onClick={() => setTab(id)}
                        className={`px-4 py-2 text-sm font-medium flex items-center gap-1.5 border-b-2 -mb-px transition-colors ${
                            tab === id
                                ? 'border-blue-600 text-blue-700'
                                : 'border-transparent text-gray-500 hover:text-gray-700'}`}
                    >
                        <Icon icon={icono} className="w-4 h-4" /> {label}
                    </button>
                ))}
            </div>

            {tab === 'duda' && (
                <div className="bg-white rounded-xl border border-gray-200 flex-1 overflow-auto min-h-0">
                    <div className="px-4 py-3 border-b border-gray-100">
                        <p className="text-sm font-semibold text-gray-700">Productos que necesitan una decisión</p>
                        <p className="text-xs text-gray-500 mt-0.5">
                            Ordenados por cuántas veces aparecieron. Los de arriba son los que mueven el negocio;
                            los de abajo, si el sistema se equivoca, se corrigen solos la próxima vez.
                        </p>
                    </div>
                    <table className="w-full text-sm">
                        <thead className="bg-gray-50 sticky top-0">
                            <tr className="text-[11px] uppercase tracking-wide text-gray-500">
                                <th className="text-right font-medium px-4 py-2 w-16">Veces</th>
                                <th className="text-left font-medium px-3 py-2">En la factura</th>
                                <th className="text-left font-medium px-3 py-2">Proveedor</th>
                                <th className="text-left font-medium px-3 py-2">Candidato propuesto</th>
                                <th className="text-right font-medium px-4 py-2">Costo prom.</th>
                            </tr>
                        </thead>
                        <tbody>
                            {excepciones.map((e, i) => (
                                <tr key={i} className="border-b border-gray-100 last:border-0">
                                    <td className="px-4 py-2.5 text-right tabular-nums font-bold text-gray-700">{e.veces}</td>
                                    <td className="px-3 py-2.5">
                                        <div className="text-gray-800">{e.name}</div>
                                        {e.supplier_code && <div className="text-[11px] text-gray-400">cód. {e.supplier_code}</div>}
                                    </td>
                                    <td className="px-3 py-2.5 text-gray-600 text-xs">{(e.issuer_name || '').slice(0, 28)}</td>
                                    <td className="px-3 py-2.5">
                                        {e.producto_sugerido_nombre
                                            ? <span className="text-amber-800">{e.producto_sugerido_nombre}</span>
                                            : <span className="text-gray-400 text-xs">sin candidato</span>}
                                    </td>
                                    <td className="px-4 py-2.5 text-right tabular-nums text-gray-700">{plata(e.costo_promedio)}</td>
                                </tr>
                            ))}
                            {excepciones.length === 0 && (
                                <tr><td colSpan={5} className="px-4 py-6 text-center text-sm text-gray-500">
                                    No hay productos en duda.
                                </td></tr>
                            )}
                        </tbody>
                    </table>
                </div>
            )}

            {tab === 'historial' && (
                <div className="bg-white rounded-xl border border-gray-200 flex-1 overflow-auto min-h-0">
                    <table className="w-full text-sm">
                        <thead className="bg-gray-50 sticky top-0">
                            <tr className="text-[11px] uppercase tracking-wide text-gray-500">
                                <th className="text-left font-medium px-4 py-2">Fecha</th>
                                <th className="text-left font-medium px-3 py-2">Proveedor</th>
                                <th className="text-left font-medium px-3 py-2">Documento</th>
                                <th className="text-right font-medium px-3 py-2">Líneas</th>
                                <th className="text-right font-medium px-4 py-2">Total</th>
                            </tr>
                        </thead>
                        <tbody>
                            {historial.map(d => (
                                <tr key={d.id} className="border-b border-gray-100 last:border-0">
                                    <td className="px-4 py-2.5 text-gray-600 tabular-nums">{String(d.issue_date).slice(0, 10)}</td>
                                    <td className="px-3 py-2.5 text-gray-800">{(d.issuer_name || '').slice(0, 34)}</td>
                                    <td className="px-3 py-2.5 text-gray-500 text-xs">{TIPO_DOC[d.doc_type]} #{d.folio}</td>
                                    <td className="px-3 py-2.5 text-right tabular-nums text-gray-600">{d.lineas}</td>
                                    <td className="px-4 py-2.5 text-right tabular-nums font-medium">{plata(d.total_amount)}</td>
                                </tr>
                            ))}
                            {historial.length === 0 && (
                                <tr><td colSpan={5} className="px-4 py-6 text-center text-sm text-gray-500">
                                    Todavía no se recibió ningún documento.
                                </td></tr>
                            )}
                        </tbody>
                    </table>
                </div>
            )}

            <div className={`flex-1 grid grid-cols-1 xl:grid-cols-[minmax(300px,380px)_1fr] gap-4 min-h-0 ${tab === 'recibir' ? '' : 'hidden'}`}>
                {/* ---- Bandeja ---- */}
                {/* En tablet no caben las dos columnas: con una factura abierta, la lista se esconde. */}
                <div className={`bg-white rounded-xl border border-gray-200 flex-col min-h-0 ${seleccionado ? 'hidden xl:flex' : 'flex'}`}>
                    <div className="px-4 py-3 border-b border-gray-100 text-sm font-semibold text-gray-700">
                        Documentos esperando ({docs.length})
                    </div>
                    <div className="overflow-y-auto flex-1">
                        {cargando && <p className="p-4 text-sm text-gray-500">Cargando…</p>}
                        {!cargando && docs.length === 0 && (
                            <p className="p-4 text-sm text-gray-500">No hay documentos pendientes de recibir.</p>
                        )}
                        {docs.map(d => (
                            <button
                                key={d.id}
                                onClick={() => abrir(d.id)}
                                className={`w-full text-left px-4 py-3 border-b border-gray-100 hover:bg-blue-50 transition-colors ${
                                    seleccionado?.id === d.id ? 'bg-blue-50 border-l-4 border-l-blue-600' : ''}`}
                            >
                                <div className="flex justify-between items-baseline gap-2">
                                    <span className="font-semibold text-sm text-gray-800 truncate">
                                        {d.issuer_name || 'Sin nombre'}
                                    </span>
                                    <span className="text-sm font-bold tabular-nums text-gray-700 shrink-0">
                                        {plata(d.total_amount)}
                                    </span>
                                </div>
                                <div className="flex items-center gap-2 mt-1 text-[11px] text-gray-500">
                                    <span>{TIPO_DOC[d.doc_type] || `Tipo ${d.doc_type}`} #{d.folio}</span>
                                    <span>·</span>
                                    <span>{String(d.issue_date).slice(0, 10)}</span>
                                    <span>·</span>
                                    <span>{d.lineas} líneas</span>
                                    {d.lineas_en_duda > 0 && (
                                        <span className="ml-auto px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-medium">
                                            {d.lineas_en_duda} en duda
                                        </span>
                                    )}
                                </div>
                                {d.pedido && (
                                    <div className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-green-800 bg-green-100 rounded px-1.5 py-0.5">
                                        <Icon icon={ClipboardCheck} className="w-3 h-3" />
                                        Pedido del {new Date(d.pedido.order_date).toLocaleDateString('es-CL')}
                                    </div>
                                )}
                            </button>
                        ))}
                    </div>
                </div>

                {/* ---- Detalle ---- */}
                <div className={`bg-white rounded-xl border border-gray-200 flex-col min-h-0 ${seleccionado ? 'flex' : 'hidden xl:flex'}`}>
                    {!seleccionado ? (
                        <div className="flex-1 flex flex-col items-center justify-center text-gray-400 gap-2 p-8">
                            <Icon icon={FileText} className="w-10 h-10" />
                            <p className="text-sm">Seleccione un documento de la lista</p>
                        </div>
                    ) : (
                        <>
                            {/* Encabezado, pedido y líneas se desplazan juntos: en la tablet el
                                encabezado fijo dejaba una línea de tabla a la vista. */}
                            <div className="overflow-auto flex-1 min-h-0">
                            <div className="px-4 sm:px-5 py-3 border-b border-gray-100">
                                <button
                                    className="xl:hidden mb-2 text-sm font-medium text-blue-700 hover:text-blue-900"
                                    onClick={() => setSeleccionado(null)}
                                >
                                    ← Documentos ({docs.length})
                                </button>
                                <div className="flex flex-wrap items-baseline justify-between gap-2">
                                    <div>
                                        <h2 className="font-bold text-gray-800">{seleccionado.issuer_name}</h2>
                                        <p className="text-xs text-gray-500 mt-0.5">
                                            {TIPO_DOC[seleccionado.doc_type]} #{seleccionado.folio} ·{' '}
                                            {String(seleccionado.issue_date).slice(0, 10)}
                                        </p>
                                    </div>
                                    <span className="text-xl font-bold tabular-nums text-gray-800">
                                        {plata(seleccionado.total_amount)}
                                    </span>
                                </div>
                                {!verDetalle && seleccionado.pedido && (
                                    <div className="mt-1.5 inline-flex items-center gap-1 text-xs font-medium text-green-800 bg-green-100 rounded px-2 py-0.5">
                                        <Icon icon={ClipboardCheck} className="w-3.5 h-3.5" />
                                        Pedido del {new Date(seleccionado.pedido.order_date).toLocaleDateString('es-CL')}
                                    </div>
                                )}
                                {!seleccionado.pedido && seleccionado.pedidoPosible && (
                                    <div className="mt-1.5 inline-flex items-center gap-1 text-xs font-medium text-amber-800 bg-amber-100 rounded px-2 py-0.5">
                                        <Icon icon={ClipboardCheck} className="w-3.5 h-3.5" />
                                        Puede ser del pedido del {new Date(seleccionado.pedidoPosible.order_date).toLocaleDateString('es-CL')}: confirme los productos que correspondan
                                    </div>
                                )}

                                {verDetalle && seleccionado.pedido && (
                                    <p className="mt-2 text-xs bg-green-50 text-green-900 rounded-lg px-2.5 py-1.5 flex gap-2">
                                        <Icon icon={ClipboardCheck} className="w-4 h-4 shrink-0 mt-px" />
                                        <span>
                                            Cubre el <strong>pedido del {new Date(seleccionado.pedido.order_date).toLocaleDateString('es-CL')}</strong>
                                            {' '}({seleccionado.pedido.completas} de {seleccionado.pedido.lineas} productos ya llegaron).
                                            Lo que llegue se descuenta del pedido; lo que falte sigue en Pedidos.
                                        </span>
                                    </p>
                                )}
                                {seleccionado.guias_consolidadas?.length > 0 && (
                                    <p className="mt-2 text-xs bg-blue-50 text-blue-800 rounded-lg px-2.5 py-1.5">
                                        Esta factura consolida <strong>{seleccionado.guias_consolidadas.length} guías</strong> ya
                                        recibidas. El stock ya entró con ellas: acá sólo se valoriza, no se suma de nuevo.
                                    </p>
                                )}
                                {verDetalle && nuevos > 0 && (
                                    <p className="mt-2 text-xs bg-gray-50 text-gray-700 rounded-lg px-2.5 py-1.5">
                                        <strong>{nuevos}</strong> {nuevos === 1 ? 'producto nuevo nace pendiente' : 'productos nuevos nacen pendientes'}:
                                        el precio se asigna en la primera venta. Si el nombre no es claro, puede corregirlo aquí.
                                    </p>
                                )}
                                {faltoAlgo && (
                                    <p className="mt-2 text-xs bg-amber-50 text-amber-900 rounded-lg px-2.5 py-1.5 flex gap-2">
                                        <Icon icon={AlertTriangle} className="w-4 h-4 shrink-0 mt-px" />
                                        <span>Corrija la cantidad de los productos que no llegaron completos, según la guía o factura del
                                        proveedor. Los faltantes quedan registrados para el reclamo.</span>
                                    </p>
                                )}
                            </div>

                                {verDetalle ? (<>
                                {itemsPedido.length > 0 && (
                                    <div className="border-b border-gray-100">
                                        <p className="px-4 pt-3 pb-1 text-[11px] uppercase tracking-wide font-semibold text-gray-500">
                                            Pedido y factura
                                        </p>
                                        <table className="w-full text-sm">
                                            <thead>
                                                <tr className="text-[11px] text-gray-500">
                                                    <th className="text-left font-medium px-4 py-1.5">Producto pedido</th>
                                                    <th className="text-right font-medium px-3 py-1.5">Pedido</th>
                                                    <th className="text-right font-medium px-3 py-1.5">Ya llegó</th>
                                                    <th className="text-right font-medium px-3 py-1.5">En esta factura</th>
                                                    <th className="text-left font-medium px-4 py-1.5">Estado</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {itemsPedido.map(it => {
                                                    const total = it.recibido + it.enFactura;
                                                    const completo = total >= it.pedido * 0.98;
                                                    return (
                                                        <tr key={it.product_id} className="border-t border-gray-50">
                                                            <td className="px-4 py-1.5 text-gray-800">{it.nombre}</td>
                                                            <td className="px-3 py-1.5 text-right tabular-nums text-gray-600">{unidades(it.pedido)}</td>
                                                            <td className="px-3 py-1.5 text-right tabular-nums text-gray-500">{unidades(it.recibido)}</td>
                                                            <td className="px-3 py-1.5 text-right tabular-nums font-semibold text-gray-800">{unidades(it.enFactura)}</td>
                                                            <td className="px-4 py-1.5 text-xs">
                                                                {completo ? <span className="text-green-700 font-medium">Completo</span>
                                                                    : total > 0 ? <span className="text-amber-700">faltan {unidades(it.pedido - total)}</span>
                                                                        : <span className="text-red-700">No viene en la factura</span>}
                                                            </td>
                                                        </tr>
                                                    );
                                                })}
                                            </tbody>
                                        </table>
                                    </div>
                                )}
                                <table className="w-full text-sm">
                                    <thead className="bg-gray-50 sticky top-0">
                                        <tr className="text-[11px] uppercase tracking-wide text-gray-500">
                                            <th className="text-left font-medium px-4 py-2">Producto en la factura</th>
                                            <th className="text-left font-medium px-3 py-2">Va a</th>
                                            <th className="text-right font-medium px-3 py-2">Cant.</th>
                                            <th className="text-right font-medium px-3 py-2">Costo unit.</th>
                                            <th className="text-right font-medium px-4 py-2">Costo actual</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {lineas.map(l => {
                                            const a = asignar[l.id];
                                            const pack = a ? Math.max(1, Number(a.pack) || 1) : Number(l.pack_factor) || 1;
                                            const crudo = Number(l.unit_cost_final) * (Number(l.pack_factor) || 1);
                                            const opciones = l.opciones || [];
                                            return (
                                                <tr key={l.id} className="border-b border-gray-100 last:border-0">
                                                    <td className="px-4 py-2.5">
                                                        <div className="text-gray-800">{l.name}</div>
                                                        <div className="text-[11px] text-gray-400 flex gap-2 flex-wrap">
                                                            {l.supplier_code && <span>cód. {l.supplier_code}</span>}
                                                            {l.ean13 && <span className="text-green-700">EAN {l.ean13}</span>}
                                                            {pack > 1 && <span className="text-blue-700">pack ×{pack}</span>}
                                                            {Number(l.other_tax_amount) > 0 && <span>+imp. adicional</span>}
                                                            {Number(l.discount_amount) > 0 && <span>con dcto.</span>}
                                                        </div>
                                                    </td>
                                                    <td className="px-3 py-2.5">
                                                        {a ? (
                                                            <div className="space-y-1">
                                                                <div className="flex items-center gap-2">
                                                                    <span className="text-green-800 font-medium">{a.nombre}</span>
                                                                    <button className="text-[11px] text-gray-400 hover:text-gray-700 underline" onClick={() => elegir(l, undefined)}>
                                                                        Deshacer
                                                                    </button>
                                                                </div>
                                                                <div className="flex items-center gap-1.5 text-[11px] text-gray-600">
                                                                    <span>Del pedido · cada unidad de la factura trae</span>
                                                                    <input
                                                                        type="number" min={1}
                                                                        className="w-16 border border-gray-300 rounded px-1.5 py-0.5 text-right text-sm"
                                                                        value={a.pack}
                                                                        onChange={(e) => setAsignar(prev => ({ ...prev, [l.id]: { ...a, pack: e.target.value } }))}
                                                                    />
                                                                    {crudo > 0 && <span>→ {plata(crudo / pack)} c/u</span>}
                                                                </div>
                                                            </div>
                                                        ) : l.va_a === 'nada' ? (
                                                            <span className="text-gray-400 text-xs">no es mercadería</span>
                                                        ) : l.se_puede_renombrar ? (
                                                            <div>
                                                                <input
                                                                    className="w-full border border-gray-300 rounded px-2 py-1 text-sm"
                                                                    value={nombres[l.id] ?? l.destino_nombre}
                                                                    onChange={(e) => setNombres(prev => ({ ...prev, [l.id]: e.target.value }))}
                                                                />
                                                                <span className="text-blue-700 text-[11px] font-medium">
                                                                    {l.va_a === 'nuevo' ? 'nace pendiente' : 'ya estaba, pendiente'}
                                                                </span>
                                                                {/* D7: lo que falta del pedido, por si es uno de esos. */}
                                                                {l.propuesta && (
                                                                    <div className="mt-1.5 rounded-md bg-amber-50 border border-amber-200 px-2 py-1.5 text-[12px] text-amber-900">
                                                                        <div>¿Es <strong>{l.propuesta.nombre}</strong> del pedido?</div>
                                                                        {l.propuesta.razon && <div className="text-[11px] text-amber-700">{l.propuesta.razon}</div>}
                                                                        <div className="mt-1 flex gap-1.5">
                                                                            <button className="px-2 py-0.5 rounded bg-amber-600 text-white text-[12px] font-semibold" onClick={() => elegir(l, l.propuesta!)}>
                                                                                Sí, corresponde
                                                                            </button>
                                                                        </div>
                                                                    </div>
                                                                )}
                                                                {opciones.length > 0 && (
                                                                    <select
                                                                        className="mt-1 w-full border border-gray-200 rounded px-1.5 py-1 text-[12px] text-gray-600 bg-white"
                                                                        value=""
                                                                        onChange={(e) => elegir(l, opciones.find(o => o.productId === e.target.value))}
                                                                    >
                                                                        <option value="">{l.propuesta ? 'Asignar a otro producto del pedido…' : 'Asignar a un producto del pedido…'}</option>
                                                                        {opciones.map(o => <option key={o.productId} value={o.productId}>{o.nombre}</option>)}
                                                                    </select>
                                                                )}
                                                            </div>
                                                        ) : (
                                                            <span className="text-gray-700">{l.destino_nombre}</span>
                                                        )}
                                                    </td>
                                                    <td className="px-3 py-2.5 text-right tabular-nums text-gray-700">
                                                        {faltoAlgo && l.va_a !== 'nada' ? (
                                                            <input
                                                                type="number" min={0} max={Number(l.quantity)}
                                                                className="w-20 border border-gray-300 rounded px-2 py-1 text-right"
                                                                value={llego[l.id] ?? String(Number(l.quantity))}
                                                                onChange={(e) => setLlego(prev => ({ ...prev, [l.id]: e.target.value }))}
                                                            />
                                                        ) : Number(l.quantity)}
                                                        {pack > 1 && <span className="text-[11px] text-gray-400"> → {Number(l.quantity) * pack}</span>}
                                                    </td>
                                                    <td className="px-3 py-2.5 text-right tabular-nums font-medium text-gray-800">
                                                        {plata(a && crudo > 0 ? crudo / pack : l.unit_cost_final)}
                                                    </td>
                                                    <td className="px-4 py-2.5 text-right tabular-nums">
                                                        <span className="text-gray-500">{plata(l.producto_costo)}</span>
                                                        {l.producto_costo_origen === 'estimado' && (
                                                            <div className="text-[10px] text-amber-700">estimado</div>
                                                        )}
                                                    </td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                                </>) : renderSimple()}
                            </div>

                            <div className="px-4 sm:px-5 py-3 border-t border-gray-100 flex flex-wrap items-center justify-between gap-3">
                                <div className="text-xs text-gray-500">
                                    {sinContestar > 0
                                        ? <span className="text-amber-700 font-semibold">
                                              Responda {sinContestar === 1 ? 'la pregunta pendiente' : `las ${sinContestar} preguntas pendientes`} antes de confirmar.
                                          </span>
                                        : verDetalle && (todoCalza
                                            ? 'Todos los productos de la factura están reconocidos.'
                                            : 'Al confirmar se suma el stock y se registra el costo real de la factura.')}
                                    {isAdmin && (
                                        <button className="block mt-0.5 text-blue-700 hover:underline" onClick={() => setVerDetalle(v => !v)}>
                                            {verDetalle ? 'Volver a la vista simple' : 'Ver detalle completo'}
                                        </button>
                                    )}
                                </div>
                                <div className="flex gap-2">
                                    {isAdmin && verDetalle && (
                                        <Button variant="secondary" onClick={ignorar} disabled={recibiendo}>
                                            <Icon icon={EyeOff} className="w-4 h-4 mr-1.5" /> Ignorar
                                        </Button>
                                    )}
                                    <Button variant="secondary" onClick={() => setFaltoAlgo(v => !v)} disabled={recibiendo}>
                                        {faltoAlgo ? 'Cancelar' : 'Algo no llegó'}
                                    </Button>
                                    <Button onClick={confirmar} disabled={recibiendo || lineas.length === 0 || sinContestar > 0}>
                                        <Icon icon={todoCalza ? Zap : PackageCheck} className="w-4 h-4 mr-1.5" />
                                        {recibiendo ? 'Registrando…' : 'Confirmar recepción'}
                                    </Button>
                                </div>
                            </div>
                        </>
                    )}
                </div>
            </div>
        </div>
    );
};
