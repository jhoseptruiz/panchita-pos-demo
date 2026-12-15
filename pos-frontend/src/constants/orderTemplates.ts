// src/constants/orderTemplates.ts

export interface OrderOption {
  label: string;
  priceChange: number;
  isDefault?: boolean;
}

export interface OrderOptionGroup {
  id: string;
  label: string;
  type: 'select' | 'checkbox';
  required: boolean;
  options: OrderOption[];
}

export interface OrderTemplate {
  id: string;
  label: string;
  basePrice: number;
  optionGroups: OrderOptionGroup[];
  soldByWeight?: boolean;
}

export const ORDER_TEMPLATES: Record<string, OrderTemplate> = {
  torta: {
    id: 'torta', label: "Torta Personalizada", basePrice: 0,
    optionGroups: [
        { id: 'size', label: 'Tamaño (Personas)', type: 'select', required: true,
          options: [
            { label: 'Seleccione un tamaño', priceChange: 0 }, { label: '15 Personas', priceChange: 18000 },
            { label: '20 Personas', priceChange: 22000 }, { label: '25 Personas', priceChange: 25000 },
            { label: '30 Personas', priceChange: 30000 }, { label: '40 Personas', priceChange: 35000 },
            { label: '50 Personas', priceChange: 40000 },
          ],
        },
        { id: 'masa', label: 'Tipo de Masa/Bizcocho', type: 'select', required: true,
            options: [
            { label: 'Seleccione una masa', priceChange: 0 }, { label: 'Bizcocho Vainilla', priceChange: 0 },
            { label: 'Bizcocho Chocolate', priceChange: 0 }, { label: 'Panqueque Naranja', priceChange: 2500 },
            { label: 'Milhojas', priceChange: 3000 }, { label: 'Selva Negra', priceChange: 2500 },
            ]
        },
        { id: 'extras', label: 'Agregados Opcionales', type: 'checkbox', required: false,
            options: [
            { label: 'Extra Manjar o Chocolate', priceChange: 2500 }, { label: 'Extra Nueces', priceChange: 3000 },
            { label: 'Extra Frutas', priceChange: 4000 }, { label: 'Cubierta de Fondant', priceChange: 10000 },
            ]
        }
    ],
  },
  sopaipillas: { 
    id: 'sopaipillas', label: "Sopaipillas", basePrice: 0, 
    optionGroups: [{
        id: 'size', label: 'Tamaño', type: 'select', required: true, 
        options: [{ label: 'Seleccione un tamaño', priceChange: 0 },{ label: 'Normal', priceChange: 250 },{ label: 'Cóctel', priceChange: 200 }]
    }]
  },
  masa_empanada_frita: { 
    id: 'masa_empanada_frita', label: "Masa Empanada Frita", basePrice: 2500, soldByWeight: true, 
    optionGroups: [{
        id: 'size', label: 'Formato de Corte', type: 'select', required: true, 
        options: [{ label: 'Seleccione un formato', priceChange: 0 }, { label: 'Corte Normal (22 un./kg)', priceChange: 0 },{ label: 'Corte Cóctel (50 un./kg)', priceChange: 0 }]
    }]
  },
  // ... (puedes agregar aquí todos los demás productos que tengan opciones)
};