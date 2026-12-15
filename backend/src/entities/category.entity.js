import { EntitySchema } from "typeorm";

export const Category = new EntitySchema({
  name: "Category",
  tableName: "categories", // Puedes crear esta tabla si no existe, o usarla si ya estaba
  columns: {
    id: {
      primary: true,
      type: "uuid",
      generated: "uuid",
    },
    name: {
      type: "varchar",
      length: 100,
      unique: true,
      nullable: false,
    },
    behavior: {
      type: "varchar",
      length: 50,
      default: "standalone",
    },
    isActive: {
      type: "boolean",
      name: "is_active",
      default: true,
    },
    marginPct: { // % de ganancia sobre el costo neto. NULL => default_margin_pct
      type: "decimal",
      name: "margin_pct",
      precision: 5,
      scale: 2,
      nullable: true,
      transformer: {
        to: (value) => (value === '' || value === undefined ? null : value),
        from: (value) => (value === null || value === undefined ? null : parseFloat(value))
      }
    },
    priceMode: { // auto = calcula con margen | manual = respeta precio sugerido
      type: "varchar",
      name: "price_mode",
      length: 10,
      default: "auto",
    }
  }
});