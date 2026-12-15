import { Router } from "express";
import * as controller from "../controllers/avisos.controller.js";
import { requireAdmin } from "../middleware/auth.js";

const router = Router();

// El aviso de arriba de la caja (S4, Pr, Rev). Las etiquetas las cambian las
// cajeras; lo que hay que revisar es del admin.
router.get("/", controller.resumen);
router.get("/etiquetas", controller.etiquetas);
router.post("/etiquetas/:productId", controller.marcarEtiqueta);
router.get("/catalogo", controller.catalogo);
router.get("/revisar", requireAdmin, controller.revisar);
router.post("/revisar", requireAdmin, controller.marcarRevisado);

export default router;
