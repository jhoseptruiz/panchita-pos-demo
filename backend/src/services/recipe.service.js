import { AppDataSource } from "../config/dataSource.js";
import { Recipe } from "../entities/recipe.entity.js";
import { RecipeIngredient } from "../entities/recipeIngredient.entity.js";

const recipeRepository = AppDataSource.getRepository(Recipe);
const recipeIngredientRepository = AppDataSource.getRepository(RecipeIngredient);

/**
 * Creates or updates a recipe for a product.
 * @param {string} productId - The ID of the product.
 * @param {Array<{ingredientProductId: string, quantity: number}>} ingredients - List of ingredients.
 * @param {string} description - Optional description.
 */
export const saveRecipe = async (productId, ingredients, description = "") => {
    // Check if recipe exists
    let recipe = await recipeRepository.findOne({
        where: { product: { id: productId } },
        relations: ["ingredients"]
    });

    if (recipe) {
        // Update existing recipe
        // First delete existing ingredients (simple way to update)
        // Or we could compare, but replacing is safer/easier here
        await recipeIngredientRepository.delete({ recipe: { id: recipe.id } });

        recipe.description = description;
        recipe = await recipeRepository.save(recipe);
    } else {
        // Create new recipe
        recipe = recipeRepository.create({
            product: { id: productId },
            description,
            yield: 1
        });
        recipe = await recipeRepository.save(recipe);
    }

    // Create new ingredients
    const newIngredients = ingredients.map(ing => recipeIngredientRepository.create({
        recipe: { id: recipe.id },
        ingredientProduct: { id: ing.ingredientProductId },
        quantity: ing.quantity
    }));

    await recipeIngredientRepository.save(newIngredients);
    return await getRecipeByProductId(productId);
};

export const getRecipeByProductId = async (productId) => {
    return await recipeRepository.findOne({
        where: { product: { id: productId } },
        relations: ["ingredients", "ingredients.ingredientProduct"]
    });
};
