import { Router } from "express";
import * as productionController from "../controllers/production.controller.js";
import { verifyToken } from "../middleware/auth.js";

const router = Router();

router.post("/complete-order/:id", verifyToken, productionController.produceCustomerOrder);
router.post("/elaborate-direct", verifyToken, productionController.produceDirectSaleItem);

export default router;
