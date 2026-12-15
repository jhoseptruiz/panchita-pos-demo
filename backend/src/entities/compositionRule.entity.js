import { EntitySchema } from "typeorm";

export const CompositionRule = new EntitySchema({
  name: "CompositionRule",
  tableName: "composition_rules",
  columns: {
    id: {
      primary: true,
      type: "uuid",
      generated: "uuid",
    },
    minItems: {
      type: "int",
      name: "min_items",
      default: 0,
    },
    maxItems: {
      type: "int",
      name: "max_items",
      default: 1,
    },
    isActive: {
      type: "boolean",
      name: "is_active",
      default: true,
    }
  },
  relations: {
    baseCategory: {
      type: "many-to-one",
      target: "Category",
      joinColumn: { name: "base_category_id" },
      nullable: false,
    },
    allowedCategory: {
      type: "many-to-one",
      target: "Category",
      joinColumn: { name: "allowed_category_id" },
      nullable: false,
    }
  }
});
