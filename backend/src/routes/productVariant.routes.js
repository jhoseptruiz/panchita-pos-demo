import { Router } from "express";
import * as variantController from "../controllers/productVariant.controller.js";
import { requireAdmin } from "../middleware/auth.js";

const router = Router();

router.get("/product/:productId", variantController.getProductVariants);
router.post("/", requireAdmin, variantController.createVariant);
router.put("/:id", requireAdmin, variantController.updateVariant);
router.delete("/:id", requireAdmin, variantController.deactivateVariant);

export default router;
