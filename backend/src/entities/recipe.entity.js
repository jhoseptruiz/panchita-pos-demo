import { EntitySchema } from "typeorm";

export const Recipe = new EntitySchema({
    name: "Recipe",
    tableName: "recipes",
    columns: {
        id: {
            primary: true,
            type: "uuid",
            generated: "uuid",
        },
        description: {
            type: "text",
            nullable: true,
        },
        yield: {
            type: "decimal",
            precision: 10,
            scale: 2,
            default: 1,
            nullable: false,
            transformer: { to: (value) => value, from: (value) => parseFloat(value) }
        },
        createdAt: {
            type: "timestamptz",
            name: "created_at",
            createDate: true,
        },
        updatedAt: {
            type: "timestamptz",
            name: "updated_at",
            updateDate: true,
        },
    },
    relations: {
        product: {
            type: "one-to-one",
            target: "Product",
            joinColumn: { name: "product_id" },
            nullable: false,
            onDelete: "CASCADE",
        },
        ingredients: {
            type: "one-to-many",
            target: "RecipeIngredient",
            inverseSide: "recipe",
            cascade: true,
        },
    },
});
