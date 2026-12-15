import { EntitySchema } from "typeorm";

export const ProductVariant = new EntitySchema({
  name: "ProductVariant",
  tableName: "product_variants",
  columns: {
    id: {
      primary: true,
      type: "uuid",
      generated: "uuid",
    },
    variantName: {
      type: "varchar",
      name: "variant_name",
      length: 255,
      nullable: false,
    },
    price: {
      type: "decimal",
      precision: 10,
      scale: 2,
      nullable: false,
      transformer: { to: (value) => value, from: (value) => parseFloat(value) }
    },
    costPrice: { // La columna existia desde migration_v6 pero la entidad no la
                 // mapeaba: el frontend la mandaba y TypeORM la descartaba en silencio.
      type: "decimal",
      name: "cost_price",
      precision: 10,
      scale: 2,
      nullable: true,
      transformer: {
        to: (value) => (value === '' || value === undefined ? null : value),
        from: (value) => (value === null || value === undefined ? null : parseFloat(value))
      }
    },
    isActive: {
      type: "boolean",
      name: "is_active",
      default: true,
    },
    displayOrder: {
      type: "int",
      name: "display_order",
      default: 0,
    }
  },
  relations: {
    product: {
      type: "many-to-one",
      target: "Product",
      joinColumn: { name: "product_id" },
      nullable: false,
      onDelete: "CASCADE",
    }
  }
});
