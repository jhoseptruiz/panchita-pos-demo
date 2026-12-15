import { Router } from "express";
import * as employeeController from "../controllers/employee.controller.js";
import { verifyToken, requireAdmin } from "../middleware/auth.js";

// Estas rutas no piden sesión (server.js): la pantalla de login crea usuarios y
// reimprime códigos. Lo que no tiene una credencial de admin en el cuerpo, sí.
const router = Router();

router.get("/", employeeController.getAllEmployees); // Sin códigos de barras (employee.service.js)
router.post("/", employeeController.createEmployee); // Protegido internamente con credenciales de admin
// Cambiaba contraseña y rol sin pedir nada. Ninguna pantalla de la caja lo usa:
// Consultas edita usuarios por su propio backend, que ya exige admin.
router.put("/:id", verifyToken, requireAdmin, employeeController.updateEmployee);
router.post("/verify-admin", employeeController.verifyAdmin);

export default router;