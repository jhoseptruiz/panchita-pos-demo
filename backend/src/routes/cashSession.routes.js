import { Router } from "express";
import * as sessionController from "../controllers/cashSession.controller.js";
import { requireAdmin } from "../middleware/auth.js";

const router = Router();

router.get("/active", sessionController.getActive);
// K5. Los cierres anteriores traen esperado y diferencia: sólo el admin.
router.get("/history", requireAdmin, sessionController.getHistory);
router.post("/open", sessionController.openSession);
router.post("/movements", sessionController.registerMovement);
router.post("/close/:id", sessionController.closeSession);
router.post("/open-drawer", sessionController.openDrawer);

export default router;