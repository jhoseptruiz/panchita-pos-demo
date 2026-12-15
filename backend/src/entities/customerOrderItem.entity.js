import { EntitySchema } from "typeorm";

export const CustomerOrderItem = new EntitySchema({
  name: "CustomerOrderItem",
  tableName: "customer_order_items",
  columns: {
    id: {
      primary: true,
      type: "uuid",
      generated: "uuid",
    },
    description: {
      type: "text",
      nullable: false,
    },
    quantity: {
      type: "int",
      nullable: false,
    },
    unitPrice: {
      type: "decimal",
      name: "unit_price",
      precision: 10,
      scale: 2,
      nullable: false,
    },
    // subtotal es generado (STORED), solo lectura
    subtotal: {
      type: "decimal",
      precision: 10,
      scale: 2,
      readonly: true,
    },
    groupId: {
      type: "uuid",
      name: "group_id",
      nullable: true,
    },
    role: {
      type: "varchar",
      nullable: true, // 'base', 'ingredient', 'standalone'
    },
    productNameSnapshot: {
      type: "varchar",
      name: "product_name_snapshot",
      nullable: true,
    },
    variantNameSnapshot: {
      type: "varchar",
      name: "variant_name_snapshot",
      nullable: true,
    },
    categoryBehaviorSnapshot: {
      type: "varchar",
      name: "category_behavior_snapshot",
      nullable: true,
    }
  },
  relations: {
    order: {
      type: "many-to-one",
      target: "CustomerOrder",
      joinColumn: { name: "order_id" },
      onDelete: "CASCADE",
    },
    productVariant: {
      type: "many-to-one",
      target: "ProductVariant",
      joinColumn: { name: "product_variant_id" },
      onDelete: "SET NULL",
      nullable: true,
    }
  }
});