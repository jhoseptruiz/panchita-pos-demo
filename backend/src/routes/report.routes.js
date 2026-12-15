import { Router } from "express";
import * as reportController from "../controllers/report.controller.js";

const router = Router();

// GET /api/reports/current
router.get('/current', reportController.getCurrentReport);

// GET /api/reports/historical
router.get('/historical', reportController.getHistoricalReport);

// GET /api/reports/summaries
router.get('/summaries', reportController.getClosingSummaries);

export default router;