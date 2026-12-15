import { Router } from "express";
import * as orderController from "../controllers/customerOrder.controller.js";

const router = Router();

router.get("/", orderController.getAll);
router.get("/:id", orderController.getById);
router.post("/", orderController.create);
router.put("/:id/status", orderController.updateStatus); // Actualizar estado simple
router.put("/:id", orderController.update);              // Corregir el pedido (antes no existía: 404)
router.post("/:id/complete", orderController.complete);  // Completar y pagar saldo
router.put("/:id/complete", orderController.complete);   // la pantalla llama con PUT: antes respondía 404
// Eliminar pide credenciales de administrador en el cuerpo (y devuelve el abono
// en efectivo): por eso es POST y no DELETE, que no lleva cuerpo.
router.post("/:id/eliminar", orderController.remove);

export default router;