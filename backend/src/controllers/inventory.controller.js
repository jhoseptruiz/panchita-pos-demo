import * as inventoryService from "../services/inventory.service.js";

export const processInventoryOut = async (req, res, next) => {
    try {
        // req.user viene del middleware de auth (usuario logueado en el sistema)
        // El body trae las credenciales del admin que autoriza la operación específica
        const result = await inventoryService.processInventoryOut(
            req.body, 
            req.user.id, 
            req.user.name
        );
        
        res.status(200).json(result);
    } catch (err) {
        // Si falla la validación de admin o stock
        if (err.message.includes("insuficiente") || err.message.includes("encontrado")) {
            return res.status(400).json({ message: err.message });
        }
        if (err.message.includes("Credenciales")) {
            return res.status(401).json({ message: err.message });
        }
        next(err);
    }
};