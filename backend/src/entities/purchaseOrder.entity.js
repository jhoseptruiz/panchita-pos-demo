import { EntitySchema } from "typeorm";

export const PurchaseOrder = new EntitySchema({
  name: "PurchaseOrder",
  tableName: "purchase_orders",
  columns: {
    id: {
      primary: true,
      type: "uuid",
      generated: "uuid",
    },
    orderDate: {
      type: "timestamptz",
      name: "order_date",
      createDate: true,
    },
    expectedDeliveryDate: {
      type: "date",
      name: "expected_delivery_date",
      nullable: true,
    },
    status: {
      type: "varchar",
      length: 50,
      default: 'ordenado',
      // Valores posibles: 'ordenado', 'recibido', 'valorizado', 'pagado_parcial', 'pagado', 'cancelado'
    },
    totalCost: {
      type: "decimal",
      name: "total_cost",
      precision: 12,
      scale: 2,
      nullable: true,
    },
    amountPaid: {
      type: "decimal",
      name: "amount_paid",
      precision: 12,
      scale: 2,
      default: 0,
    },
    notes: {
      type: "text",
      nullable: true,
    },
    totalPaid: {
      type: "decimal",
      name: "total_paid",
      precision: 10,
      scale: 2,
      default: 0,
    },
    paymentDate: {
      type: "timestamptz",
      name: "payment_date",
      nullable: true,
    },
    paymentMethod: {
      type: "varchar",
      name: "payment_method",
      length: 50,
      nullable: true,
    },
    paymentNotes: {
      type: "text",
      name: "payment_notes",
      nullable: true,
    },
    isValued: {
      type: "boolean",
      name: "is_valued",
      default: false,
    },
    // Lo que costó de verdad, según las facturas. totalCost es el estimado del pedido.
    actualCost: {
      type: "decimal",
      name: "actual_cost",
      precision: 12,
      scale: 2,
      nullable: true,
    },
    // 'manual' = pedido hecho en el sistema · 'dte' = nació al recibir una factura sin pedido.
    source: {
      type: "varchar",
      length: 10,
      default: 'manual',
    }
  },
  relations: {
    supplier: {
      type: "many-to-one",
      target: "Supplier",
      joinColumn: { name: "supplier_id" },
      onDelete: "SET NULL",
      nullable: true,
    },
    createdBy: {
      type: "many-to-one",
      target: "Employee",
      joinColumn: { name: "created_by" },
      onDelete: "SET NULL",
      nullable: true,
    },
    items: {
      type: "one-to-many",
      target: "PurchaseOrderItem",
      inverseSide: "purchaseOrder",
      cascade: true,
    }
  }
});