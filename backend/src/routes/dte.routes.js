import { Router } from "express";
import * as controller from "../controllers/dte.controller.js";
import { requireAdmin } from "../middleware/auth.js";

const router = Router();

// Ojo con el orden: las rutas fijas van antes que /:id o Express las captura.
router.get("/resumen", controller.resumen);
// Las dudas y el ignorar son del admin (Rec1): lo que la cajera confirma al
// recibir se aprende para siempre, y un documento ignorado no entra nunca.
router.get("/excepciones", requireAdmin, controller.excepciones);
router.get("/", controller.listar);
router.get("/:id", controller.detalle);
router.post("/:id/recibir", controller.recibir);
router.post("/:id/ignorar", requireAdmin, controller.ignorar);

export default router;
