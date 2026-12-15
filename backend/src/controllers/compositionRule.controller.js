import * as ruleService from "../services/compositionRule.service.js";

export const getAllRules = async (req, res, next) => {
    try {
        const rules = await ruleService.getAllRules();
        res.json(rules);
    } catch (error) {
        next(error);
    }
};

export const getRulesByBase = async (req, res, next) => {
    try {
        const { baseCategoryId } = req.params;
        const rules = await ruleService.getRulesByBaseCategory(baseCategoryId);
        res.json(rules);
    } catch (error) {
        next(error);
    }
};

export const createRule = async (req, res, next) => {
    try {
        const rule = await ruleService.createRule(req.body);
        res.status(201).json(rule);
    } catch (error) {
        next(error);
    }
};

export const updateRule = async (req, res, next) => {
    try {
        const { id } = req.params;
        const updated = await ruleService.updateRule(id, req.body);
        res.json(updated);
    } catch (error) {
        next(error);
    }
};

export const deactivateRule = async (req, res, next) => {
    try {
        const { id } = req.params;
        const result = await ruleService.deactivateRule(id);
        res.json(result);
    } catch (error) {
        next(error);
    }
};
