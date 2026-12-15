import { Router } from "express";
import * as authController from "../controllers/auth.controller.js";

const router = Router();

router.post("/login", authController.login);
router.get("/session-status", authController.getSessionStatus);

export default router;