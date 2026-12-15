// src/hooks/useOrderItems.ts
import { useState, useMemo, useCallback } from 'react';
import type { CustomerOrderItem } from '../types/definitions';

// LA CORRECCIÓN ESTÁ AQUÍ: Añadimos "export"
export interface OrderItemConfig {
    itemType: 'torta' | 'otro' | 'dynamic_base' | 'dynamic_ingredient';
    // Propiedades para 'torta'
    tortaType?: 'Torta Normal' | 'Torta Novios';
    tortaSize?: string;
    tortaShape?: 'round' | 'square';
    tortaCover?: 'cream' | 'fondant';
    tortaFlavorType?: 'normal' | 'especial';
    tortaSpecialFlavor?: string;
    tortaNormalCream?: string;
    tortaNormalFilling?: string;
    tortaPisos?: string;
    // Propiedades para 'otro'
    productId?: string;
    priceType?: 'normal' | 'cocktail';
    categoryId?: string;
    ruleId?: string;
}

// Y LA CORRECCIÓN ESTÁ AQUÍ TAMBIÉN: Añadimos "export"
export type OrderItemWithMeta = Omit<CustomerOrderItem, 'id'> & {
    soldByWeight: boolean;
    config: OrderItemConfig;
};

export const useOrderItems = (initialItems: OrderItemWithMeta[] = []) => {
    const [items, setItems] = useState<OrderItemWithMeta[]>(initialItems);

    const addItem = useCallback((item: OrderItemWithMeta) => {
        setItems(prev => [...prev, item]);
    }, []);

    const removeItem = useCallback((index: number) => {
        setItems(prev => prev.filter((_, i) => i !== index));
    }, []);

    const updateItem = useCallback((index: number, updatedItem: OrderItemWithMeta) => {
        setItems(prev => prev.map((item, i) => (i === index ? updatedItem : item)));
    }, []);

    const resetItems = useCallback((newItems: OrderItemWithMeta[] = []) => {
        setItems(newItems);
    }, []);

    const totalAmount = useMemo(() => {
        return items.reduce((sum, item) => sum + (item.unitPrice * item.quantity), 0);
    }, [items]);

    return {
        items,
        addItem,
        removeItem,
        updateItem,
        totalAmount,
        resetItems
    };
};