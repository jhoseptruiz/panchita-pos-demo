import { Router } from "express";
import * as controller from "../controllers/log.controller.js";

const router = Router();

// La sesión la pide server.js: sin ella no se anota (la pantalla de login no
// tiene a nombre de quién).
router.post("/error-pantalla", controller.errorDePantalla);

export default router;
