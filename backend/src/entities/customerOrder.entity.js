import { EntitySchema } from "typeorm";

export const CustomerOrder = new EntitySchema({
  name: "CustomerOrder",
  tableName: "customer_orders",
  columns: {
    id: {
      primary: true,
      type: "uuid",
      generated: "uuid",
    },
    customerName: {
      type: "varchar",
      name: "customer_name",
      nullable: false,
    },
    customerPhone: {
      type: "varchar",
      name: "customer_phone",
      nullable: true,
    },
    orderDate: {
      type: "timestamptz",
      name: "order_date",
      createDate: true,
    },
    deliveryDate: {
      type: "timestamptz",
      name: "delivery_date",
      nullable: false,
    },
    totalAmount: {
      type: "decimal",
      name: "total_amount",
      precision: 10,
      scale: 2,
      nullable: false,
    },
    downPayment: { // El abono
      type: "decimal",
      name: "down_payment",
      precision: 10,
      scale: 2,
      default: 0,
    },
    status: {
      type: "varchar",
      default: "pendiente",
      // Valores: 'pendiente', 'en_preparacion', 'listo_para_entrega', 'completado', 'cancelado'
    },
    notes: {
      type: "text",
      nullable: true,
    },
    motive: {
      type: "text",
      nullable: true,
    },
    downPaymentMethod: {
      type: "varchar",
      name: "down_payment_method",
      nullable: true,
    },
    abonoEfectivo: { // Lo que del abono entró en efectivo a la caja (v26)
      type: "decimal",
      name: "abono_efectivo",
      precision: 10,
      scale: 2,
      default: 0,
    },
    finalPaymentMethod: {
      type: "varchar",
      name: "final_payment_method",
      nullable: true,
    }
  },
  relations: {
    employee: {
      type: "many-to-one",
      target: "Employee",
      joinColumn: { name: "employee_id" },
      onDelete: "SET NULL",
    },
    items: {
      type: "one-to-many",
      target: "CustomerOrderItem",
      inverseSide: "order",
      cascade: true,
    }
  }
});