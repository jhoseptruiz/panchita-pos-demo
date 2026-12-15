import { Router } from "express";
import * as ruleController from "../controllers/compositionRule.controller.js";
import { requireAdmin } from "../middleware/auth.js";

const router = Router();

router.get("/", ruleController.getAllRules);
router.get("/base/:baseCategoryId", ruleController.getRulesByBase);
router.post("/", requireAdmin, ruleController.createRule);
router.put("/:id", requireAdmin, ruleController.updateRule);
router.delete("/:id", requireAdmin, ruleController.deactivateRule);

export default router;
