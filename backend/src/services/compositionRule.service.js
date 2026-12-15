import { AppDataSource } from "../config/dataSource.js";
import { CompositionRule } from "../entities/compositionRule.entity.js";

const ruleRepository = AppDataSource.getRepository(CompositionRule);

export const getRulesByBaseCategory = async (baseCategoryId) => {
    return await ruleRepository.find({
        where: { baseCategory: { id: baseCategoryId }, isActive: true },
        relations: ["allowedCategory"]
    });
};

export const getAllRules = async () => {
    return await ruleRepository.find({
        relations: ["baseCategory", "allowedCategory"]
    });
};

export const createRule = async (data) => {
    const newRule = ruleRepository.create({
        baseCategory: { id: data.baseCategoryId },
        allowedCategory: { id: data.allowedCategoryId },
        minItems: data.minItems || 0,
        maxItems: data.maxItems || 1,
        isActive: data.isActive !== undefined ? data.isActive : true
    });
    return await ruleRepository.save(newRule);
};

export const updateRule = async (id, data) => {
    const rule = await ruleRepository.findOneBy({ id });
    if (!rule) throw new Error("Regla de composición no encontrada");

    ruleRepository.merge(rule, data);
    return await ruleRepository.save(rule);
};

export const deactivateRule = async (id) => {
    const rule = await ruleRepository.findOneBy({ id });
    if (!rule) throw new Error("Regla de composición no encontrada");

    rule.isActive = false;
    return await ruleRepository.save(rule);
};
