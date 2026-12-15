import * as reportService from "../services/report.service.js";

export const getCurrentReport = async (req, res, next) => {
    try {
        const activities = await reportService.fetchCurrentActivity(req.query.actionType);
        res.json(activities);
    } catch (err) {
        next(err);
    }
};

export const getHistoricalReport = async (req, res, next) => {
    const { startDate, endDate } = req.query;
    
    if (!startDate || !endDate) {
        const err = new Error("Se requieren fechas de inicio y fin.");
        err.statusCode = 400;
        return next(err);
    }

    try {
        const activities = await reportService.fetchHistoricalActivity(req.query);
        res.json(activities);
    } catch (err) {
        next(err);
    }
};

export const getClosingSummaries = async (req, res, next) => {
    try {
        const summaries = await reportService.fetchClosingSummaries(req.query);
        res.json(summaries);
    } catch (err) {
        next(err);
    }
};