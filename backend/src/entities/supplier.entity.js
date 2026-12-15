import { EntitySchema } from "typeorm";

export const Supplier = new EntitySchema({
  name: "Supplier",
  tableName: "suppliers", // Nombre real de la tabla en Postgres
  columns: {
    id: {
      primary: true,
      type: "uuid",
      generated: "uuid",
    },
    name: {
      type: "varchar",
      nullable: false,
    },
    contactPerson: { // En JS será 'contactPerson'
      type: "varchar",
      name: "contact_person", // En BD es 'contact_person'
      nullable: true,
    },
    phone: {
      type: "varchar",
      nullable: true,
    },
    email: {
      type: "varchar",
      unique: true,
      nullable: true,
    },
    address: {
      type: "text",
      nullable: true,
    },
    rut: {
      type: "varchar",
      unique: true,
      nullable: true,
    },
    // --- Logistics Parameters (Smart Replenishment) ---
    leadTime: {
      type: "decimal",
      name: "lead_time",
      precision: 5,
      scale: 1,
      default: 2,
      transformer: { to: (value) => value, from: (value) => parseFloat(value) }
    },
    orderCycle: {
      type: "decimal",
      name: "order_cycle",
      precision: 5,
      scale: 1,
      default: 7,
      transformer: { to: (value) => value, from: (value) => parseFloat(value) }
    },
    createdAt: {
      type: "timestamptz",
      name: "created_at",
      createDate: true,
    },
  },
});