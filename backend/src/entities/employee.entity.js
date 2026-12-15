import { EntitySchema } from "typeorm";

export const Employee = new EntitySchema({
  name: "Employee",
  tableName: "employees",
  columns: {
    id: {
      primary: true,
      type: "uuid",
      generated: "uuid",
    },
    firstName: {
      type: "varchar",
      name: "first_name",
      length: 150,
      nullable: false,
    },
    lastName: {
      type: "varchar",
      name: "last_name",
      length: 150,
      nullable: true,
    },
    rut: {
      type: "varchar",
      length: 20,
      unique: true,
      nullable: false,
    },
    barcode: {
      type: "varchar",
      length: 255,
      unique: true,
      nullable: true,
    },
    role: {
      type: "varchar",
      length: 50,
      nullable: false,
      // check: "role IN ('admin', 'cajero')" // TypeORM maneja esto a nivel de app o DB existente
    },
    passwordHash: {
      type: "varchar",
      name: "password_hash",
      length: 255,
      nullable: false,
      select: false, // Por seguridad, no traer la password en consultas normales (findAll)
    },
    isActive: {
      type: "boolean",
      name: "is_active",
      default: true,
    },
    createdAt: {
      type: "timestamptz",
      name: "created_at",
      createDate: true,
    },
    // Campos de Migración V3 (RRHH)
    hireDate: {
      type: "date",
      name: "hire_date",
      nullable: true,
    },
    baseSalary: {
      type: "decimal",
      name: "base_salary",
      precision: 10,
      scale: 2,
      default: 0,
    },
    phone: {
      type: "varchar",
      length: 50,
      nullable: true,
    },
    address: {
      type: "text",
      nullable: true,
    },
    paymentFrequency: {
      type: "varchar",
      name: "payment_frequency",
      length: 50,
      default: 'diario',
    }
  },
});