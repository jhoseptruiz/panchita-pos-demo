import { Router } from "express";
import { abrir } from "../services/cambios.service.js";

const router = Router();

// La sesión la pide server.js. El stream de avisos de cambios (D5).
router.get("/", abrir);

export default router;
