import { Router } from "express";
import * as controller from "../controllers/purchaseOrder.controller.js";

const router = Router();

// Recepción rápida desde DTE: un botón = recibir + valorizar.
router.post("/quick-receive", controller.quickReceive);

router.get("/ciclo", controller.ciclo);   // antes de /:id, o Express la captura
router.get("/", controller.getAll);
router.post("/", controller.create);
router.get("/:id", controller.getById);
router.post("/:id/receive", controller.receive); // Ruta para recibir mercadería (Etapa 1)
router.post("/:id/finalize-costs", controller.finalizeCosts); // Ruta para valorizar (Etapa 2)
router.post("/:id/register-payment", controller.registerPayment); // Ruta para registrar pagos (Etapa 3)
router.post("/:id/cancel", controller.cancel); // Ruta para cancelar orden
router.post("/:id/cerrar", controller.cerrar); // D7: cerrar con lo que llegó (lo facturado queda por pagar)

export default router;