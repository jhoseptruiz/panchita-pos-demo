import { Router } from "express";
import * as printController from "../controllers/print.controller.js";

const router = Router();

// Ruta para la boleta de venta principal
router.post('/receipt', printController.printReceiptHandler);

// Ruta para el ticket de producción de un pedido
router.post('/production-ticket', printController.printProductionTicketHandler);

// Ruta para el resumen de cierre de caja
router.post('/closing-summary', printController.printClosingSummaryHandler);

// Ruta para reimpresión
router.post('/reprint', printController.reprintReceiptHandler);

// Ruta para reimprimir código de barras de usuario
router.post('/user-barcode', printController.printUserBarcodeHandler);

export default router;