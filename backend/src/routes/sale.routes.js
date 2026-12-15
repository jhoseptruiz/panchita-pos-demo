import { Router } from "express";
import * as saleController from "../controllers/sale.controller.js";

const router = Router();

router.post("/process", saleController.processSale);
router.get("/last", saleController.getLastSale);
router.get("/turno", saleController.ventasDelTurno);       // lo que se puede anular
router.post("/:id/anular", saleController.anular);         // pide credenciales de administrador

export default router;