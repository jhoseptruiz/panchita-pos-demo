import { Router } from "express";
import * as productController from "../controllers/product.controller.js";

const router = Router();

// Rutas públicas o generales
router.get("/", productController.getAllProducts);
router.get("/code/:code", productController.getProductByCode);
router.get("/datos-por-codigo/:code", productController.getDatosPorCodigo); // G7
router.get("/resumen", productController.getResumen); // C1
router.get("/scan/:code", productController.scanProduct);
router.get("/low-stock", productController.getLowStock);

// --- CORRECCIÓN AQUÍ ---
// Antes era "/expiring", lo cambiamos a "/expiring-soon" para coincidir con el frontend
router.get("/expiring-soon", productController.getExpiringSoon);

router.get("/recommendations", productController.getReplenishmentRecommendationsHandler);

router.get("/on-order", productController.getOnOrder);

// Rutas de modificación (Requieren Auth normalmente)
router.get("/:id", productController.getProductRow); // C2: después de las rutas fijas
router.post("/calculate-price", productController.calculatePrice);
router.post("/", productController.createProduct);
router.put("/:id", productController.updateProduct);

router.patch("/:id/toggle", productController.toggleStatus);

// Recipe Routes
router.get("/:id/recipe", productController.getRecipe);
router.post("/:id/recipe", productController.saveRecipe);

export default router;