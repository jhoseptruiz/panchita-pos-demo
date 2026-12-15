import { Router } from "express";
import * as settingsController from "../controllers/settings.controller.js";
import { requireAdmin } from "../middleware/auth.js";

const router = Router();

router.get("/", settingsController.getSettings);
// La sesión la pide server.js. Leer la usa la caja entera (IVA, márgenes);
// cambiarla, sólo un admin: la pantalla de Configuración ya es sólo de admin.
router.put("/", requireAdmin, settingsController.updateSettings); // Actualización masiva o individual

export default router;