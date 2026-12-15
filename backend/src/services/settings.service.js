import { AppDataSource } from "../config/dataSource.js";
import { Setting } from "../entities/setting.entity.js";
import { refreshConfig } from "./config.service.js";

const settingRepository = AppDataSource.getRepository(Setting);

// Configuraciones por defecto
const DEFAULT_SETTINGS = [
    { key: 'tax_rate', value: '19', description: 'Porcentaje de IVA' },
    { key: 'printer_name', value: 'POS-80', description: 'Nombre de la impresora térmica' },
    { key: 'shop_name', value: 'POS Panchita', description: 'Nombre del negocio para la boleta' },
    { key: 'shop_address', value: 'Dirección del Local', description: 'Dirección para la boleta' }
];

export const initializeSettings = async () => {
    for (const def of DEFAULT_SETTINGS) {
        const exists = await settingRepository.findOneBy({ key: def.key });
        if (!exists) {
            await settingRepository.save(def);
        }
    }
};

export const getAllSettings = async () => {
    const settings = await settingRepository.find();
    return settings.reduce((acc, curr) => {
        try {
            if (curr.value.startsWith('{') || curr.value.startsWith('[')) {
                acc[curr.key] = JSON.parse(curr.value);
                return acc;
            }
        } catch (e) {
            // Si falla el parseo, sigue como string normal
        }

        const numVal = Number(curr.value);
        acc[curr.key] = isNaN(numVal) ? curr.value : numVal;
        return acc;
    }, {});
};

export const updateSetting = async (key, value) => {
    let setting = await settingRepository.findOneBy({ key });
    if (!setting) {
        setting = settingRepository.create({ key });
    }

    // Si es un objeto (como los márgenes), lo guardamos como JSON
    setting.value = typeof value === 'object' && value !== null
        ? JSON.stringify(value)
        : String(value);

    const guardado = await settingRepository.save(setting);
    // Sin esto el cambio no se ve hasta reiniciar el backend.
    await refreshConfig();
    return guardado;
};

/** Las claves de la lista que no existen en settings. */
export const clavesDesconocidas = async (claves) => {
    if (!claves.length) return [];
    const filas = await AppDataSource.query(`SELECT key FROM settings WHERE key = ANY($1::text[])`, [claves]);
    const existen = new Set(filas.map((f) => f.key));
    return claves.filter((k) => !existen.has(k));
};

// Helper para usar en otros servicios (ej. Ventas)
export const getSettingValue = async (key) => {
    const setting = await settingRepository.findOneBy({ key });
    if (!setting) return null;
    const numVal = Number(setting.value);
    return isNaN(numVal) ? setting.value : numVal;
};