// src/types/definitions.ts

// --- Tipos de Datos Globales ---

export interface Supplier {
  id: string;
  name: string;
  contactPerson?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  rut?: string | null;
  leadTime?: number | null;
  orderCycle?: number | null;
  createdAt?: string;
}

export interface Category {
  id: string;
  name: string;
  behavior: 'base' | 'ingredient' | 'standalone';
  isActive: boolean;
}

export interface Product {
  id: string;
  name: string;
  code: string | null;
  category: string;
  categoryId?: string | null;
  productType?: 'raw_material' | 'reventa' | 'elaborado';
  costPrice: number | null;
  sellingPrice: number; // Antes 'price'
  stock: number;
  soldByWeight: boolean; // Antes 'sold_by_weight'
  isActive: boolean; // Antes 'is_active'
  safetyStock?: number | null;
  supplierId: string | null; // Antes 'supplier_id'
  expiryDate: string | null; // Antes 'fecha_vencimiento'
  supplierName: string | null; // Antes 'supplier_name'
  supplier?: Supplier; // Relación anidada retornada por el backend tras refactor
  variants?: ProductVariant[]; // Agregado en Fase 3
  categoryRef?: Category; // Agregado en Fase 3
  // Propiedad virtual para compatibilidad si es necesaria, pero idealmente usamos 'formattedPrice' en componentes
}

export interface CartItem extends Product {
  quantity: number;
  variantId?: string;
  variantName?: string;
  // El producto de una variante: su id en el carrito es "producto_variante".
  productId?: string;
  // Campos calculados en frontend a veces
  subtotal?: number;
  // Lo que se escaneó. Viaja a la venta y de ahí aprende la caja.
  scannedCode?: string;
  // El pendiente al que la cajera le dijo "No es esto" (regla 7).
  noEsEsto?: string;
}

/**
 * Lo que devuelve GET /products/scan/:code (product.service.js, scanCode).
 * activo y alias van directo al carrito; el resto abre el cuadro.
 */
export type ScanResult =
  | { tipo: 'activo'; producto: Product }
  | { tipo: 'alias'; producto: Product }
  | { tipo: 'pendiente'; producto: { id: string; name: string; code: string }; precio: number | null }
  | { tipo: 'cobrado'; nombre: string | null; precio: number }
  | { tipo: 'desconocido' };

/** Un escaneo que abre el cuadro, con el código que lo originó. */
export type Escaneo = Exclude<ScanResult, { tipo: 'activo' | 'alias' }> & { code: string };

export interface ProductVariant {
  id: string;
  productId: string;
  variantName: string;
  price: number;
  isActive: boolean;
  displayOrder: number;
}

export interface CompositionRule {
  id: string;
  baseCategory?: Category;
  allowedCategory?: Category;
  minItems: number;
  maxItems: number;
  isActive: boolean;
}

// --- INTERFAZ ANTIGUA DE ORDER_PRODUCTS (Mantenida por compatibilidad temporal) ---
export interface OrderProduct {
  id: string;
  name: string;
  category: string;
  description: string | null;
  priceNormal: number | null;
  priceCocktail: number | null;
  priceRound: number | null;
  priceSquare: number | null;
  priceCreamRound: number | null;
  priceCreamSquare: number | null;
  priceFondantRound: number | null;
  priceFondantSquare: number | null;
  soldByWeight: boolean;
  isActive: boolean;
}

export interface User {
  id: string;
  name: string;
  role: 'admin' | 'cajero';
  barcode?: string;
  rut: string;
}

export interface CashSession {
  id: string;
  employeeId: string;
  startTime: string;
  endTime: string | null;
  isActive: boolean;
  currentBalance: number;
  startAmount: number;
  closingCashCount?: number | null;
  difference?: number | null;
  closingSummary?: any | null;
  turnover?: number;
}

export interface SaleLog {
  type: 'SALE';
  id: string;
  items: Array<{
    productName: string;
    quantity: number;
    priceAtSale: number;
    subtotal: number;
  }>;
  totalAmount: number;
  createdAt: string;
  employeeName: string;
  paymentMethod: 'efectivo' | 'tarjeta' | 'negocio' | 'produccion' | 'casa' | 'transferencia';
}

export interface ActionLog {
  type: 'LOG';
  id: string;
  employeeName: string;
  actionType: string;
  details: string;
  createdAt: string;
}

export type Activity = SaleLog | ActionLog;

export type PurchaseOrderStatus = 'ordenado' | 'recibido' | 'valorizado' | 'pagado_parcial' | 'pagado' | 'cancelado';

export interface PurchaseOrderItem {
  id: string;
  productId: string;
  quantityOrdered: number;
  quantityReceived: number;
  costPriceAtPurchase: number;
  // D7: el costo real que trajo la factura; sin factura, null.
  costUnitFinal?: number | string | null;
  productName?: string;
  soldByWeight?: boolean;
}

export interface PurchaseOrder {
  id: string;
  supplierId: string | null;
  supplierName: string | null;
  orderDate: string;
  expectedDeliveryDate?: string | null;
  status: PurchaseOrderStatus;
  totalCost: number;
  actualCost?: number | null;
  amountPaid: number;
  notes?: string | null;
  items: PurchaseOrderItem[];
  supplierCreditBalance?: number;
  // Nuevos campos para pagos
  totalPaid?: number;
  paymentDate?: string;
  paymentMethod?: string;
  paymentNotes?: string;
  isValued?: boolean;
  source?: 'manual' | 'dte';
  // D6: cuánto del pedido ya llegó, y con cuántas facturas (lista).
  avance?: { lineas: number; completas: number; con_algo: number; facturas: number } | null;
  // D4: las facturas que lo fueron cubriendo (detalle).
  facturas?: { id: string; doc_type: number; folio: string; issue_date: string; total_amount: string; status: string }[];
  // D7: ya llegó su factura y espera en "Por recibir".
  facturasPorRecibir?: { id: string; folio: string }[];
}

export type CustomerOrderStatus = 'pendiente' | 'en_preparacion' | 'listo_para_entrega' | 'completado' | 'cancelado';

export interface CustomerOrderItem {
  id: string;
  description: string;
  quantity: number;
  unitPrice: number;
  config?: any; // Legado o general
  
  // Nuevos campos Fase 3
  group_id?: string;
  product_variant_id?: string;
  role?: string;
  product_name_snapshot?: string;
  variant_name_snapshot?: string;
  category_behavior_snapshot?: string;
}

export interface RecipeIngredient {
  id: string; // generated
  ingredientProductId: string;
  quantity: number;
  ingredientProduct?: Product;
}

export interface Recipe {
  id: string;
  description?: string;
  yield?: number;
  ingredients: RecipeIngredient[];
}

export interface CustomerOrder {
  id: string;
  customerName: string;
  customerPhone?: string | null;
  orderDate: string;
  deliveryDate: string;
  totalAmount: number;
  downPayment: number;
  downPaymentMethod?: 'efectivo' | 'tarjeta' | 'transferencia' | 'duena' | null;
  abonoEfectivo?: number; // lo que del abono entró en efectivo a la caja (v26)
  finalPaymentMethod?: string | null;
  status: CustomerOrderStatus;
  notes?: string | null;
  motive?: string | null;
  items: CustomerOrderItem[];
}

export type Page = 'sales' | 'inventory' | 'reports' | 'suppliers' | 'orders' | 'recepcion';

export interface ClosingSummary {
  id: string;
  startTime: string;
  endTime: string;
  startAmount: number;
  closingCashCount: number;
  difference: number;
  systemBalance: number;
  employeeName: string;
  closingSummary: {
    totalSales: number;
    totalCardSales: number;
    totalTransferSales: number;
    totalProveedorASales: number;
    totalProveedorBSales: number;
    totalCigarroSales: number;
    totalCashSales: number;
  };
}