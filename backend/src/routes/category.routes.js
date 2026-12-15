import { Router } from "express";
import * as categoryController from "../controllers/category.controller.js";

const router = Router();

router.get("/", categoryController.getAll);
router.post("/", categoryController.create);
router.put("/:id", categoryController.update);   // faltaba: updateCategory existía sin ruta
router.delete("/:id", categoryController.remove);

export default router;