import * as settingsService from "../services/settings.service.js";

export const getSettings = async (req, res, next) => {
    try {
        const settings = await settingsService.getAllSettings();
        res.json(settings);
    } catch (err) {
        next(err);
    }
};

export const updateSettings = async (req, res, next) => {
    try {
        // Espera un body: { "tax_rate": 19, "printer_name": "EPSON" }
        const updates = req.body;
        if (!updates || typeof updates !== 'object' || Array.isArray(updates)) {
            return res.status(400).json({ message: 'Se espera un objeto { clave: valor }.' });
        }
        // Sólo se cambian claves que ya existen (las crean initializeSettings y
        // las migraciones): antes cualquier nombre creaba una fila nueva.
        const desconocidas = await settingsService.clavesDesconocidas(Object.keys(updates));
        if (desconocidas.length) {
            return res.status(400).json({ message: `Configuración desconocida: ${desconocidas.join(', ')}.` });
        }
        const results = {};
        
        for (const [key, value] of Object.entries(updates)) {
            const updated = await settingsService.updateSetting(key, value);
            results[key] = updated.value;
        }
        
        res.json({ message: "Configuración actualizada", settings: results });
    } catch (err) {
        next(err);
    }
};