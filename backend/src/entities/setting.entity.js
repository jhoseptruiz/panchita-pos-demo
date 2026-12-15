import { EntitySchema } from "typeorm";

export const Setting = new EntitySchema({
  name: "Setting",
  tableName: "settings",
  columns: {
    key: {
      primary: true,
      type: "varchar",
      length: 50,
      nullable: false,
    },
    value: {
      type: "text", // Guardamos como texto, parseamos en el servicio
      nullable: true,
    },
    description: {
      type: "varchar",
      length: 255,
      nullable: true,
    }
  }
});