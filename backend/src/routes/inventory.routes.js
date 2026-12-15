import { Router } from "express";
import * as inventoryController from "../controllers/inventory.controller.js";

const router = Router();

// POST /api/inventory/out
router.post('/out', inventoryController.processInventoryOut);

export default router;