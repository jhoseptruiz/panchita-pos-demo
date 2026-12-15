import { EntitySchema } from "typeorm";

export const Customer = new EntitySchema({
  name: "Customer",
  tableName: "customers",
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
    email: {
      type: "varchar",
      length: 255,
      unique: true,
      nullable: true,
    },
    phone: {
      type: "varchar",
      length: 50,
      nullable: true,
    },
    rut: {
      type: "varchar",
      length: 20,
      unique: true,
      nullable: true,
    },
    address: {
      type: "text",
      nullable: true,
    },
    createdAt: {
      type: "timestamptz",
      name: "created_at",
      createDate: true,
    }
  }
});