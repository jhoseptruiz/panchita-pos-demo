import { EntitySchema } from "typeorm";

export const PurchaseOrderItem = new EntitySchema({
  name: "PurchaseOrderItem",
  tableName: "purchase_order_items",
  columns: {
    id: {
      primary: true,
      type: "uuid",
      generated: "uuid",
    },
    quantityOrdered: {
      type: "decimal",
      name: "quantity_ordered",
      precision: 10,
      scale: 3,
      nullable: false,
    },
    quantityReceived: {
      type: "decimal",
      name: "quantity_received",
      precision: 10,
      scale: 3,
      default: 0,
    },
    costPriceAtPurchase: {
      type: "decimal",
      name: "cost_price_at_purchase",
      precision: 10,
      scale: 2,
      nullable: false,
    },
    // D7. El costo real que trajo la factura (quickReceive / sumarAlPedido).
    costUnitFinal: {
      type: "decimal",
      name: "cost_unit_final",
      precision: 12,
      scale: 4,
      nullable: true,
    }
  },
  relations: {
    purchaseOrder: {
      type: "many-to-one",
      target: "PurchaseOrder",
      joinColumn: { name: "purchase_order_id" },
      onDelete: "CASCADE",
    },
    product: {
      type: "many-to-one",
      target: "Product",
      joinColumn: { name: "product_id" },
      nullable: false,
    }
  }
});