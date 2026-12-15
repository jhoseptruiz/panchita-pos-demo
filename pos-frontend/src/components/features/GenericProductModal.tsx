// src/components/features/GenericProductModal.tsx
//
// El cuadro de la Venta Rápida. Sirve para dos cosas:
//   - Shift derecho, sin escaneo: el producto genérico de siempre.
//   - Lo que se escaneó y no se cobra solo (ver product.service.js, scanCode):
//       desconocido  "Producto no encontrado", con el precio para ingresarlo.
//       cobrado      ya se vendió antes: vuelve con nombre y último precio.
//       pendiente    llegó en una factura: "¿Es …?" · Enter o "No es esto".
//
// Captura el lector él mismo: con un cuadro abierto, useKeyboardShortcuts no
// escucha, y el escaneo se perdía en silencio. Un escaneo con precio confirma
// este producto y sigue con el código nuevo; sin precio, el cuadro lo avisa.

import React, { useState, useEffect, useLayoutEffect, useRef, useCallback } from 'react';
import { Modal } from '../ui/Modal';
import { Input } from '../ui/Input';
import { Button } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { DollarSign, X, Ban } from 'lucide-react';
import { Numpad } from '../ui/Numpad';
import { formatThousands, parseThousands } from '../../utils/numberFormatters';
import type { Escaneo } from '../../types/definitions';

// La pistola manda todo el código en ráfaga; una persona teclea de a una.
const ENTRE_TECLAS_DE_LECTOR_MS = 100;
const LARGO_MINIMO_DE_CODIGO = 4;

interface GenericProductModalProps {
    isOpen: boolean;
    onClose: () => void;
    onAdd: (amount: number) => void;
    escaneo?: Escaneo | null;
    onAddScanned?: (escaneo: Escaneo, precio: number, noEsEsto: boolean) => void;
    /** Un código que llegó con el cuadro abierto, después de confirmar éste. */
    onScan?: (code: string) => void;
}

const precioInicial = (e: Escaneo | null | undefined) =>
    e && (e.tipo === 'cobrado' || e.tipo === 'pendiente') && e.precio ? String(Math.round(e.precio)) : '';

export const GenericProductModal: React.FC<GenericProductModalProps> = ({ isOpen, onClose, onAdd, escaneo, onAddScanned, onScan }) => {
    const [amount, setAmountState] = useState('');
    const [noEsEsto, setNoEsEsto] = useState(false);
    const [aviso, setAviso] = useState<string | null>(null);
    // El precio también en una ref: el Enter del lector confirma en el mismo
    // evento que agrega el último dígito, antes de que React vuelva a dibujar.
    const amountRef = useRef('');
    const setAmount = useCallback((v: string | ((prev: string) => string)) => {
        const nuevo = typeof v === 'function' ? v(amountRef.current) : v;
        amountRef.current = nuevo;
        setAmountState(nuevo);
    }, []);
    // El precio que vino puesto (lo último cobrado, o el de un pendiente) está
    // como seleccionado: la primera tecla lo reemplaza y borrar lo vacía. Antes
    // se le pegaban los dígitos: $990 y teclear 1500 cobraba $9.901.500.
    const [precargado, setPrecargadoState] = useState(false);
    const precargadoRef = useRef(false);
    const setPrecargado = useCallback((v: boolean) => { precargadoRef.current = v; setPrecargadoState(v); }, []);
    /** Suma dígitos al precio, o lo reemplaza si estaba precargado. */
    const teclear = useCallback((digitos: string) => {
        const reemplazar = precargadoRef.current;
        setPrecargado(false);
        setAmount(prev => ((reemplazar ? '' : prev) + digitos).replace(/^0+/, '').slice(0, 7));
    }, [setAmount, setPrecargado]);
    const borrar = useCallback(() => {
        const todo = precargadoRef.current;
        setPrecargado(false);
        setAmount(prev => (todo ? '' : prev.slice(0, -1)));
    }, [setAmount, setPrecargado]);

    useEffect(() => {
        if (isOpen) {
            const inicial = precioInicial(escaneo);
            setAmount(inicial);
            setPrecargado(inicial !== '');
            setNoEsEsto(false);
            setAviso(null);
        }
    }, [isOpen, escaneo, setAmount, setPrecargado]);

    const esPendiente = escaneo?.tipo === 'pendiente' && !noEsEsto;
    const titulo = !escaneo ? 'Agregar Producto Genérico'
        : esPendiente ? `¿Es ${(escaneo as Extract<Escaneo, { tipo: 'pendiente' }>).producto.name}?`
        : escaneo.tipo === 'cobrado' && escaneo.nombre ? escaneo.nombre
        : 'Producto no encontrado';

    /**
     * Agrega lo que muestra el cuadro. Devuelve false si falta el precio.
     * `porEscaneo`: lo llamó un código nuevo, que se ignora si falta el precio.
     */
    const confirmar = useCallback((porEscaneo = false): boolean => {
        const saleAmount = parseThousands(amountRef.current);
        if (isNaN(saleAmount) || saleAmount <= 0) {
            const de = escaneo ? (esPendiente ? 'este producto' : `"${titulo}"`) : 'este producto';
            setAviso(porEscaneo ? `Escaneo ignorado: primero el precio de ${de}, y después vuelva a escanear.`
                                : `Primero el precio de ${de}.`);
            return false;
        }
        if (escaneo && onAddScanned) onAddScanned(escaneo, saleAmount, noEsEsto);
        else onAdd(saleAmount);
        onClose();
        return true;
    }, [escaneo, esPendiente, titulo, noEsEsto, onAdd, onAddScanned, onClose]);

    // Lector y teclado físico, mientras el cuadro esté abierto.
    const estado = useRef({ confirmar, onScan });
    useLayoutEffect(() => { estado.current = { confirmar, onScan }; });
    useEffect(() => {
        if (!isOpen) return;
        let buffer = '';
        let ultima = 0;
        let timer: ReturnType<typeof setTimeout> | null = null;

        // Lo que no terminó en Enter: corto es una persona tecleando el precio;
        // largo es un lector configurado sin Enter.
        const vaciar = () => {
            const b = buffer;
            buffer = '';
            if (b.length >= LARGO_MINIMO_DE_CODIGO) escaneoNuevo(b);
            else if (b) teclear(b);
        };
        const escaneoNuevo = (code: string) => {
            const { confirmar, onScan } = estado.current;
            if (confirmar(true)) onScan?.(code);
        };

        const handleKeyDown = (e: KeyboardEvent) => {
            const ahora = Date.now();
            const rapido = ahora - ultima < ENTRE_TECLAS_DE_LECTOR_MS;
            ultima = ahora;

            if (e.key === 'Enter') {
                // Siempre se toma acá: si el foco quedó en un botón del teclado
                // numérico, el Enter del lector lo apretaba y sumaba un dígito.
                e.preventDefault();
                e.stopPropagation();
                if (timer) clearTimeout(timer);
                const b = buffer;
                buffer = '';
                if (b.length >= LARGO_MINIMO_DE_CODIGO && rapido) escaneoNuevo(b);
                else {
                    if (b) teclear(b);
                    estado.current.confirmar();
                }
                return;
            }
            if (e.key === 'Backspace') {
                e.preventDefault();
                borrar();
                return;
            }
            if (!/^[0-9]$/.test(e.key)) return;
            e.preventDefault();
            if (!rapido && buffer) vaciar();
            buffer += e.key;
            if (timer) clearTimeout(timer);
            timer = setTimeout(vaciar, ENTRE_TECLAS_DE_LECTOR_MS);
        };

        window.addEventListener('keydown', handleKeyDown, true);
        return () => {
            window.removeEventListener('keydown', handleKeyDown, true);
            if (timer) clearTimeout(timer);
        };
    }, [isOpen, teclear, borrar]);

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        confirmar();
    };

    const detalle = !escaneo
        ? 'Ingrese el precio del producto que no tiene código. Se agregará como un item genérico al carrito.'
        : esPendiente ? `Llegó en una factura con el código ${escaneo.code}. Enter si es este producto.`
        : noEsEsto ? 'Se vende como genérico y queda marcado para revisión.'
        : escaneo.tipo === 'cobrado' ? `Código ${escaneo.code} · último precio cobrado. Enter para confirmar.`
        : `No hay un producto con el código ${escaneo.code}. Ingrese el precio de la etiqueta para venderlo.`;

    return (
        <Modal
            isOpen={isOpen}
            onClose={onClose}
            title={titulo}
            footer={
                <div className="flex w-full justify-between gap-2">
                    <Button variant="secondary" onClick={onClose}><Icon icon={X} /> Cancelar</Button>
                    {esPendiente && (
                        <Button variant="secondary" onClick={() => { setNoEsEsto(true); setAviso(null); }}>
                            <Icon icon={Ban} /> No es esto
                        </Button>
                    )}
                    <Button type="submit" form="generic-product-form" className="bg-blue-600 text-white font-bold">
                        <Icon icon={DollarSign} /> {esPendiente ? 'Sí, es esto' : 'Agregar al Carrito'}
                    </Button>
                </div>
            }
        >
            <form id="generic-product-form" onSubmit={handleSubmit} className="space-y-4">
                <p className="text-center text-gray-600 font-medium text-sm">{detalle}</p>
                {aviso && (
                    <p className="text-center text-sm font-semibold text-red-700 bg-red-50 rounded-lg py-2">{aviso}</p>
                )}
                <div className="relative">
                    <Input
                        label="Precio del Producto ($)"
                        type="text"
                        value={formatThousands(amount)}
                        readOnly
                        placeholder="0"
                        className={`text-center text-3xl sm:text-4xl font-extrabold tracking-wider text-blue-950 py-3 border-2 border-blue-300 rounded-xl shadow-sm cursor-default ${precargado ? 'bg-blue-200' : 'bg-blue-50/60'}`}
                    />
                </div>
                <Numpad value={amount} onChange={(v) => {
                    // El Numpad arma el valor nuevo sobre el que había: se separa lo tecleado.
                    if (v.length < amount.length) borrar();
                    else if (v.startsWith(amount)) teclear(v.slice(amount.length));
                    else setAmount(v);
                    setAviso(null);
                }} />
                {precargado && <p className="text-center text-xs text-gray-500 -mt-2">Teclee para cambiarlo.</p>}
            </form>
        </Modal>
    );
};
