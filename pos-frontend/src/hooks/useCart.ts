// src/hooks/useCart.ts
import { useState, useCallback, useMemo, useRef } from 'react';
import { useAppContext } from '../contexts/AppContext';
import { useCashSession } from '../contexts/CashSessionContext';
import { apiService, SinRespuestaError } from '../services/apiService';
import type { Product, CartItem, Escaneo } from '../types/definitions';

// Constantes para evitar "magic strings"
export const QUICK_SALE_ID = 'VENTA_RAPIDA_ID'; // Mantenemos para compatibilidad con producto genérico si es necesario
const GENERIC_PRODUCT_DEFAULT_NAME = 'Producto Genérico';
// Lo escaneado y desconocido va al carrito como SCAN_<código>: escanearlo dos
// veces suma cantidad, y a la venta viaja como Venta Rápida con su código.
const SCAN_PREFIX = 'SCAN_';

/** ¿Se vende como Venta Rápida? (sin producto en la base) */
export const esGenerico = (item: CartItem) => item.id === QUICK_SALE_ID || item.id.startsWith(SCAN_PREFIX);

/** Cuánto se espera la respuesta del cobro antes de ofrecer Reintentar (B2). */
const ESPERA_COBRO_MS = 10_000;

/**
 * Un uuid v4. Sin crypto.randomUUID: sólo existe en https o localhost, y la
 * caja se abre por http en la red del local.
 */
const nuevoIdVenta = (): string => {
    const b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
};

const itemSuelto = (id: string, name: string, precio: number, quantity: number, code: string | null): CartItem => ({
    id, name, sellingPrice: precio, quantity, code,
    category: 'Otros', stock: 9999, soldByWeight: false, costPrice: 0, isActive: false,
    expiryDate: null, supplierId: null, supplierName: '',
});

export function useCart() {
    const { showModal } = useAppContext();
    const { updateTurnoverAndBalance } = useCashSession();
    const [cart, setCart] = useState<CartItem[]>([]);
    // B1. El id con que este carro se cobra. Se mantiene en los reintentos (si
    // la primera vez entró, el servidor la devuelve sin cobrar de nuevo) y se
    // renueva cuando la venta entra, cuando se vacía el carro o con un 409.
    const idVenta = useRef<string | null>(null);

    // --- LÓGICA DEL CARRITO ---

    // El stock del sistema no manda en la caja: si el producto está en el mesón,
    // se vende. Antes la grilla decía "Agotado" o recortaba la cantidad al stock
    // registrado, que casi nunca calza (lo producido no se carga y lo vendido
    // como Venta Rápida no descontaba), mientras que escanear ya lo permitía y
    // la venta descuenta sin bajar de 0 (sale.service.js).
    const sinPrecio = useCallback((product: Product) => {
        if (Number(product.sellingPrice) > 0) return false;
        showModal("Sin precio", `«${product.name}» no tiene precio de venta. Corríjalo en Inventario o véndalo como venta rápida.`, 'info');
        return true;
    }, [showModal]);

    const handleCartUpdate = useCallback((product: Product, change: number) => {
        if (change > 0 && sinPrecio(product)) return;
        setCart(prevCart => {
            const existingItemIndex = prevCart.findIndex(item => item.id === product.id);
            const newCart = [...prevCart];

            if (existingItemIndex > -1) {
                const existingItem = newCart[existingItemIndex];
                const newQuantity = existingItem.quantity + change;
                if (newQuantity <= 0) newCart.splice(existingItemIndex, 1);
                else newCart[existingItemIndex] = { ...existingItem, quantity: newQuantity };
            } else if (change > 0) {
                newCart.push({ ...product, quantity: change });
            }
            return newCart;
        });
    }, [sinPrecio]);

    const handleScannedItemToCart = useCallback((product: Product, quantity: number) => {
        if (sinPrecio(product)) return;
        setCart(prevCart => {
            const existingItemIndex = prevCart.findIndex(item => item.id === product.id);
            const newCart = [...prevCart];
            if (existingItemIndex > -1) {
                newCart[existingItemIndex].quantity += quantity;
            } else {
                newCart.push({ ...product, quantity });
            }
            return newCart;
        });
    }, [sinPrecio]);

    const addVariantItemToCart = useCallback((product: Product, variant: import('../types/definitions').ProductVariant, quantity: number) => {
        setCart(prevCart => {
            // A product + variant is unique based on both IDs
            const pseudoId = `${product.id}_${variant.id}`;
            const existingItemIndex = prevCart.findIndex(item => item.id === pseudoId);
            const newCart = [...prevCart];
            
            if (existingItemIndex > -1) {
                newCart[existingItemIndex].quantity += quantity;
            } else {
                newCart.push({ 
                    ...product, 
                    id: pseudoId, // We use a pseudo ID so it doesn't merge with other variants of the same product
                    productId: product.id,
                    name: `${product.name} (${variant.variantName})`,
                    sellingPrice: variant.price,
                    variantId: variant.id,
                    variantName: variant.variantName,
                    quantity 
                });
            }
            return newCart;
        });
    }, []);

    const addWeightedItemToCart = useCallback((product: Product, weight: number) => {
        // Sin recortar al stock: con stock 0 entraba una línea de 0 kg cobrada a $0.
        if (!(weight > 0) || sinPrecio(product)) return;
        setCart(prevCart => {
            const existingItemIndex = prevCart.findIndex(item => item.id === product.id);
            const newCart = [...prevCart];
            if (existingItemIndex > -1) {
                newCart[existingItemIndex] = { ...newCart[existingItemIndex], quantity: weight };
            } else {
                newCart.push({ ...product, quantity: weight });
            }
            return newCart;
        });
    }, [sinPrecio]);

    const addGenericProductToCart = useCallback((amount: number) => {
        const genericProduct: CartItem = {
            id: QUICK_SALE_ID,
            name: GENERIC_PRODUCT_DEFAULT_NAME,
            sellingPrice: amount,
            quantity: 1,
            code: `GENERIC_${Date.now()}`,
            category: 'Otros',
            stock: 9999,
            soldByWeight: false,
            costPrice: 0,
            isActive: false,
            expiryDate: null,
            supplierId: null,
            supplierName: '',
        };
        setCart(prevCart => [...prevCart, genericProduct]);
    }, []);

    /**
     * Lo que se escaneó y no se cobra solo.
     *   pendiente        se vende contra ese producto, con el precio que puso la cajera.
     *   pendiente + noEsEsto, cobrado, desconocido  va como Venta Rápida con su código.
     */
    const addScannedItemToCart = useCallback((escaneo: Escaneo, precio: number, quantity: number, noEsEsto = false) => {
        let item: CartItem;
        if (escaneo.tipo === 'pendiente' && !noEsEsto) {
            // El código como está en la base: el lector puede haber mandado la
            // otra forma (EAN-13 o UPC-A), y la venta exige que coincida.
            item = { ...itemSuelto(escaneo.producto.id, escaneo.producto.name, precio, quantity, escaneo.producto.code),
                     scannedCode: escaneo.producto.code };
        } else {
            const nombre = (escaneo.tipo === 'cobrado' && escaneo.nombre) || `Producto ${escaneo.code}`;
            item = { ...itemSuelto(`${SCAN_PREFIX}${escaneo.code}`, nombre, precio, quantity, escaneo.code),
                     scannedCode: escaneo.code,
                     noEsEsto: escaneo.tipo === 'pendiente' && noEsEsto ? escaneo.producto.id : undefined };
        }
        setCart(prevCart => {
            const i = prevCart.findIndex(c => c.id === item.id);
            if (i === -1) return [...prevCart, item];
            const newCart = [...prevCart];
            newCart[i] = { ...newCart[i], quantity: newCart[i].quantity + quantity };
            return newCart;
        });
    }, []);

    const clearCart = useCallback(() => {
        setCart([]);
        idVenta.current = null;
    }, []);

    // --- LÓGICA DE PROCESAMIENTO DE VENTA ---

    const processSale = useCallback(async (paymentMethod: any, details?: any): Promise<boolean> => {
        const finalTotal = Math.round(cart.reduce((sum, item) => sum + item.sellingPrice * item.quantity, 0));

        const itemsForSale = cart.map(item => ({
            // Una variante viaja con el producto y la variante por separado: su
            // id del carrito ("producto_variante") no es un producto.
            product_id: esGenerico(item) ? QUICK_SALE_ID : (item.productId ?? item.id),
            variant_id: item.variantId,
            quantity: item.quantity,
            price_at_sale: item.sellingPrice,
            // Con el nombre, el ticket de una Venta Rápida dice qué se vendió.
            product_name: esGenerico(item) ? item.name : undefined,
            scanned_code: item.scannedCode,
            no_es_esto: item.noEsEsto,
        }));

        if (!idVenta.current) idVenta.current = nuevoIdVenta();
        const salePayload = {
            items: itemsForSale,
            total_amount: finalTotal,
            payment_method: paymentMethod,
            sale_id: idVenta.current,
            ...details
        };

        try {
            await apiService.post<{ id: string; repetida?: boolean }>('/sales/process', salePayload, { timeoutMs: ESPERA_COBRO_MS });
            idVenta.current = null;

            if (updateTurnoverAndBalance) {
                const cashAmount = paymentMethod === 'efectivo' ? finalTotal : 0;
                updateTurnoverAndBalance(finalTotal, cashAmount);
            }

            // Si el pago es en efectivo, debemos abrir la gaveta incluso si no se imprime boleta
            if (paymentMethod === 'efectivo') {
                try {
                    await apiService.openCashDrawer('venta');
                } catch (err) {
                    console.warn("Pulsador de gaveta falló:", err);
                }
            }

            return true; // Devuelve true en caso de éxito
        } catch (error: any) {
            // B2. Sin respuesta no se sabe si entró: el cuadro de pago ofrece
            // Reintentar con el mismo id. Con un error del servidor, sí se sabe
            // que no entró, y se muestra su mensaje.
            if (error instanceof SinRespuestaError) throw error;
            if (error?.status === 409) idVenta.current = null;
            showModal("Error de Transacción", `No se pudo procesar la venta: ${error.message}`, 'error');
            // Lanza para que el cuadro de pago no muestre «Venta Exitosa».
            throw error;
        }
    }, [cart, updateTurnoverAndBalance, showModal]);

    // --- CÁLCULOS DERIVADOS ---

    const totalAmount = useMemo(() => cart.reduce((sum, item) => sum + item.sellingPrice * item.quantity, 0), [cart]);
    const roundedTotalAmount = Math.round(totalAmount);

    return {
        cart,
        setCart,
        handleCartUpdate,
        handleScannedItemToCart,
        addWeightedItemToCart,
        addVariantItemToCart,
        addGenericProductToCart,
        addScannedItemToCart,
        clearCart,
        totalAmount,
        roundedTotalAmount,

        // Procesamiento
        processSale
    };
}