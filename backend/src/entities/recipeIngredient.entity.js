import { EntitySchema } from "typeorm";

export const RecipeIngredient = new EntitySchema({
    name: "RecipeIngredient",
    tableName: "recipe_ingredients",
    columns: {
        id: {
            primary: true,
            type: "uuid",
            generated: "uuid",
        },
        quantity: {
            type: "decimal",
            precision: 10,
            scale: 3,
            nullable: false,
            transformer: { to: (value) => value, from: (value) => parseFloat(value) }
        },
    },
    relations: {
        recipe: {
            type: "many-to-one",
            target: "Recipe",
            joinColumn: { name: "recipe_id" },
            nullable: false,
            onDelete: "CASCADE",
        },
        ingredientProduct: {
            type: "many-to-one",
            target: "Product",
            joinColumn: { name: "ingredient_product_id" },
            nullable: false,
            onDelete: "RESTRICT", // Prevent deleting a product if it's used in a recipe
        },
    },
});
