import { EntitySchema } from "typeorm";

export const Sale = new EntitySchema({
  name: "Sale",
  tableName: "sales",
  columns: {
    id: {
      primary: true,
      type: "uuid",
      generated: "uuid",
    },
    totalAmount: {
      type: "decimal",
      name: "total_amount",
      precision: 10,
      scale: 2,
      nullable: false,
    },
    netAmount: {
      type: "decimal",
      name: "net_amount",
      precision: 10,
      scale: 2,
      nullable: false,
    },
    // vatAmount es generada automáticamente por la base de datos (STORED)
    vatAmount: {
      type: "decimal",
      name: "vat_amount",
      precision: 10,
      scale: 2,
      readonly: true, // Solo lectura
    },
    saleDate: {
      type: "timestamptz",
      name: "sale_date",
      createDate: true,
    },
    paymentMethod: {
      type: "varchar",
      name: "payment_method",
      length: 50,
      nullable: true,
    }
  },
  relations: {
    employee: {
      type: "many-to-one",
      target: "Employee",
      joinColumn: { name: "employee_id" },
      nullable: true,
    },
    // NOTA: Relación con Customer eliminada por regla de negocio.
    items: {
      type: "one-to-many",
      target: "SaleItem",
      inverseSide: "sale",
      cascade: true,
    }
  }
});