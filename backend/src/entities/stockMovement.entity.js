import { EntitySchema } from "typeorm";

export const StockMovement = new EntitySchema({
    name: "StockMovement",
    tableName: "stock_movements",
    columns: {
        id: {
            primary: true,
            type: "uuid",
            generated: "uuid",
        },
        quantityChange: {
            type: "decimal",
            name: "quantity_change",
            precision: 10,
            scale: 3,
            nullable: false,
            transformer: { to: (value) => value, from: (value) => parseFloat(value) }
        },
        reason: {
            type: "varchar",
            length: 50,
            nullable: false,
        },
        referenceId: {
            type: "uuid",
            name: "reference_id",
            nullable: true,
        },
        notes: {
            type: "text",
            nullable: true,
        },
        oldStock: {
            type: "decimal",
            name: "old_stock",
            precision: 10,
            scale: 3,
            nullable: true,
            transformer: { to: (value) => value, from: (value) => parseFloat(value) }
        },
        newStock: {
            type: "decimal",
            name: "new_stock",
            precision: 10,
            scale: 3,
            nullable: true,
            transformer: { to: (value) => value, from: (value) => parseFloat(value) }
        },
        createdAt: {
            type: "timestamptz",
            name: "created_at",
            createDate: true,
        }
    },
    relations: {
        product: {
            type: "many-to-one",
            target: "Product",
            joinColumn: { name: "product_id" },
            nullable: false,
            onDelete: "CASCADE",
        },
        employee: {
            type: "many-to-one",
            target: "Employee",
            joinColumn: { name: "employee_id" },
            nullable: true,
            onDelete: "SET NULL",
        }
    }
});
